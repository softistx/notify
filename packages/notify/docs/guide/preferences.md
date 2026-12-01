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
// view.push                -> { available, publicKey, keyId }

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

## The in-app choice is fixed at record time

A notice recorded while `inApp` was off never appears in the centre, even if it
is turned on later. `notify()` returns `null` when the user turned every
channel off for the type.
