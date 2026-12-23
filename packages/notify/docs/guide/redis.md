# Background delivery over Redis

`@softistx/notify/redis` runs delivery in the background on three
`@softistx/redis` queues, so `notify.notify()` returns as soon as the notice is
stored.

```
notify.notify() ──► notify-deliver  (job notice-<id>)
                        │ planDelivery, once
                        ├──► notify-push  (job push-<hash>), one per device
                        └──► notify-mail  (job mail-<noticeId>), when the plan says to mail
```

## Wire it

```ts
import { createNotify } from '@softistx/notify';
import {
	createRedisDispatcher,
	notifyQueueDefinitions,
	startNotifyWorkers,
} from '@softistx/notify/redis';
import { defineRedis, openRedis } from '@softistx/redis';

const redis = await openRedis(
	defineRedis({
		uri: process.env.REDIS_URL!,
		prefix: 'myapp:prod',
		queues: notifyQueueDefinitions,
	}),
);
const queues = redis.queues; // { deliver, push, mail }

const notify = createNotify({ /* store, render, recipients, push, mail … */ dispatcher: createRedisDispatcher(queues) });

// In the process that delivers (it may be the same one):
const workers = startNotifyWorkers(notify, queues, {
	concurrency: { push: 8 },
	onOutcome: (o) => log.info(o), // sent, gone, refused and skipped, as they happen
	onRetry: (r) => log.warn(r), // a run failed, the queue will try again after r.delay
	onFailed: (f) => alert(f), // attempts spent: the job is `failed` for good
	onError: (error) => log.error(error), // the worker itself (Redis down, a hook that threw)
});

// On shutdown: finish what runs; a job still running after 10 s is retaken
// by another worker once its lease lapses.
await workers.stop({ grace: '10s' });
```

Without `defineRedis`, `bindNotifyQueues(client)` binds the three queues to a
Bun `RedisClient` by hand (no deployment prefix). `notifyQueueDefinitions`
holds the three definitions as `{ deliver, push, mail }`. To change the
attempts or the backoff, build them with
`defineNotifyQueues({ attempts, backoff: { base, max } })` and pass that
instead (to `defineRedis` and to `bindNotifyQueues(client, definitions)`).

`@softistx/redis` and `zod` are optional peers: install them only to use this
subpath.

## What each job does

| Queue | Job id | Does |
| --- | --- | --- |
| `notify-deliver` | `notice-<id>` | `planDelivery`, then adds the two below. A `null` plan (notice gone, recipient unreachable) completes with nothing to do. |
| `notify-push` | `push-<hash of noticeId and subscriptionId>` | `deliverPush`. `sent`, `gone` (the core already deleted the subscription), `refused` and `skipped` complete the job. |
| `notify-mail` | `mail-<noticeId>` | `deliverMail`. The mailer gets the idempotency key `notice-<id>`. |

A notice whose push is held (quiet hours or a grouping window) adds a second
job to `notify-deliver`: `hold-<id>`, payload `{ noticeId, only: 'push' }`,
delayed until the release time (`notBefore`). The `notice-<id>` job of such a
notice carries `only: 'mail'`: it plans the mail alone. At the release the job
claims the recipient's held notices in the store and sends one push for them,
see [Quiet hours and grouped pushes](preferences.md#quiet-hours-and-grouped-pushes).

A type with `mail: { groupWithinMs }` adds one job to `notify-deliver` per held
notice: `window-<noticeId>`, payload `{ noticeId, only: 'mail-window' }`,
delayed by the window. The job of the notice that opened the window claims every
held notice and sends the mail; the others find nothing and complete. Its
outcome is reported with `queue: 'mail-window'`. See
[Grouped mail](preferences.md#grouped-mail).

A recipient with a daily mail digest adds one more job to `notify-deliver` per
digest time: `digest-<hash>`, payload `{ noticeId, only: 'digest', digest }`,
delayed until the digest time. The hash covers the recipient, the local date
and the digest time, so several notices of the day share one job and a changed
digest time gets its own. The job claims the held notices and sends one mail
(idempotency key = the job id), and its outcome reaches `onOutcome` with
`queue: 'digest'`. See
[Daily mail digest](preferences.md#daily-mail-digest).

A job id that already exists keeps the first job, so adding a notice twice, or
re-running the fan-out after a crash, never doubles a delivery. Finished jobs
stay for a day or for the last 1,000,000 jobs of the queue, whichever trims
first: that is the window of the guarantee. A notice re-enqueued after that
window, or after a million newer jobs in the same queue, is delivered again.

### Ids the queue would refuse

A push job id is always `push-<base64url(SHA-256)>` of the notice id and the
subscription id (joined by a NUL character), so two different pairs never share
an id. A queue id is 1 to 256 characters with no `{` or `}`: when `notice-<id>`
or `mail-<noticeId>` does not fit (an empty or very long `newId`, or one with
braces), the job id becomes
`<prefix>-<base64url(SHA-256(raw))>` (43 characters): stable for the same
input, so the de-duplication still holds. The payload keeps the real ids. Keep
your `newId` free of braces and short anyway, so the job ids stay readable.

## Retries

Each queue runs a job up to 5 times, the wait doubling from 30 s to a 30 min
cap. A `delivery-retryable` outcome (or any other thrown error: a store or
mailer failure) fails the run and the queue retries that one job: a failed
push never re-sends the other devices or the mail.

When the push service said when to retry (`retryAfterMs`, from `Retry-After`),
the worker passes it to the queue as `JobError({ retryIn })`, kept between 1 s
and 30 min, instead of the doubling backoff. The attempt still counts toward
the 5.

## When the attempts run out

A job that fails its fifth run is `failed` and stays so for 7 days
(`keepFailed`). Nothing else tells you, so set `onFailed`: it gets
`{ queue: 'deliver' | 'push' | 'mail', id, attempt, error: { name, message } }`
for each such job. Without it, the worker logs
`notify: job failed for good` with `console.error`. Once the cause is fixed,
`queues.push.retry(id)` runs that one job again. `onRetry` gets the same
shape plus `delay` for each run that will be retried.

A hook that throws is ignored (it never fails the job). `onError` receives
what the worker itself raises, for example a lost connection; without it the
error goes to `console.error`.

`refused` and `skipped` are final: the outcome goes to `onOutcome`, the job
completes, nothing is retried.

## Several processes

Any number of processes may call `startNotifyWorkers`: the queue hands each job
to one of them. `concurrency` is per queue and per process (1 by default).
