# Preferences, sensitive types and locked channels

Every notice type has three channels, `inApp`, `push` and `mail`. What is on
for a user is, in order: the channel is **locked** (always on), else the user's
own choice, else the type's `defaults`, else the built-in default (in-app on,
push on, mail off).

```ts
const catalogue = defineNotices({
	types: {
		comment: {}, // built-in defaults
		invoice: { sensitive: true, defaults: { mail: true } },
		security: { locked: ['inApp', 'mail'], sensitive: true },
	},
});
```

## Reading and writing

```ts
const view = await notify.preferences.get({ iss, sub });
// view.value.comment.push  -> true (effective choice, locked channels are true)
// view.showPreviews        -> the user's choice, else the catalogue's showPreviews (false)
// view.push                -> { available, publicKey, kid }

await notify.preferences.update(
	{ iss, sub },
	{ value: { comment: { push: false, mail: null } }, showPreviews: true }, // null: back to the default
);
```

`update` returns the new view. It is refused whole, before anything is written,
with a `NotifyError`:

| Code | Cause |
| --- | --- |
| `unknown-type` | a type that is not in the catalogue |
| `unknown-channel` | a channel other than `inApp`, `push`, `mail` |
| `channel-locked` | a write to a channel the type locks, `null` included |

## Locked channels

`locked` makes a channel always on for a type and refuses writes to it. The
view reports the effective value only: it does not list the locks. The UI gets
them from the catalogue, which the app already has (see
[ui.md](ui.md#preferences-grid)).

## Sensitive types and previews

A notice's content (title and body) goes to push and mail only when the user
turned previews on **and** the type is not `sensitive`. Otherwise `render` is
called with `preview: false`, the core drops any body, and the app words a
generic title (`"You have a notification"`) with a link only. A sensitive type
shows no content on a locked screen whatever the user chose.

Previews are off for a recipient who never chose. `defineNotices({ showPreviews:
true, types })` turns that default on; the recipient's own choice still wins. A
`false` written by a store older than this option counts as a choice.

```ts
render: (notice, { preview }) =>
	preview
		? { title: titleOf(notice), body: bodyOf(notice), href: pathOf(notice) }
		: { title: 'You have a notification', href: '/inbox' },
```

The in-app centre always shows the full notice: it is behind the user's
session.

## Quiet hours and grouped pushes

Two things hold a push back. In-app notices and mail are never held.

**Quiet hours** belong to the recipient: a window of local clock times in an
IANA time zone. A window may cross midnight (`22:00` to `07:00`). The zone is
resolved with `Intl`, so a change of daylight-saving time moves the end
correctly.

```ts
await notify.preferences.update(user, {
	quietHours: { start: '22:00', end: '07:00', timeZone: 'America/New_York' },
});
(await notify.preferences.get(user)).quietHours; // the window, or null
await notify.preferences.update(user, { quietHours: null }); // no window
```

A malformed time, equal start and end, or an unknown zone is
`invalid-argument`. A type that must always reach the user (a security alert)
opts out with `push: { ignoreQuietHours: true }`.

**A grouping window** belongs to the type: the first notice of the type opens a
window, and the push waits until it closes. Notices of the same type that
arrive in the window, and are still unread, go out as one push.

```ts
defineNotices({
	types: {
		comment: { push: { groupWithinMs: 60_000 } }, // 1 ms to 24 h
		security: { sensitive: true, push: { ignoreQuietHours: true } },
	},
});
```

When a held push is released:

- one notice still unread gives its normal push;
- several give one grouped push: your `render` gets `context.count`, the push
  carries no preview and no sensitive detail whatever `showPreviews` says, and
  a replaced tag, so a device shows one entry;
- a notice read in the app before the release is dropped, and nothing is sent
  when all of them were read;
- a notice read in the app after the release has claimed it, within seconds,
  is still pushed, so every device and every retry sees the same group;
- the notices are marked as carried in the store, atomically, so one is never
  pushed twice by two releases.

A push due inside quiet hours is released when the window ends; all the held
notices of the recipient then go out together, whatever their type. A grouping
window that ends inside quiet hours is released at the end of quiet hours.
Mail is delivered as usual, at once, unless the recipient has a
[daily digest](#daily-mail-digest).

The store keeps `pushHold` (`'quiet'` or `'group'`) and `pushedWith` on the
`Notice`, and `quietHours` in the preferences. A release is a delayed
`hold-<id>` job on the Redis queue (see the [Redis guide](redis.md)); a
dispatcher that cannot delay a job runs it at once, so the push is not held.
The inline test dispatcher honours `notBefore`, see the
[wiring guide](wiring.md#testing).

An app-wide default window is not offered: a user could not opt out of it.

## Grouped mail

A type with `mail: { groupWithinMs }` does not mail each notice at once:

```ts
defineNotices({
	types: {
		comment: {
			defaults: { mail: true },
			mail: { groupWithinMs: 15 * 60_000 }, // 1 ms to 24 h
		},
	},
});
```

The first notice whose mail is due opens one window per recipient. Every type
with a mail window shares it, and the type of that first notice gives the delay:
a type with a shorter window that joins later does not shorten it. When the
window closes, the held notices that are still unread and still allowed (the
recipient's mail choice and the `allowChannel` gate, both asked again at that
time) go out:

- several as **one** mail, rendered as the [daily digest](#daily-mail-digest)
  is (`kind: 'digest'`, the same preview rule, at most the newest 50);
- one as its normal mail;
- none as no mail.

A recipient with a `mailDigest` keeps the daily digest, and the window does not
apply. `mail: { immediate: true }` mails at once; a type cannot have both (a
`TypeError` when the catalogue is defined). In-app and push are unaffected.

The claim of a window is atomic, so a notice is mailed once. A retryable failure
is retried with the same notices and the same idempotency key
(`window-<noticeId>`). A recipient who cannot be mailed when the window closes
(no verified address, `canReceive: false`) gets no mail for those notices, as
for an immediate mail.

The store keeps `mailHold: 'group'` and `mailedWith` on the notice. With
MongoDB, run `syncNoticeStore` at the deploy before you use `groupWithinMs`:
the collection's validator changed.

## Daily mail digest

By default every notice is mailed at once. A recipient can ask for one mail a
day instead. In-app notices and pushes are never held by it.

```ts
await notify.preferences.update(user, {
	mailDigest: { hour: '08:00', timeZone: 'America/New_York' },
});
(await notify.preferences.get(user)).mailDigest; // { hour, timeZone }, or null
await notify.preferences.update(user, { mailDigest: null }); // mail at once
```

A malformed time or an unknown zone is `invalid-argument`; leaving `mailDigest`
out changes nothing. The zone is resolved with `Intl`, so a change of
daylight-saving time moves the digest correctly: a time that does not exist
that day runs just after the gap, a repeated one at its first pass.

**What goes in the digest.** When a notice's mail would go out (`mail` and
`baseUrl` set, the type's mail channel on, the type not `mail: { immediate:
true }`) and the recipient has a digest, the notice is stored with
`mailHold: 'digest'` and one delayed job is scheduled at the next digest time.
Types that must not wait (a security alert, a one-time code) opt out:

```ts
defineNotices({
	types: {
		comment: {},
		security: { sensitive: true, mail: { immediate: true } },
	},
});
```

**What the digest does.** At the digest time the job claims, atomically, every
notice of the recipient that is held for the digest and not yet mailed, and
sends one mail with the idempotency key `digest-<hash>` (one per recipient,
local day and digest time). Rules:

- notices created before the digest time are included, **read or not**: the
  digest is the day's record, and a notice read in the app is still listed;
- the `allowChannel` gate and the user's own mail choice are checked again per
  notice at digest time: a notice that is no longer allowed is left out, and
  nothing is sent when none is left;
- the list shows the newest 50 notices, and `count` is the total kept;
- a notice is never mailed twice: a retry after a failed send finds the same
  set, and a re-run after success finds nothing;
- a recipient who cannot be mailed (no verified address, `canReceive` false)
  keeps the notices for the next digest.

**Rendering.** Your `render` is called with `kind: 'digest'` (optional on the context, so existing renders compile), `notice` the
latest notice, `notices` the listed ones (oldest first), `count` the total kept (which can exceed `notices.length`, capped at 50)
and `preview` true only when every one allows a preview. Its title and body
become the mail's subject and header; the core then appends one line per notice,
each rendered with the usual `render` (with its own preview rule) and linked
with `new URL(href, baseUrl)`. Branch on `context.kind` to word the header
("3 new notices"); `href` is an app path as for any mail.

```ts
render: (notice, context) =>
	context.kind === 'digest'
		? { title: `Your daily digest (${context.count})`, href: '/inbox' }
		: { title: 'New comment', href: `/c/${notice.ref}` },
```

The store keeps `mailHold` (`'digest'`) and `mailedWith` on the `Notice`, and
`mailDigest` in the preferences. The digest is a delayed job on the Redis queue
(see the [Redis guide](redis.md)); the inline test dispatcher honours it like
a held push, see the [wiring guide](wiring.md#in-specs).

## Channel gate: an organisation-level switch

An app can switch push and mail off for a type without touching the user's own
choice, for example an organisation that turns a type off for everyone. Give
`createNotify` an `allowChannel` port:

```ts
const notify = createNotify({
	// ...
	allowChannel: async ({ recipient, type, channel, notice }) =>
		(await policyFor(recipient)).allows(type, channel), // true: let it out
});
```

- It is asked **at delivery time** (in `planDelivery`, and again in
  `deliverPush` and `deliverMail`, so a job planned before the switch still
  stops), for `push` and `mail` only. **In-app is never gated**: the notice is
  stored and visible in the centre.
- `false` skips the channel for that notice (`channel-gated` as the skip reason
  of `deliverPush` and `deliverMail`, an empty `push` list and `mail: false` in
  the plan). A held push (quiet hours, grouping) that is gated is not pushed,
  and a gated notice swept up by another notice's held push is left out of it
  and of its count.
- The gate comes after the user's own choice and the contact: it is asked only
  for a channel that would otherwise go out. It overrides a type's `locked`
  channel too: the organisation outranks the catalogue.
- **A gate that throws or rejects fails closed.** The channel is skipped and
  `onWarning` gets `{ code: 'channel-gate-failed', noticeId, channel, error }`.
  Keep the gate fast: it runs once per notice and channel, and once per held
  type.
- The same port answers the preferences read, with `notice: null` (there is no
  notice yet; answer from the recipient and the type). `preferences.get`
  returns `disabledBy`, only the gated entries:

```ts
const view = await notify.preferences.get(user);
// view.disabledBy -> { invoice: { push: 'organisation', mail: 'organisation' } }
// view.value.invoice.push -> the user's own choice, still stored
```

  Grey the control out when `view.disabledBy[type]?.[channel]` is set.
  `preferences.update` still stores the user's choice for a gated channel, and
  it applies again when the gate lets the channel through. Without the port,
  `disabledBy` is `{}` and nothing changes.

## The in-app choice is fixed at record time

A notice recorded while `inApp` was off never appears in the centre, even if it
is turned on later. `notify()` returns `null` when the user turned every
channel off for the type.
