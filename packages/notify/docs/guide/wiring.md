# Wiring an app end to end

The order is the data's: a catalogue, the store, the queues, the key file, the
service, the workers. Every name below is exported by the packages; the values
in capitals or in `declare` lines are yours.

```sh
bun add @softistx/notify @softistx/notify-mongo @softistx/push @softistx/mongo @softistx/redis mongodb zod
```

## 1. The catalogue

The notice types the app sends, with what is fixed about each:

```ts
import { defineNotices } from '@softistx/notify';

export const catalogue = defineNotices({
	types: {
		comment: {},
		invoice: { sensitive: true, defaults: { mail: true } },
		security: { locked: ['inApp', 'mail'], sensitive: true },
	},
});
```

`sensitive`, `locked` and `defaults` are explained in
[Preferences](preferences.md).

## 2. The store (MongoDB)

```ts
import { createNoticeStore, syncNoticeStore } from '@softistx/notify-mongo';

await syncNoticeStore(db); // at deploy time, never per request
const store = createNoticeStore(db);
```

See the [store guide](https://github.com/softistx/notify/blob/develop/packages/notify-mongo/docs/guide/wiring.md).

## 3. The VAPID key file

One file holds the Web Push identity and its history. Create it once, with the
CLI that ships with `@softistx/push` (it prints no private key):

```sh
push-keys generate --file /run/secrets/push-vapid.json --subject mailto:ops@example.com
push-keys public   --file /run/secrets/push-vapid.json   # the current kid and public key
```

Load it at start-up. `loadVapidKeyFile` answers `null` for an absent file, so
an app without keys still starts (push is then unavailable):

```ts
import { createWebPushSender, loadVapidKeyFile } from '@softistx/push';

const keyRing = await loadVapidKeyFile('/run/secrets/push-vapid.json');
const push = keyRing
	? { sender: await createWebPushSender({ keyRing }), keys: keyRing }
	: undefined;
```

Pass the same `keyRing` object to the sender and to `keys`, never two copies of
it, so both see a rotation together.

The file must be mode 0600 and owned by the app's uid in a container. Rotation
is in [Key rotation](key-rotation.md).

## 4. The Redis queues and the dispatcher

```ts
import { createRedisDispatcher, notifyQueueDefinitions } from '@softistx/notify/redis';
import { defineRedis, openRedis } from '@softistx/redis';

const redis = await openRedis(
	defineRedis({ uri: process.env.REDIS_URL ?? '', prefix: 'myapp:prod', queues: notifyQueueDefinitions }),
);
const dispatcher = createRedisDispatcher(redis.queues);
```

Details, retries and job ids: [Background delivery over Redis](redis.md).

## 5. Mail through a `Mailer`

`mail` is any object with `send({ to, subject, text, html, idempotencyKey? })`;
a `@softistx/mail` `Mailer` fits as is. It needs `baseUrl`, the app's https
origin: a mail link is `new URL(href, baseUrl)`, where `href` is the app path
`render` returned.

```ts
import type { Mailer } from '@softistx/notify';

declare const mailer: Mailer; // a @softistx/mail Mailer fits structurally
const mail = mailer;
const baseUrl = 'https://app.example'; // https origin: no path, query or credentials
```

A mailer that throws an error named `MailRefused` is final; any other throw is
retried by the queue. The send carries the idempotency key `notice-<id>`, or
`digest-<hash>` for a [daily digest](preferences.md#daily-mail-digest), where
`render` is called with `kind: 'digest'`.

## 6. The service

```ts
import { createNotify } from '@softistx/notify';
import { checkEndpoint } from '@softistx/push';

export const notify = createNotify({
	catalogue,
	store,
	dispatcher,
	recipients: {
		contact: async ({ iss, sub }) => {
			const user = await findUser(iss, sub); // your lookup
			return user && { locale: user.locale, email: user.verifiedEmail, canReceive: !user.disabled };
		},
	},
	render: (notice, { preview }) =>
		preview
			? { title: `New ${notice.type}`, body: String(notice.data['text'] ?? ''), href: `/n/${notice.ref ?? notice.id}` }
			: { title: 'You have a notification', href: '/inbox' },
	push,
	checkEndpoint: (endpoint) =>
		checkEndpoint(endpoint, {
			allowedHosts: ['fcm.googleapis.com', '*.push.services.mozilla.com', 'web.push.apple.com', '*.notify.windows.com'],
		}),
	mail,
	baseUrl,
});
```

`render` is called with `preview: false` for a sensitive type or a user who
turned previews off: it must then word a generic title. `href` is an app path
(`/…`) on every channel.

## 7. The workers

```ts
import { startNotifyWorkers } from '@softistx/notify/redis';

const workers = startNotifyWorkers(notify, redis.queues, {
	concurrency: { push: 8 },
	onFailed: (job) => console.error('notify job failed for good', job),
});

process.on('SIGTERM', async () => {
	await workers.stop({ grace: '10s' }); // before closing Redis
});
```

The workers may run in the API process or in a process of their own that shares
the Redis and the `prefix`.

### Without Redis

An app that runs without Redis (local development, a small install) delivers in
its own process. This replaces steps 4 and 7:

```ts
import { createInProcessDispatcher, createNotify } from '@softistx/notify';

const dispatcher = createInProcessDispatcher({
	onFailed: (error, job) => console.error('notice not delivered:', job.noticeId, error),
});
const notify = createNotify({ /* ...the options of step 6 */ dispatcher });
dispatcher.handler = notify.deliver; // before the first notice

process.on('SIGTERM', () => dispatcher.stop());
```

A due job runs inside `notify()`, which then resolves once the push and the mail
were tried: call it in the background of a request. Held pushes, mail windows
and digests wait on a timer. What it does not do:

- **No retry.** A delivery that throws goes to `onFailed` and is not run again.
- **Nothing survives a restart.** Jobs still waiting are lost when the process
  stops. The notices themselves are in the store.
- **One process only.** Several processes each keep their own timers.

## 8. Notify, and expose the rest

```ts
await notify.notify({ iss, sub }, { type: 'comment', ref: 'doc-1', data: { text: 'Hello' } });
```

`notify()` returns the stored notice, or `null` when the user turned every
channel off. The in-app centre, the preferences and the push subscription go
through the GraphQL recipe ([graphql.md](graphql.md)) and the UI parts
([ui.md](ui.md)).

## In specs

Replace the store, the dispatcher and the senders with the fakes of
`@softistx/notify/testing`. The fake push sender is the `push` option itself
and records what it was asked in `sent`:

```ts
import { createFakeMailer, createFakePushSender, createInlineDispatcher, createMemoryStore } from '@softistx/notify/testing';

const dispatcher = createInlineDispatcher();
const push = createFakePushSender(); // { keys: null } leaves push unavailable
const mail = createFakeMailer();
const notify = createNotify({ catalogue, store: createMemoryStore(), dispatcher, push, mail, baseUrl: 'https://app.example', recipients, render });
dispatcher.handler = notify.deliver; // a notice is delivered as soon as it is recorded
```

A job with a `notBefore` in the future (a held push) waits in the inline
dispatcher. Give it a clock, and release what is due:

```ts
let now = Date.parse('2030-01-15T23:00:00-05:00');
const dispatcher = createInlineDispatcher({ clock: () => now });
// ... notify(...): the push is held
now = Date.parse('2030-01-16T07:00:00-05:00');
await dispatcher.releaseDue(); // runs the jobs now due
```

A digest job is delayed the same way, and the inline dispatcher keeps one per
digest key, as a queue does.

`dispatcher.jobs` lists every job seen and `dispatcher.pending` the held ones.
It has no retry and no timers, and it keeps every job it saw, so it stays in
`/testing` and is not for production: use `createInProcessDispatcher` (above).
