---
'@softistx/notify': minor
---

`notify()` tries every delivery job of a notice even when one cannot be enqueued, then throws `NotifyError` with the new code `enqueue-failed` and the `failedJobs`. Hand those to the dispatcher again instead of calling `notify()` again, which would store a second notice. The dispatcher's own error, thrown as is until now, is its `cause`: a caller that matched on it (a `QueueError` such as `ENQUEUE_TIMEOUT`) reads `error.cause`.
