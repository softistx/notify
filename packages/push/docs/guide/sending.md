# Sending Web Push

## 1. Keys and configuration

A VAPID identity is a P-256 key pair plus a contact `subject`. Generate it once
and keep it in the environment:

```ts
import { generateVapidKeys } from '@softistx/push';
console.log(await generateVapidKeys());
```

```sh
VAPID_PUBLIC_KEY=BN...      # base64url, 65 bytes, shared with browsers
VAPID_PRIVATE_KEY=...       # base64url, 32 bytes, secret
VAPID_SUBJECT=mailto:ops@example.com
```

`createWebPushSender` checks the three at start-up and throws a
`WebPushConfigError` whose `problems` list every fault, including a public key
that does not belong to the private key. Run the same check on its own with
`checkVapidKeys`, which returns the problems instead of throwing.

### Rotating keys

To replace the key without losing subscriptions, keep the identity in a key
file (`push-keys generate`, `rotate`, `prune`; see the README) and pass the
ring: `createWebPushSender({ keyRing: await loadVapidKeyFile(path) })`. New
subscriptions use `keyRing.current`; store its `kid` with each, and send with
`{ kid }`. A `kid` the ring lacks is refused as `unknown-key`.

## 2. Subscribe in the browser

The browser needs the public key:

```ts
declare const VAPID_PUBLIC_KEY: string; // from your server
const registration = await navigator.serviceWorker.ready;
const subscription = await registration.pushManager.subscribe({
	userVisibleOnly: true,
	applicationServerKey: VAPID_PUBLIC_KEY,
});
await fetch('/push/subscribe', { method: 'POST', body: JSON.stringify(subscription.toJSON()) });
```

On the server, validate before storing:

```ts
import { checkEndpoint } from '@softistx/push';

// `input` is the parsed request body of your subscribe handler.
declare const input: { endpoint: string };

const check = checkEndpoint(input.endpoint);
if (!check.ok) throw new Error(check.reason); // answer 400 with it
```

The check judges the text of the URL (https, default port, no credentials, a
named public host). It cannot know what a name resolves to. If the server can
reach private networks, also block egress to them at the network level.

When you know the services you accept, pass `allowedHosts` (to
`checkEndpoint` and to `createWebPushSender`): exact hosts or `*.suffix`
patterns, the wildcard never matching the bare suffix.

```ts
const allowedHosts = [
	'fcm.googleapis.com',
	'*.push.services.mozilla.com',
	'web.push.apple.com',
	'*.notify.windows.com',
];
```

## 3. Send

```ts
import {
	createWebPushSender,
	generateVapidKeys,
	type PushSubscriptionData,
} from '@softistx/push';

const push = await createWebPushSender({
	vapid: { ...(await generateVapidKeys()), subject: 'mailto:ops@example.com' },
});
declare const subscription: PushSubscriptionData;
const message = { title: 'New message', url: '/chat/7' };

const outcome = await push.send(subscription, JSON.stringify(message), {
	ttl: 3600,        // seconds the push service holds it; default 86400, 0 = now or never
	urgency: 'high',  // 'very-low' | 'low' | 'normal' | 'high'
	topic: 'chat-7',  // 1 to 32 base64url characters; a new message replaces a pending one
});
```

The maximum payload is 3993 bytes (a 4096-byte record minus header, delimiter
and tag). Larger messages are refused locally as `payload-too-large`: send an
id and let the service worker fetch the rest.

Options to `createWebPushSender`: `fetch` (route through an egress proxy; it
must not follow redirects), `timeoutMs` (a finite integer above 0, default
10000; anything else throws `WebPushConfigError`), `allowedHosts` (see section
2), `now` (a clock for the JWT expiry, for specs).

## 4. Act on the outcome

| `kind` | Meaning |
| --- | --- |
| `sent` | accepted (201 usually); `location` is the message URL when given |
| `gone` | 404 or 410: the subscription no longer exists, delete it |
| `retryable` | 408, 429, 5xx, timeout or network failure; `retryAfterMs` when `Retry-After` was sent |
| `refused` | final: 400, 401, 403, 413, other 4xx (408 aside), a redirect, or a local refusal |

`refused` carries a `reason`: `invalid-endpoint`, `invalid-subscription`,
`invalid-options`, `unknown-key`, `payload-too-large` (all decided before any request) or
`rejected` (the service answered, see `status`).

A retry loop keeps the caller's policy: respect `retryAfterMs`, cap the number
of tries, and never retry `refused`.

```ts
import {
	createWebPushSender,
	generateVapidKeys,
	type PushSubscriptionData,
	type SendOutcome,
} from '@softistx/push';

const push = await createWebPushSender({
	vapid: { ...(await generateVapidKeys()), subject: 'mailto:ops@example.com' },
});

async function deliver(sub: PushSubscriptionData, text: string): Promise<SendOutcome | undefined> {
	for (let attempt = 0; attempt < 4; attempt++) {
		const outcome = await push.send(sub, text);
		if (outcome.kind === 'retryable') {
			await Bun.sleep(outcome.retryAfterMs ?? 2 ** attempt * 1000);
			continue;
		}
		return outcome;
	}
	return undefined; // still failing after four tries
}
```

## 5. What goes on the wire

- `Authorization: vapid t=<ES256 JWT>, k=<public key>`; the JWT audience is the
  endpoint's origin, it lives 12 hours.
- `Content-Encoding: aes128gcm`, one 4096-byte record (no padding), a fresh salt and a fresh
  sender key pair for every message.
- `TTL`, and `Urgency` and `Topic` when set.

The lower-level pieces are exported: `signVapidJwt`, `verifyVapidJwt`,
`vapidAuthorization` and the constant `VAPID_TOKEN_SECONDS`; `MAX_PAYLOAD_BYTES`
is the size limit; `parseRetryAfter` and `outcomeOf` are the response mapping.

## 6. Tests

`@softistx/push/testing`:

- `createFakeWebPushSender()` implements `WebPushSender`, records `sent`
  (subscription, payload, options), answers `{ kind: 'sent', status: 201 }`, or
  the outcomes you `queue(...)`.
- `createTestSubscription()` makes a browser stand-in with real keys:
  `subscription` to pass in, `decrypt(body)` to read a request body.
- `decryptPayload`, `encryptPayload` and `encryptFor(testSubscription, payload)` are the raw pieces.

```ts
import { expect } from 'bun:test';
import { createWebPushSender, generateVapidKeys } from '@softistx/push';
import { createTestSubscription } from '@softistx/push/testing';

const vapid = { ...(await generateVapidKeys()), subject: 'mailto:ops@example.com' };
const browser = await createTestSubscription();
let body!: Uint8Array;
const push = await createWebPushSender({
	vapid,
	fetch: (async (_url, init) => {
		body = init!.body as Uint8Array;
		return new Response(null, { status: 201 });
	}) as typeof fetch,
});
await push.send(browser.subscription, 'hello');
expect(new TextDecoder().decode(await browser.decrypt(body))).toBe('hello');
```
