# Troubleshooting

Entries are headed by what you will see. The delivery queues have their own at
the end; the sender's refusals (`@softistx/push`) are in
[its troubleshooting](https://github.com/softistx/notify/blob/develop/packages/push/docs/troubleshooting.md).

## `NotifyError: push-unavailable`

`subscribePush` ran while `push.keys` is `null` or `push` was not given: no
VAPID key exists. Create the key file (`push-keys generate`), load it with
`loadVapidKeyFile` and pass `{ sender, keys: keyRing }`. A UI should show the
opt-in only when `preferences.get(...).push.available` is true.

```ts
const keyRing = await loadVapidKeyFile('/run/secrets/push-vapid.json'); // null: no file yet
```

## `NotifyError: invalid-subscription`

`subscribePush` refused the device. The message says why: no `endpoint`,
`keys.p256dh` or `keys.auth`; a `p256dh` that is not a 65-byte uncompressed
P-256 point or an `auth` that is not 16 bytes (base64url); an endpoint over
2048 characters or that is not an https URL; or a
`checkEndpoint` that said no (`The endpoint is refused: ...`, usually a host
outside `allowedHosts`). Log the message (never `keys`), and add the push
service's host to `allowedHosts` only when it is a real one.

## `NotifyError: invalid-argument`

A call got an argument it cannot use: `markRead` with more than 100 ids (use
`'all'`, or page), `markSeen` with an invalid `Date`, or `preferences.update`
with a `null` map of channels for a type. Fix the caller; nothing was written.

## `NotifyError: unknown-type`

A type that is not in the catalogue reached `notify()` or
`preferences.update`. Add it to `defineNotices({ types })`, or fix the
spelling. The check is exact.

## `NotifyError: unknown-channel`

`preferences.update` got a channel other than `inApp`, `push` or `mail`. In a
GraphQL API map the enum (`IN_APP`...) to the core's ids at the edge.

## `NotifyError: channel-locked`

An update wrote to a channel the type `locked`. Locked channels are always on.
The whole update is refused and nothing is written: remove that cell from the
request, and have the UI show the cell read-only.

## `NotifyError: delivery-retryable`

A push or a mail failed in a way worth retrying (the push service answered
408, 429 or 5xx, timed out, or the mailer threw something other than
`MailRefused`). `error.retryAfterMs` is set when the service said when to
retry. Under the Redis workers this fails only that job and the queue retries
it; a bare `deliver` throws it after the other deliveries ran. Nothing to fix
unless it never stops: look at the provider.

## `NotifyError: enqueue-failed`

`notify()` stored the notice, then the dispatcher refused at least one of its
delivery jobs. With Redis this is a queue that did not answer in time
(`ENQUEUE_TIMEOUT`) or a closed client; `error.cause` holds the queue's error,
or an `AggregateError` when several jobs failed. The other jobs were enqueued.

Do not call `notify()` again: it stores a second notice with a new id, and the
user can be told twice. Hand the failed jobs to the dispatcher instead:

```ts
try {
	await notify.notify(recipient, input);
} catch (error) {
	if (!(error instanceof NotifyError) || error.code !== 'enqueue-failed') throw error;
	for (const job of error.failedJobs ?? []) await dispatcher.enqueue(job);
}
```

A job that timed out may have been added all the same. That is safe with
`createRedisDispatcher`: its job ids come from the notice, so the queue keeps
the first one. A dispatcher of your own needs the same idempotency.

## Push outcomes: `gone`, `refused`, `retryable`

| Outcome | What the core does | You do |
| --- | --- | --- |
| `gone` (404, 410) | deletes the subscription | nothing: the device re-subscribes on its next visit |
| `refused` | final, the delivery completes, nothing is retried | read the `reason` in `onOutcome`; a `refused` for every device usually means the VAPID key (see the push troubleshooting) or a payload problem |
| `retryable` | throws `delivery-retryable` | nothing; the queue retries with backoff |

In a delivery report a `refused` with `invalid-url` means `render` returned an
`href` that is not an app path (`/...`: one leading slash, no `//`, no
backslash, no whitespace); `payload-too-large` means the push payload still
exceeded 3993 bytes after the body was cut.

## `channel-gate-failed`: a push or mail skipped by your `allowChannel`

Your `allowChannel` port threw or rejected, so the channel was skipped for that
notice (fail closed) and `onWarning` got `{ code: 'channel-gate-failed', noticeId, channel, error }`.
`noticeId` is `null` when the gate failed during `preferences.get`, where the
channel then reads `disabledBy: 'organisation'`. Fix the port (a policy store
that is down is the usual cause); the skipped notice is not retried. A gate
that returns `false` is not an error: the skip reason is `channel-gated`. In-app is never gated.

## `skipped`: `channel-off`, `channel-gated`, `no-verified-email`, `recipient-unreachable`, ...

Not an error: the delivery had nothing to do. `channel-off`: the user turned
the channel off (`channel-gated`: the app's `allowChannel` refused it). `no-verified-email`: `recipients.contact` returned no `email`.
`recipient-unreachable`: `canReceive` is false or `contact` returned `null`.
`notice-not-found`: the notice was removed. `mail-unavailable`: no `mail` or
`baseUrl` was given to `createNotify`.

## `TypeError` at `createNotify`: `mail` and `baseUrl`

`mail` without `baseUrl`, or a `baseUrl` that is not an https origin
(`https://app.example`, with no path, query or credentials). Mail links are
`new URL(href, baseUrl)`, never built from `href` alone.

## `TypeError: Notice type "x" locks unknown channel "y"`

`defineNotices` found a `locked` entry that is not `inApp`, `push` or `mail`. Fix the spelling in the catalogue; it throws at start-up, before anything is sent.

## `StoreFailure`

The store could not answer: a lost connection, a timeout, a refused write.
`error.cause` holds the driver's error. It is never an absence (an absence is
`null`). In a delivery job the queue retries it. `instanceof StoreFailure`
fails when two copies of `@softistx/notify` are installed (an adapter bundled
its own): make the adapter peer the one the app installed.

## `WebPushConfigError`

Thrown by `createWebPushSender`, `loadVapidKeyFile` or `parseVapidKeyRing`
with `problems` listing every fault: a bad key, a missing subject, a key file
that is not valid JSON, or one whose mode is not 0600 (mount a container
secret with the app's uid). The details are in
[`@softistx/push`'s troubleshooting](https://github.com/softistx/notify/blob/develop/packages/push/docs/troubleshooting.md).

## The same notice is delivered again, or not at all, after a queue trim

Job ids are `notice-<id>`, `push-<hash of noticeId and subscriptionId>` and
`mail-<noticeId>`. A job id that exists keeps the first job, which is the
idempotency, for a day or the last 1,000,000 jobs of the queue, whichever
trims first. An id that is empty, over 256 characters or holds `{` or `}`
cannot be a queue id: the job id then becomes `<prefix>-<43 characters>`, the
base64url SHA-256 of the raw id, so a job is not found by `queue.get('notice-<id>')`
(hash the id the same way, or look it up from the notice id the payload
carries). Keep your `newId` short and free of braces. To send a notice again
inside the window, remove its jobs (`queue.remove(id)`) or notify again (a new
notice has a new id).

## A push does not arrive: held or dropped

A push is held on purpose when the recipient has quiet hours or the type has
`push.groupWithinMs`. It is released at the end of the window by the delayed
`hold-<id>` job: check `queue.get('hold-<id>')` is `delayed` and that a
worker runs. At the release a notice read in the app meanwhile is dropped and
the plan reports `skipped: nothing-to-push` when nothing is left. Several
unread notices arrive as one grouped push with no preview. A dispatcher that
ignores `notBefore` sends at once. With MongoDB, run `syncNoticeStore(db)`
again at the deploy that adds this: it creates the two indexes the release
reads.

## A mail does not arrive: held for a mail window

A type with `mail: { groupWithinMs }` waits for the end of the recipient's window
on purpose (`mailHold: 'group'`; the mail step reports `skipped: window-held`).
It is sent by the delayed `window-<noticeId>` job of the notice that opened the
window: check that job is `delayed` and a worker runs. Notices read before the
window closes are left out.

If `syncNoticeStore` was not run since you upgraded `@softistx/notify-mongo`,
storing such a notice fails on the collection's validator (`StoreFailure`).

## A mail does not arrive: held for the digest

When the recipient has `mailDigest`, the mail of a notice waits for the digest
time on purpose (`mailHold: 'digest'`; the mail step reports `skipped:
digest-held`). It is sent by the delayed `digest-<hash>` job: check
`queue.get('digest-<hash>')` is `delayed` and a worker runs. The digest is
empty, and no mail goes, when every held notice was refused by `allowChannel`
or the user turned the type's mail off since (`onOutcome` reports `skipped: nothing-to-send`; an unreachable recipient is `recipient-unreachable` or `no-verified-email`, no mailer or `baseUrl` is `mail-unavailable`); a recipient with no verified
address keeps them until a later digest runs: the next one is scheduled when
the recipient's next notice arrives, nothing reschedules it on its own. A type that must arrive at once
declares `mail: { immediate: true }`. With MongoDB, run `syncNoticeStore(db)`
again at the deploy that adds this.

## A notice was stored but nothing was delivered

No worker is running for `notify-deliver`. `createRedisDispatcher` only adds
the job; `startNotifyWorkers` must run in some process that shares the Redis
(and the `prefix`) of the one that notifies. Check `queues.deliver.counts()`:
jobs `waiting` with no worker.

## `QueueError CLOSED`

`redis.close()` ran: `add` and `work` refuse afterwards (from `notify()` it is
the `cause` of an [`enqueue-failed`](#notifyerror-enqueue-failed)). Stop the notify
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
