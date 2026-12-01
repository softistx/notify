# Background delivery over Redis

`@softistx/notify/redis` runs delivery in the background on three
`@softistx/redis` queues, so `notify.notify()` returns as soon as the notice is
stored.

```
notify.notify() ──► notify-deliver  (job notice-<id>)
                        │ planDelivery, once
                        ├──► notify-push  (job push-<noticeId>-<subscriptionId>), one per device
                        └──► notify-mail  (job mail-<noticeId>), when the plan says to mail
```

## Wire it

```ts
import { createNotify } from '@softistx/notify';
import {
	createRedisDispatcher,
	notifyDeliverQueue,
	notifyMailQueue,
	notifyPushQueue,
	startNotifyWorkers,
} from '@softistx/notify/redis';
import { defineRedis, openRedis } from '@softistx/redis';

const redis = await openRedis(
	defineRedis({
		uri: process.env.REDIS_URL!,
		prefix: 'myapp:prod',
		queues: { notifyDeliverQueue, notifyPushQueue, notifyMailQueue },
	}),
);
const queues = {
	deliver: redis.queues.notifyDeliverQueue,
	push: redis.queues.notifyPushQueue,
	mail: redis.queues.notifyMailQueue,
};

const notify = createNotify({ /* store, render, recipients, push, mail … */ dispatcher: createRedisDispatcher(queues) });

// In the process that delivers (it may be the same one):
const workers = startNotifyWorkers(notify, queues, {
	concurrency: { push: 8 },
	onOutcome: (o) => log.info(o), // sent, gone, refused and skipped, as they happen
	onError: (error) => log.error(error),
});

// On shutdown: finish what runs, abort the rest after 10 s.
await workers.stop({ grace: '10s' });
```

Without `defineRedis`, `bindNotifyQueues(client)` binds the three queues to a
Bun `RedisClient` by hand (no deployment prefix). `notifyQueueDefinitions`
holds the three definitions as `{ deliver, push, mail }`.

`@softistx/redis` and `zod` are optional peers: install them only to use this
subpath.

## What each job does

| Queue | Job id | Does |
| --- | --- | --- |
| `notify-deliver` | `notice-<id>` | `planDelivery`, then adds the two below. A `null` plan (notice gone, recipient unreachable) completes with nothing to do. |
| `notify-push` | `push-<noticeId>-<subscriptionId>` | `deliverPush`. `sent`, `gone` (the core already deleted the subscription), `refused` and `skipped` complete the job. |
| `notify-mail` | `mail-<noticeId>` | `deliverMail`. The mailer gets the idempotency key `notice-<id>`. |

A job id that already exists keeps the first job, so adding a notice twice, or
re-running the fan-out after a crash, never doubles a delivery. Finished jobs
stay a day (the push payload's TTL), which is the window of that guarantee.

## Retries

Each queue runs a job up to 5 times, the wait doubling from 30 s to a 30 min
cap. A `delivery-retryable` outcome (or any other thrown error: a store or
mailer failure) fails the run and the queue retries that one job: a failed
push never re-sends the other devices or the mail.

When the push service said when to retry (`retryAfterMs`, from `Retry-After`),
the worker passes it to the queue as `JobError({ retryIn })`, kept between 1 s
and 30 min, instead of the doubling backoff. The attempt still counts toward
the 5.

`refused` and `skipped` are final: the outcome goes to `onOutcome`, the job
completes, nothing is retried.

## Several processes

Any number of processes may call `startNotifyWorkers`: the queue hands each job
to one of them. `concurrency` is per queue and per process (1 by default).
