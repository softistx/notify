# UI wiring

Three parts of the house UI stack carry the browser side: the service worker
helpers and the `usePushSubscription` hook of `@softistx/alxia-react-router`,
and the bell and the preferences grid of `@softistx/material`. This page wires
them to the [GraphQL recipe](graphql.md). The props below are those of the
versions current when this page was written; the types of the installed
packages are the source.

## 1. The service worker

Push is off by default in the worker. Turn it on in the worker's entry:

```ts
// the service worker bundle only, never a page
import { startWorker } from '@softistx/alxia-react-router/pwa/worker';

startWorker({
	contract, // your defineWorkerContract(...)
	push: { icon: '/icons/192.png', badge: '/icons/badge.png', fallbackTitle: 'Notification' },
});
```

`push: true` shows the default notification. The worker reads the payload the
core sends, `{ title, body?, url?, tag? }`: the `url` is an app path, the `tag`
makes a device replace the earlier notice of the same `type:ref`. A click
focuses an open window of the app and goes to the same-origin `url`; a
cross-origin `url` is refused. With no payload, or one it cannot read, a push
still shows `fallbackTitle`, never a silent push.

A sensitive type (or a user without previews) sends a generic title and a
link only: nothing to do in the worker.

## 2. The opt-in

`usePushSubscription` never asks for permission on mount; `subscribe` asks
inside the click.

```tsx
import { usePushSubscription } from '@softistx/alxia-react-router/pwa/react';

function PushOptIn({ publicKey }: { publicKey: string }) {
	const push = usePushSubscription();
	const [subscribePush] = useMutation(SUBSCRIBE_PUSH_MUTATION);
	const [unsubscribePush] = useMutation(UNSUBSCRIBE_PUSH_MUTATION);

	async function turnOn() {
		const json = await push.subscribe(publicKey); // asks the permission, subscribes
		if (!json) return; // refused or unsupported
		await subscribePush({ variables: { subscription: json } });
		if (push.replaced) {
			// another VAPID key made the old one: drop it on the server
			await unsubscribePush({ variables: { endpoint: push.replaced } });
		}
	}

	return <button disabled={push.status !== 'available'} onClick={turnOn}>Turn on notifications</button>;
}
```

- `publicKey` comes from `notificationPreferences { push { available publicKey } }`.
  Show the opt-in only when `available` is true.
- `push.status` is `available`, `asking`, `granted`, `denied`, `install-required`
  (iOS outside an installed app: explain how to add it to the home screen) or
  `unsupported`. Use it for the card's text.
- Turning notifications off: `const endpoint = await push.unsubscribe()`, then
  `unsubscribePush({ endpoint })` when it is not `null`.
- `subscribe` sends the JSON to `subscribePush` as is
  (`{ endpoint, expirationTime, keys: { p256dh, auth } }`); the server never
  returns the keys.

Here `useMutation` and the `*_MUTATION` documents are your GraphQL client's.

## 3. The bell

`NotificationBell` takes the loaded notices and the three pieces of
bookkeeping the core keeps: `unreadCount` (the server total, since the list is
paged), `seenUpTo` (the "N new" bubble clears once the panel was opened) and
the handlers.

```tsx
import { NotificationBell } from '@softistx/material';

<NotificationBell
	notices={data.notices.edges.map(({ node }) => ({
		...node,
		body: node.body ?? undefined, // GraphQL answers null, the bell wants it absent
		href: node.href ?? undefined,
	}))}
	unreadCount={data.notices.unreadCount}
	seenUpTo={data.notices.seenUpTo ?? undefined}
	onSeen={(upTo) => markNoticesSeen({ variables: { upTo } })}
	onMarkRead={(ids) => markNoticesRead({ variables: { ids } })}
	onMarkAllRead={() => markNoticesRead({ variables: {} })} // no ids: all
	settingsHref="/settings/notifications"
	hasMore={data.notices.pageInfo.hasNextPage}
	onLoadMore={fetchMore}
/>
```

- A notice of the bell is `{ id, type, title, body?, href?, createdAt, readAt? }`: map the schema's `null`s to `undefined` as above.
- Opening the panel calls `onSeen` (the "seen" watermark); only a row or a
  "mark as read" button reads a notice. They are two things: `seenUpTo` is not
  "read".
- `types` maps a notice type to its icon, tone and topic chip.

## 4. Preferences grid

`NotificationPreferencesGrid` is controlled. It takes rows (`types`), columns
(`channels`), the effective `value[typeId][channelId]`, `onChange` and the
previews switch.

```tsx
import { NotificationPreferencesGrid } from '@softistx/material';

// from your catalogue (code), not from the GraphQL view: the view has no locks
const CATALOGUE = {
	comment: { label: 'Comments' },
	security: { label: 'Security', sensitive: true, locked: ['inApp', 'mail'] },
} as const;

const types = Object.entries(CATALOGUE).map(([id, definition]) => ({
	id,
	label: definition.label,
	sensitive: 'sensitive' in definition ? definition.sensitive : false,
	// the core's `locked` array becomes a Record<channelId, reason> here
	locked: Object.fromEntries(
		('locked' in definition ? definition.locked : []).map((channel) => [channel, 'Always on for your security']),
	),
}));

<NotificationPreferencesGrid
	types={types}
	channels={[
		{ id: 'inApp', label: 'In-app' },
		{
			id: 'push',
			label: 'Push',
			// the device is not subscribed: switches off and one alert says why
			...(pushOff
				? { unavailable: { reason: 'Push is not turned on on this device', action: <PushOptIn publicKey={publicKey} /> } }
				: {}),
		},
		{ id: 'mail', label: 'Mail' },
	]}
	value={value} // value[type][channel], from notificationPreferences, ids mapped back to inApp|push|mail
	onChange={(type, channel, enabled) => update({ preferences: [{ type, channel: TO_ENUM[channel], enabled }] })}
	showPreviews={view.showPreviews}
	onShowPreviewsChange={(showPreviews) => update({ showPreviews })}
	pending={pending}
	error={error}
/>
```

- The channel ids are the core's (`inApp`, `push`, `mail`); the GraphQL enum
  (`IN_APP`, `PUSH`, `MAIL`) is mapped at the edge, in both directions.
- A recipient's daily mail digest is `mailDigest { hour timeZone }` in the GraphQL page: a time picker and a zone, with a switch for "one mail a day" that sends `null` when off. The digest does not change the in-app list or the push.
- A channel the organisation switched off (`view.disabledBy[type]?.[channel]`, `disabledChannels` in the GraphQL page) should be greyed out; keep showing the user's own `value`, which applies again when the channel is re-enabled. See the [channel gate](guide/preferences.md#channel-gate-an-organisation-level-switch).
- `locked` in the grid is a `Record<channelId, reason>`: the switch shows its
  value, read-only, and one alert explains it. The core's `locked` is an array
  of channel ids on the catalogue; map it as above. A write to a locked cell is
  refused by the core (`channel-locked`) anyway.
- Revert the cell and set `error` when the mutation fails: the grid keeps no
  state of its own.
- `onShowPreviewsChange` makes the lock-screen previews block appear; leave it
  out and the block is not shown.
