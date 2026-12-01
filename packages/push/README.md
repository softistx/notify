# @softistx/push

Send Web Push from a server: VAPID (RFC 8292), `aes128gcm` payload encryption
(RFC 8291 over RFC 8188), the `TTL`, `Urgency` and `Topic` headers, and a typed
outcome that tells you what to do next. WebCrypto and `fetch` only: **no runtime
dependency**, no native module. Developed and tested on Bun.

It sends. It does not store subscriptions, queue or retry: you get a
`SendOutcome` and decide. (`@softistx/notify` builds the stored, queued flow on
top of it.)

> **Not published yet.** The package is built in `softistx/notify`; its first
> release comes with the rest of the family.

## Install

```sh
bun add @softistx/push
```

The `typescript` peer is only for the shipped types.

## Usage

Generate the VAPID pair once and keep it in your secrets:

```ts
import { generateVapidKeys } from '@softistx/push';

console.log(await generateVapidKeys());
// { publicKey: 'BN...', privateKey: '...' }
```

Give the public key to the browser as `applicationServerKey`. Changing the pair
invalidates every existing subscription.

Then send. This example runs as is once the three variables are set:

```ts
import { createWebPushSender, type PushSubscriptionData } from '@softistx/push';

const push = await createWebPushSender({
	vapid: {
		publicKey: process.env.VAPID_PUBLIC_KEY ?? '',
		privateKey: process.env.VAPID_PRIVATE_KEY ?? '',
		subject: process.env.VAPID_SUBJECT ?? '', // 'mailto:ops@example.com'
	},
	allowedHosts: [
		'fcm.googleapis.com',
		'*.push.services.mozilla.com',
		'web.push.apple.com',
		'*.notify.windows.com',
	],
});

// What the browser's `subscription.toJSON()` gave you, stored unchanged.
declare const subscription: PushSubscriptionData;

const outcome = await push.send(
	subscription,
	JSON.stringify({ title: 'Order shipped', url: '/orders/42' }),
	{ ttl: 3600, urgency: 'normal', topic: 'order-42' },
);

switch (outcome.kind) {
	case 'sent':
		break;
	case 'gone': // 404 or 410: delete the subscription
		console.log('delete', subscription.endpoint);
		break;
	case 'retryable': // 408, 429, 5xx, network, timeout
		console.log('retry after', outcome.retryAfterMs ?? 'your backoff');
		break;
	case 'refused': // final, never retry this message
		console.log('refused', outcome.reason, outcome.detail);
		break;
}
```

| Outcome | When | Do |
| --- | --- | --- |
| `sent` | 2xx | nothing |
| `gone` | 404, 410 | delete the subscription |
| `retryable` | 408, 429, 5xx, network error, timeout | retry, after `retryAfterMs` when set |
| `refused` | any other 4xx, a redirect, or a local refusal (`reason`) | do not retry this message |

Check an endpoint when someone subscribes (`send` runs the same check):

```ts
import { checkEndpoint } from '@softistx/push';

const result = checkEndpoint('https://fcm.googleapis.com/fcm/send/abc', {
	allowedHosts: ['fcm.googleapis.com'],
});
if (!result.ok) throw new Error(result.reason);
```

Test your own code against the fake sender, and read what the real one
encrypted:

```ts
import { createFakeWebPushSender, createTestSubscription } from '@softistx/push/testing';

const fake = createFakeWebPushSender();
fake.queue({ kind: 'gone', status: 410 }); // the next send answers "gone"
const browser = await createTestSubscription();
await fake.send(browser.subscription, 'hello');
console.log(fake.sent[0]?.payload); // 'hello'

// With the real sender and a fake `fetch`: decrypt the request body.
// const text = new TextDecoder().decode(await browser.decrypt(body));
```

## Key file and rotation

A key file holds the VAPID identity and its history, so a key can be replaced
without killing the subscriptions made under the old one:

```json
{
	"format": 1,
	"subject": "mailto:ops@example.com",
	"keys": [
		{ "kid": "3f9c1a2b", "publicKey": "BN...", "privateKey": "...", "createdAt": "2026-12-01T00:00:00.000Z" },
		{ "kid": "a81d44e0", "publicKey": "BM...", "privateKey": "...", "createdAt": "2026-06-01T00:00:00.000Z" }
	]
}
```

The first key is current; older keys stay so they can sign for the
subscriptions made with them. Manage the file with the `push-keys` CLI (no
private key on the command line or in its output):

```sh
push-keys generate --file /run/secrets/push-vapid.json --subject mailto:ops@example.com
push-keys rotate   --file /run/secrets/push-vapid.json   # new current key first, old ones kept
push-keys prune    --file /run/secrets/push-vapid.json --keep 3f9c1a2b   # drop the others
push-keys public   --file /run/secrets/push-vapid.json   # current kid and public key
```

Load it and sign per subscription:

```ts
import { createWebPushSender, loadVapidKeyFile } from '@softistx/push';

const keyRing = await loadVapidKeyFile('/run/secrets/push-vapid.json');
if (!keyRing) throw new Error('push is not configured'); // absent file: null

const push = await createWebPushSender({ keyRing });
// Browsers subscribe with keyRing.current.publicKey; store keyRing.current.kid
// with each subscription, then sign with it:
declare const subscription: import('@softistx/push').PushSubscriptionData;
await push.send(subscription, '{"title":"Hi"}', { kid: 'a81d44e0' });
```

`parseVapidKeyRing(jsonOrText)` builds the same ring from key file JSON that
came from elsewhere (a secret manager).

## API

### `@softistx/push`

- `createWebPushSender({ vapid, fetch?, timeoutMs?, now?, allowedHosts? })`
  resolves to `{ send(subscription, payload, { ttl?, urgency?, topic? }) }`.
  `send` always resolves to a `SendOutcome`, never throws for a refusal or a
  network failure. It throws `WebPushConfigError` at creation when a key, the
  subject or `timeoutMs` is wrong.
  - `timeoutMs`: a finite integer above 0, default 10000.
  - `allowedHosts`: exact hosts or `*.suffix` patterns; anything else is
    refused as `invalid-endpoint`. The wildcard never matches the bare suffix.
  - `fetch`: replace it to route through an egress proxy; it must not follow
    redirects.
  - `now`: the clock of the JWT expiry, for specs.
- `loadVapidKeyFile(path)` resolves to a `VapidKeyRing` or `null` (absent
  file); `parseVapidKeyRing(json)` (object or text).
  `VapidKeyRing` is `{ subject, current: { kid, publicKey }, get(kid), kids }`;
  `get` returns the signing `VapidConfig` or `null`. Both throw
  `WebPushConfigError` listing every problem.
- `createWebPushSender({ keyRing })` instead of `vapid` (exactly one);
  `send(sub, payload, { kid? })` signs with that key, the current one when
  omitted, and refuses an id the ring lacks as `unknown-key`. With a single
  `vapid` pair the `kid` is ignored.
- CLI `push-keys generate|rotate|prune|public` (the package's `bin`).
- `generateVapidKeys()`, `checkVapidKeys(config)` (the problems, empty when
  usable), `assertVapidKeys(config)` (throws), `normalizeVapidKeys(config)`
  (unpadded base64url), `WebPushConfigError` (`problems`).
- `checkEndpoint(endpoint, { allowedHosts? })`, `isSafeEndpoint`.
- `signVapidJwt`, `verifyVapidJwt`, `vapidAuthorization`, `VAPID_TOKEN_SECONDS`
  (12 h), `MAX_PAYLOAD_BYTES` (3993), `parseRetryAfter`, `outcomeOf`,
  `toBase64Url`, `fromBase64Url`.
- Key file types: `VapidKeyFile` (`{ format, subject, keys }`) and `VapidKeyEntry` (`{ kid, publicKey, privateKey, createdAt }`).
- `SendOutcome` is `{ kind: 'sent'; status; location? } | { kind: 'gone'; status } | { kind: 'retryable'; status?; retryAfterMs?; error? } | { kind: 'refused'; reason: RefusalReason; status?; detail? }`.
- Types: `PushSubscriptionData`, `VapidConfig`, `SendOptions`, `SendOutcome`,
  `PushUrgency`, `RefusalReason`, `WebPushSender`, `WebPushSenderOptions`,
  `EndpointCheck`, `EndpointOptions`.

### `@softistx/push/testing`

`createFakeWebPushSender` (records `sent`, answers `queue(...)`d outcomes, then
`sent`), `createTestSubscription` (a browser stand-in with real keys and
`decrypt(body)`), `encryptFor`, `encryptPayload`, `decryptPayload`, and the
types `FakeWebPushSender`, `TestSubscription`, `RecordedSend`.

## Traps

- **The key file must be mode 0600.** `loadVapidKeyFile` throws on any group or
  other permission bit (not checked on Windows). `push-keys` writes it 0600
  through a temp file and a rename.
- **In a container the file's owner is the process's uid.** A secret mounted
  as root with 0600 is unreadable by a non-root app (and 0644 is refused):
  mount it with the app's uid (`uid`/`mode` on the secret) or copy it at start.
- **Rotation flow.** `rotate` makes a new current key. Clients that fetch the
  public key see a new one, re-subscribe and report the endpoint they replaced;
  delete that old subscription. Old subscriptions keep working because each is
  sent with its stored `kid`. Once no subscription uses an old `kid`, `prune`
  it. Pruning a key still in use makes those sends `refused` / `unknown-key`.
  `prune` refuses to drop the current key or an unknown id.
- **Concurrent runs.** `push-keys` takes an exclusive `<file>.lock` for each
  change; a second run is refused ("another push-keys is running"), never
  merged. A crashed run can leave the lock: remove it once no run is active.
- **Symlinks.** A key file that is a symlink is read through it, and `rotate`
  and `prune` write beside the real file, so the link stays a link. The mode
  checked is the target's.
- **Only the mode bits are checked.** Any group or other bit is refused (0700
  too), 0400 is accepted; the owner is not checked.
- **`prune` is irreversible.** Back the file up first: a dropped private key
  cannot be recovered, and its subscriptions can no longer be signed for.
- **The `push-keys` bin needs Node or Bun** to run (`#!/usr/bin/env node`).
- **`push-keys generate` never overwrites**; it refuses an existing file.
- **A key pair change kills every subscription.** Subscriptions are bound to
  the public key they were made with; keep the pair stable.
- **`checkEndpoint` judges the text of the URL.** It cannot see what a name
  resolves to: block egress to private networks too when the server can reach
  them, and pass `allowedHosts` when you know the push services you accept.
- **The payload limit is 3993 bytes** (one 4096-byte record, no padding). Send
  an identifier and let the service worker fetch the rest.
- **A padded VAPID key is accepted and normalised**; the `k=` parameter always
  carries the unpadded form.
- **A network failure carries only the error's name** (`TypeError`,
  `TimeoutError`) in `retryable.error`: a custom `fetch` may put the endpoint
  or a token in its message, so it is never copied.
- **Retries are yours.** `retryable` carries `retryAfterMs` when the service
  sent `Retry-After`; cap the tries and never retry `refused`.
- **`sent` is not "shown".** The service worker must handle `push` and call
  `showNotification`.

## Documentation

See [docs/](docs/README.md): the guide, troubleshooting and roadmap.

## Licence

MIT
