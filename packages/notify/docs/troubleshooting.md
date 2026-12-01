# Troubleshooting

## A notice was stored but nothing was delivered

No worker is running for `notify-deliver`. `createRedisDispatcher` only adds
the job; `startNotifyWorkers` must run in some process that shares the Redis
(and the `prefix`) of the one that notifies. Check `queues.deliver.counts()`:
jobs `waiting` with no worker.

## The same notice is not delivered a second time after a redeliver

Job ids are kept for a day or for the last 1,000,000 jobs of the queue,
whichever trims first. `notice-<id>`, `push-<noticeId>-<subscriptionId>`
and `mail-<noticeId>` that already ran are refused as duplicates until they are
trimmed. To send again, remove the job (`queue.remove(id)`) or notify again
(a new notice has a new id).

## `QueueError CLOSED`

`redis.close()` ran: `add` and `work` refuse afterwards. Stop the notify
workers first (`await workers.stop()`), then close Redis.

## A job keeps failing

`queues.push.get(id)` shows `error` and `attempt`. A `delivery-retryable`
means the push service answered 429/5xx or timed out; the mail case is the
mailer's own error. After 5 runs the job stays `failed` for 7 days: fix the
cause, then `queues.push.retry(id)`. Set `onFailed` on `startNotifyWorkers` to be
told when a job fails for good; without it the worker logs
`notify: job failed for good` with `console.error`.

## `Cannot find module 'zod'` or `'@softistx/redis'`

Both are optional peers of `@softistx/notify`, needed by the `./redis` subpath
only.
