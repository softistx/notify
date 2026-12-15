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
// view.showPreviews        -> false until the user turns them on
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
Mail is delivered as usual, at once.

The store keeps `pushHold` (`'quiet'` or `'group'`) and `pushedWith` on the
`Notice`, and `quietHours` in the preferences. A release is a delayed
`hold-<id>` job on the Redis queue (see the [Redis guide](redis.md)); a
dispatcher that cannot delay a job runs it at once, so the push is not held.
The inline test dispatcher honours `notBefore`, see the
[wiring guide](wiring.md#testing).

An app-wide default window is not offered: a user could not opt out of it.

## The in-app choice is fixed at record time

A notice recorded while `inApp` was off never appears in the centre, even if it
is turned on later. `notify()` returns `null` when the user turned every
channel off for the type.
