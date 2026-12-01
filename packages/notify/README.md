# @softistx/notify

Notifications in one flow: a notice is recorded once and delivered per user preference by type and channel (in-app, Web Push, e-mail).

> **Not published yet.** The core service, its ports and `./testing` are in place; the MongoDB store (`@softistx/notify-mongo`) and the queues (`./redis`) land in later slices.

## Install

```sh
bun add @softistx/notify
```

No runtime dependency. The Web Push sender and the mailer are ports you pass in: `@softistx/push`'s sender and `@softistx/mail`'s `Mailer` fit them structurally, and the package imports neither.

## Usage

```ts
import { createNotify, defineNotices } from '@softistx/notify';

const catalogue = defineNotices({
	types: {
		comment: {},
		invoice: { sensitive: true, defaults: { mail: true } },
		security: { locked: ['inApp', 'mail'], sensitive: true },
	},
});

const notify = createNotify({
	catalogue,
	store, // a NoticeStore: notify-mongo, or createMemoryStore() in specs
	dispatcher, // a Dispatcher: the queue, or createInlineDispatcher() in specs
	recipients: { contact: async (who) => ({ locale: 'en', email: await verifiedEmail(who), canReceive: true }) },
	render: (notice, { locale, channel, preview }) =>
		preview
			? { title: `New ${notice.type}`, body: String(notice.data['text']), href: `/n/${notice.ref}` }
			: { title: 'You have a notification', href: '/inbox' },
	push, // optional PushSender
	mail, // optional Mailer
});

await notify.notify({ iss, sub }, { type: 'comment', ref: 'doc-1', data: { text: 'Hello' } });
```

A recipient is `{ iss, sub }`. The library depends on no identity provider.

## API

**Catalogue.** `defineNotices({ types })`. Each type takes `sensitive?`, `locked?: ChannelId[]` and `defaults?: Partial<Record<ChannelId, boolean>>`. `ChannelId` is `'inApp' | 'push' | 'mail'`. Built-in defaults: in-app on, push on, mail off; previews off. A locked channel is always on and a write to it is refused.

**`createNotify({ catalogue, store, dispatcher, render, recipients, push?, mail?, clock?, newId? })`** returns:

| Member | What it does |
| --- | --- |
| `notify(recipient, { type, ref?, data? })` | Stores the notice, then enqueues `{ noticeId }`. `null` when the user turned every channel off. |
| `notices.list(recipient, { first, after?, unread? })` | `{ items, pageInfo, unreadCount, seenUpTo }`, newest first, rendered for the in-app centre. |
| `markRead(recipient, ids \| 'all')` | Returns how many changed. |
| `markSeen(recipient, upTo)` | Moves `seenUpTo` forward only; reads nothing. |
| `preferences.get(recipient)` | `{ value, showPreviews, push: { available, publicKey, keyId } }`; `value[type][channel]` is the effective choice. |
| `preferences.update(recipient, { value?, showPreviews? })` | `null` clears a choice. |
| `subscribePush(recipient, json)` | Stores a device from `PushSubscription.toJSON()`. Returns `{ id, endpoint }`, never the keys. |
| `unsubscribePush(recipient, endpoint)` | `true` when one was removed. |
| `deliver({ noticeId })` | Decides the channels, then delivers each. Returns a `DeliveryReport`. |
| `deliverPush(noticeId, subscriptionId)` / `deliverMail(noticeId)` | One delivery each: the seam a queue worker calls. |

**Ports.** `NoticeStore` (notices, preferences, push subscriptions), `Dispatcher { enqueue(job) }`, `PushSender { available, publicKey, kid, send(target, payload, { ttl, topic, kid }) }` answering `{ kind: 'sent' | 'gone' | 'retryable' | 'refused' }`, `Mailer { send(message) }`, `Recipients { contact(recipient) }` and `Render`.

**Errors.** `NotifyError` with a `code`: `push-unavailable`, `notice-not-found`, `invalid-subscription`, `unknown-type`, `unknown-channel`, `channel-locked`, `delivery-retryable` (with `retryAfterMs` when known). `StoreFailure` is what a store adapter throws for a failure; an absence is `null`.

**Delivery.** A push goes to each subscription when the type's push is on and the recipient `canReceive`; mail goes to the verified address only. Outcomes: sent; gone (404/410: the subscription is deleted); refused (final, completes); retryable (throws `delivery-retryable` after the other deliveries ran). The payload is `{ title, body?, url, tag }` with tag `type:ref` (the notice id when there is no ref), TTL 86400 s, and a topic of 32 characters from the SHA-256 of the tag. It holds at most 3993 bytes: a longer body is cut on a code point and ends with `…`; if it still does not fit, the delivery is refused (`payload-too-large`).

**Preview rule.** Full content (title, body) goes to push and mail only when the user turned previews on and the type is not `sensitive`. Otherwise `render` is called with `preview: false` and the core drops any body; the push `url` is always an app path (`/...`), anything else is refused.

### `@softistx/notify/testing`

`createMemoryStore()`, `createInlineDispatcher()` (set its `handler` to `notify.deliver`), `createFakePushSender({ outcome? })`, `createFakeMailer()` and `describeNoticeStore(name, makeStore)`, the conformance suite (`bun:test`) every store adapter runs:

```ts
import { describeNoticeStore } from '@softistx/notify/testing';

describeNoticeStore('my store', () => makeCleanStore());
```

## Traps

- **One copy of the package at run time.** `StoreFailure` and `NotifyError` are tested with `instanceof`; an adapter peers `@softistx/notify`, it never bundles it.
- **An absence is `null`, a failure throws.** A store that returns `null` for a failure hides it.
- **The user's `inApp` choice is fixed when the notice is recorded.** A notice recorded while in-app was off never appears in the centre, even if it is turned on later.
- **`deliver` is retried as a whole until the queue splits it.** Prefer `deliverPush` and `deliverMail` in workers so one dead device does not resend the others.
- **`preview: false` is the app's job to word.** The core removes the body but cannot invent a generic title; `render` must return one.
- **The mail idempotency key is `notice-<id>`.** A mailer that deduplicates sends a retried notice once.
- **`seenUpTo` is not "read".** Opening the bell marks notices seen; only `markRead` reads them.

## Documentation

See [docs/](docs/README.md).

## Licence

MIT
