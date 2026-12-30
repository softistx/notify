---
'@softistx/notify': minor
---

`createInProcessDispatcher({ onFailed })` delivers in the process that notifies, for an app that runs without Redis: due jobs at once, held pushes, mail windows and digests on a timer. Nothing is retried, and waiting jobs are lost when the process stops. Use it in place of `createInlineDispatcher` from `/testing`, which is for specs only.
