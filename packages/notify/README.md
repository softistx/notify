# @softistx/notify

Notifications in one flow: a notice is recorded once and delivered per user preference by type and channel (in-app, Web Push, e-mail).

## Install

```sh
bun add @softistx/notify
```

No runtime dependency (`@softistx/redis` and `zod` are optional peers, for `./redis` only). The Web Push sender and the mailer are ports you pass in: the result of `@softistx/push`'s `createWebPushSender(...)` is the `sender` as is, and `@softistx/mail`'s `Mailer` fits the mailer structurally. The package imports neither.

## Usage

```ts
import { createNotify, defineNotices } from '@softistx/notify';
import { checkEndpoint, createWebPushSender, loadVapidKeyFile } from '@softistx/push';

const catalogue = defineNotices({
	types: {
		comment: {},
		invoice: { sensitive: true, defaults: { mail: true } },
		security: { locked: ['inApp', 'mail'], sensitive: true },
	},
});

const ring = await loadVapidKeyFile('/run/secrets/push-vapid.json'); // null until `push-keys generate` ran

const notify = createNotify({
	catalogue,
	store, // a NoticeStore: notify-mongo, or createMemoryStore() in specs
	dispatcher, // a Dispatcher: the queue, createInProcessDispatcher() without Redis, or createInlineDispatcher() in specs
	recipients: {
		contact: async (who) => ({
			locale: 'en',
			email: await verifiedEmail(who), // your lookup; undefined when unverified
			canReceive: true,
		}),
	},
	render: (notice, { locale, channel, preview }) =>
		preview
			? {
					title: `New ${notice.type}`,
					body: String(notice.data['text'] ?? ''),
					// A notice with no ref links to its own page.
					href: `/n/${notice.ref ?? notice.id}`,
				}
			: { title: 'You have a notification', href: '/inbox' },
	push: ring
		? { sender: await createWebPushSender({ keyRing: ring }), keys: ring }
		: undefined, // no key file yet: push is unavailable
	checkEndpoint: (endpoint) => checkEndpoint(endpoint, { allowedHosts }),
	mail, // optional Mailer; needs baseUrl
	baseUrl: 'https://app.example',
});

const sent = await notify.notify(
	{ iss, sub },
	{ type: 'comment', ref: 'doc-1', data: { text: 'Hello' } },
);
```

`store`, `dispatcher`, `verifiedEmail`, `ring` (the key ring, see `push-keys` in `@softistx/push`), `allowedHosts`, `mail`, `iss` and `sub` are yours. `notify()` returns the stored notice, or `null` when the user turned every channel off.

A recipient is `{ iss, sub }`. The library depends on no identity provider.

## API

**Catalogue.** `defineNotices({ types, showPreviews? })`. `showPreviews` (default `false`) is what applies to a recipient who never chose; a `sensitive` type stays generic either way. Each type takes `sensitive?`, `locked?: ChannelId[]` `defaults?: Partial<Record<ChannelId, boolean>>` `mail?: { immediate?, groupWithinMs? }` (`MailOptions`: `immediate: true` mails the type at once even when the recipient has a daily digest; `groupWithinMs` groups the mail over a window of 1 ms to `MAX_GROUP_WINDOW_MS`, see [Grouped mail](docs/guide/preferences.md#grouped-mail); a type cannot have both) and `push?: { groupWithinMs?, ignoreQuietHours? }` (`PushHoldOptions`: a grouping window of 1 ms to `MAX_GROUP_WINDOW_MS`, and an opt-out of the recipient's quiet hours; see [Quiet hours and grouped pushes](docs/guide/preferences.md#quiet-hours-and-grouped-pushes)). `ChannelId` is `'inApp' | 'push' | 'mail'`. Built-in defaults: in-app on, push on, mail off; previews off unless `showPreviews: true`. A locked channel is always on and a write to it is refused.

**`createNotify({ catalogue, store, dispatcher, render, recipients, push?, mail?, baseUrl?, defaultLocale?, checkEndpoint?, allowChannel?, onWarning?, clock?, newId? })`** returns the service below. `createNotify<T>` infers the type ids `T` from the catalogue (`defineNotices` keeps them as literals), so `notify(recipient, { type: 'nope' })` does not compile; `render` gets a `Notice<T>` and `preferences.update` takes `PreferencesUpdate<T>`. A catalogue typed `string` keeps every id open.

| Member | What it does |
| --- | --- |
| `notify(recipient, { type, ref?, data? })` | Stores the notice, then enqueues `{ noticeId }`. `null` when the user turned every channel off. |
| `notices.list(recipient, { first?, after?, unread? })` | `{ items, pageInfo, unreadCount, seenUpTo }`, newest first, rendered for the in-app centre. |
| `markRead(recipient, ids \| 'all')` | Returns how many changed. At most 100 ids (more is `invalid-argument`); `'all'` has no limit. |
| `markSeen(recipient, upTo)` | Moves `seenUpTo` forward only; reads nothing. A future date counts as now; an invalid `Date` is `invalid-argument`. |
| `preferences.get(recipient)` | `{ value, disabledBy, showPreviews, quietHours, mailDigest, push: { available, publicKey, kid } }`; `value[type][channel]` is the user's effective choice, and `disabledBy[type][channel]` is `'organisation'` when the app's `allowChannel` gate switches that push or mail channel off (see [Channel gate](docs/guide/preferences.md#channel-gate-an-organisation-level-switch)). |
| `preferences.update(recipient, { value?, showPreviews?, quietHours?, mailDigest? })` | `null` clears a choice. `mailDigest` is `{ hour: 'HH:MM', timeZone }` or `null` (mail at once; see [Daily mail digest](docs/guide/preferences.md#daily-mail-digest)); a bad value is `invalid-argument`. `quietHours` is `{ start: 'HH:MM', end: 'HH:MM', timeZone }` or `null` (see [Quiet hours and grouped pushes](docs/guide/preferences.md#quiet-hours-and-grouped-pushes)); a bad window is `invalid-argument`. |
| `subscribePush(recipient, json)` | Stores a device from `PushSubscription.toJSON()`. Returns `{ id, endpoint }`, never the keys. Refused as `invalid-subscription`: an endpoint over 2048 characters, a `p256dh` that is not a 65-byte uncompressed P-256 point, an `auth` that is not 16 bytes (both base64url). The `userAgent` is cut to 512 characters. |
| `unsubscribePush(recipient, endpoint)` | `true` when one was removed. |
| `planDelivery(noticeId, { only? })` | `{ push: subscriptionId[], mail: boolean }`, or `null` when the notice is gone or the recipient cannot be reached. What a queue worker fans out. |
| `deliver({ noticeId })` | Runs the plan, then each delivery. Returns a `DeliveryReport`. |
| `deliverPush(noticeId, subscriptionId)` / `deliverMail(noticeId)` / `deliverDigest(digest)` / `deliverMailWindow(noticeId)` | One delivery each: the seam a queue worker calls. `digest` is a `DigestJob` (`{ iss, sub, key, at }`, exported with `MailDigest` and `MailHold`). |

**Options.**

- `push?: { sender, keys }`. `sender.send(subscription, payload, { ttl, topic, kid? })`, `kid` being the key the subscription was made under, answers `{ kind: 'sent' | 'gone' | 'retryable' | 'refused' }`; `@softistx/push`'s sender fits as is. `keys` is `{ current: { kid, publicKey } }` or `null` (pass the same ring object to the sender's `keyRing` and to `keys`, so both see a rotation together): push is available when it is not `null`. `current` is read on every call, never copied, so a rotating key-ring is followed without a restart. Each subscription keeps the `kid` it was made under.
- `mail?` and `baseUrl`. `baseUrl` is required with `mail` and must be an https origin (`https://app.example`, no path, query or credentials); both are checked when the service is created and a mistake throws a `TypeError`. A mail link is `new URL(href, baseUrl)`.
- `defaultLocale` (`'en'`): the locale for a recipient whose contact has none.
- `checkEndpoint(endpoint)`: refuses a push endpoint before it is stored, answering `{ ok, reason? }`. `@softistx/push`'s `checkEndpoint(endpoint, { allowedHosts })` fits. A refusal is `invalid-subscription`.
- `allowChannel({ recipient, type, channel, notice })`: an organisation-level switch. Asked at delivery time for `push` and `mail`, never for in-app; `false` skips the channel for that notice, a throw fails closed. See [Channel gate](docs/guide/preferences.md#channel-gate-an-organisation-level-switch).
- `onWarning(warning)`: told of what a delivery could not do without failing (see Traps).

**Ports.** `NoticeStore` (notices, preferences, push subscriptions), `Dispatcher { enqueue(job) }`, `Mailer { send(message) }`, `Recipients { contact(recipient) }` and `Render`. The store's `upsertSubscription` replaces any subscription on the same endpoint, whoever owns it, in one atomic step.

**Exported names.** Values: `defineNotices`, `createNotify`, `NotifyError`, `StoreFailure`, `CHANNEL_IDS` (`['inApp', 'push', 'mail']`), `PUSH_TTL_SECONDS` (86400) and `MAX_PAYLOAD_BYTES` (3993). Types: `Catalogue`, `NoticeTypeDefinition`, `PreferencesView`, `PreferencesUpdate`, `AllowChannel`, `ChannelGateInput`, `GatedChannel`, `DisabledBy`, `DeliveryReport` (`{ noticeId, push: DeliveryOutcome[], mail: DeliveryOutcome | null }`), `DeliveryOutcome` (`sent`, `gone`, `refused` or `skipped`, the last two with a `reason`) and `NotifyWarning` (`subscription-success-not-recorded`, `subscription-removed` with a `reason` of `unknown-key`, `invalid-subscription` or `expired`, and `push-refused` with the sender's `reason`; each with `noticeId` and `subscriptionId`, plus `channel-gate-failed` with `noticeId` (`null` on a preferences read), `channel` and `error`), beside the port and record types.

**Errors.** `NotifyError` with a `code`: `push-unavailable`, `invalid-subscription`, `unknown-type`, `unknown-channel`, `channel-locked`, `invalid-argument`, `delivery-retryable` (with `retryAfterMs` when known), `enqueue-failed` (the notice is stored but a delivery job was not enqueued: hand `failedJobs` to the dispatcher again, [never `notify()` again](docs/troubleshooting.md#notifyerror-enqueue-failed)). `StoreFailure` is what a store adapter throws for a failure; an absence is `null`.

**Delivery.** A push goes to each subscription when the type's push is on and the recipient `canReceive`; mail goes to the verified address only. Outcomes: sent; gone (404/410: the subscription is deleted); refused (final, completes); retryable (throws `delivery-retryable` after the other deliveries ran). The payload is `{ title, body?, url, tag }` with tag `type:ref` (the notice id when there is no ref), TTL 86400 s, and a topic of 32 characters from the SHA-256 of the tag. It holds at most 3993 bytes: a longer body is cut on a code point and ends with `…`; if it still does not fit, the delivery is refused (`payload-too-large`).

**Grouped pushes.** When several held notices are released as one push, `render` is called with `count` (2 or more) and `preview: false`; a custom `NoticeStore` must also implement `setQuietHours`, `claimHeldPush` and `listPushedWith`, which `describeNoticeStore` checks.

**Grouped mail.** A type with `mail: { groupWithinMs }` holds its mail: the first held notice opens one window per recipient, shared by every type that has a mail window, and its type gives the delay. At the close, the notices still unread and still allowed go out as one mail (`render` with `kind: 'digest'`); a single one goes out as its normal mail, and none sends nothing. A recipient with a `mailDigest` keeps the digest. A custom `NoticeStore` must also implement `findHeldMail`, `claimHeldMail` and `listMailedWith`, which `describeNoticeStore` checks. See [Grouped mail](docs/guide/preferences.md#grouped-mail).

**Daily mail digest.** A recipient who sets `mailDigest` gets the mail of every type not marked `mail: { immediate: true }` as one mail a day, at that local time (DST-safe), instead of one per notice. In-app and push are unaffected. The digest lists every notice held and created before the digest time, since the last one, read or not (it is a record of the day, and a notice read in the app is still part of it); each is rendered with your `render` (`RenderContext.kind` is `'digest'`, `notices` holds the listed notices) and the list is capped at the newest 50. A custom `NoticeStore` must also implement `setMailDigest`, `claimMailDigest` and `listMailedWith`, which `describeNoticeStore` checks. The `allowChannel` gate is asked per notice at digest time. A notice is never mailed twice.

**Preview rule.** Full content (title, body) goes to push and mail only when the user turned previews on (or never chose and the catalogue has `showPreviews: true`) and the type is not `sensitive`. Otherwise `render` is called with `preview: false` and the core drops any body; `href` is an app path on every channel (`/...`: one leading slash, no `//`, no backslash, no control character or whitespace, and it stays on the origin it is resolved against); anything else is refused (`invalid-url`) for push and mail alike.

### `@softistx/notify/testing`

`createMemoryStore()`, `createInlineDispatcher()` (set its `handler` to `notify.deliver`), `createFakePushSender({ keys?, outcome? })` (its `setKey` rotates the key), `createFakeMailer()` and `describeNoticeStore(name, makeStore, { breakStore? })`, the conformance suite (`bun:test`) every store adapter runs. `breakStore(store)` makes the store fail (close its connection); the suite then checks every call rejects with `StoreFailure`:

```ts
import { describeNoticeStore } from '@softistx/notify/testing';

describeNoticeStore('my store', () => makeCleanStore());
```

### Background delivery (Redis)

`@softistx/notify/redis` runs delivery on three `@softistx/redis` queues (`@softistx/redis` and `zod` are optional peers, needed for this subpath only).

```ts
import {
	createRedisDispatcher,
	startNotifyWorkers,
} from '@softistx/notify/redis';

// queues: { deliver, push, mail }, the bound `notify-deliver`, `notify-push` and `notify-mail` queues
const notify = createNotify({ /* … */ dispatcher: createRedisDispatcher(queues) });
const workers = startNotifyWorkers(notify, queues, { concurrency: { push: 8 } });
await workers.stop({ grace: '10s' }); // on shutdown
```

| Export | What it does |
| --- | --- |
| `notifyDeliverQueue`, `notifyPushQueue`, `notifyMailQueue`, `notifyQueueDefinitions` | The queue definitions: 5 attempts, backoff doubling from 30 s to 30 min, finished jobs kept a day or the last 1,000,000. `defineNotifyQueues({ attempts, backoff })` builds them with other values. Give them to `defineRedis({ queues })`. |
| `bindNotifyQueues(client)` | The three queues bound by hand to a Bun `RedisClient`, no prefix. |
| `createRedisDispatcher(queues, { priority? })` | A `Dispatcher` that adds job `notice-<id>` to `notify-deliver`; adding it again keeps the first. |
| `startNotifyWorkers(notify, queues, { concurrency?, onOutcome?, onFailed?, onRetry?, onError? })` | `notify-deliver` sends a daily digest itself (`digest-<hash>` jobs), closes a mail window (`window-<noticeId>` jobs), or plans once and adds `push-<hash of noticeId and subscriptionId>` per device and `mail-<noticeId>`; the push and mail workers deliver. Returns `{ stop({ grace? }) }`. `onOutcome` gets a `NotifyJobOutcome` (`{ queue: 'push' | 'mail' | 'digest' | 'mail-window', noticeId, subscriptionId?, outcome }`). |

A retryable outcome fails only its own job, and the queue retries it (the provider's `retryAfterMs` sets the wait, 1 s to 30 min); `refused` and `skipped` are final and reach `onOutcome`. A job that spends its attempts stays `failed` for 7 days (`queue.retry(id)` runs it again) and reaches `onFailed` (`console.error` without one); `onRetry` sees each retry and `onError` the worker's own errors (`console.error` by default). See the [guide](docs/guide/redis.md).

## Traps

- **One copy of the package at run time.** `StoreFailure` and `NotifyError` are tested with `instanceof`; an adapter peers `@softistx/notify`, it never bundles it.
- **An absence is `null`, a failure throws.** A store that returns `null` for a failure hides it.
- **The user's `inApp` choice is fixed when the notice is recorded.** A notice recorded while in-app was off never appears in the centre, even if it is turned on later.
- **A retried `deliver` re-sends the channels that already went out.** It runs the whole plan again, so a second push can reach a device that got the first, and a mail the idempotency key does not absorb goes twice. In workers, call `planDelivery` once and enqueue `deliverPush` per subscription and `deliverMail` as jobs of their own.
- **A push that went out is never retried for a bookkeeping failure.** If the store cannot record the success (`markSubscriptionSuccess`), `deliver` still answers `sent` and calls `onWarning` with `subscription-success-not-recorded`; without a hook it is swallowed.
- **A subscription the sender can never reach is deleted.** A `refused` push with the reason `unknown-key` or `invalid-subscription`, and a subscription whose `expirationTime` has passed, are deleted like a `gone` one and reported as `subscription-removed`. Any other refusal (a 403, say) keeps the subscription and is reported as `push-refused`.
- **`allowChannel` fails closed.** A gate that throws or rejects skips that channel for the notice (push and mail only, never in-app) and calls `onWarning` with `channel-gate-failed`; the notice is not retried for it. In `preferences.get` the channel then shows as `disabledBy: 'organisation'`.
- **`mail` without `baseUrl` throws at creation**, and so does a `baseUrl` that is not an https origin. A mail link is never built from the rendered `href` alone.
- **`preview: false` is the app's job to word.** The core removes the body but cannot invent a generic title; `render` must return one.
- **The mail idempotency key is `notice-<id>`.** A mailer that deduplicates sends a retried notice once.
- **Delivery over the queues is at least once.** A crash after a push left but before the job was recorded sends it again. The job ids and the mail idempotency key absorb duplicates of a notice, a device and a mail; a push has no key, so a rare duplicate on a device is possible. The `tag` makes the device replace the earlier notice.
- **Job ids are kept a day, or the last 1,000,000 jobs per queue, whichever trims first.** Re-enqueueing a notice inside that window is a no-op, which is the idempotency; outside it the notice is delivered again. To re-send one inside it, remove its jobs.
- **A `newId` whose ids are empty, over 256 characters or hold `{` or `}` is not a valid job id.** The job id is then a SHA-256 digest (`<prefix>-<43 characters>`); the payload keeps the real id. Prefer short, brace-free ids.
- **Worker concurrency is per queue and per process** (1 by default). Raise `concurrency.push` for many devices; the mailer's own rate limit bounds `concurrency.mail`. Stop the workers (`stop()`) before closing Redis.
- **`seenUpTo` is not "read".** Opening the bell marks notices seen; only `markRead` reads them.

## Documentation

See [docs/](docs/README.md): wiring an app end to end, preferences, key rotation, Redis delivery, the [GraphQL recipe](docs/graphql.md), the [UI wiring](docs/ui.md), troubleshooting and the roadmap.

## Licence

MIT
