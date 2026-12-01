# Troubleshooting

## `WebPushConfigError: Invalid VAPID configuration: ...`

Thrown by `createWebPushSender` (and `assertVapidKeys`) at start-up. `problems`
lists each fault:

- `publicKey is not base64url` or `privateKey is not base64url`: the value has other characters (a PEM, a hex string, a stray newline).
- `publicKey must decode to 65 bytes, got N`: you passed the private key, or a PEM or
  DER key. VAPID keys here are base64url: 65-byte uncompressed point public,
  32-byte scalar private. Make a pair with `generateVapidKeys()`.
- `publicKey must be an uncompressed point (0x04 prefix)`: a compressed key was given.
- `privateKey must decode to 32 bytes, got N`: not the raw scalar.
- `publicKey does not match privateKey (or is not a valid P-256 point)`: the two come from different pairs.
- `subject must be a mailto: or https: URL`: set `VAPID_SUBJECT=mailto:ops@example.com`.

## `WebPushConfigError` from `loadVapidKeyFile` or `parseVapidKeyRing`

`problems` lists each fault; none carries a key:

- `the key file mode is 0644, it must be 0600 (chmod 600)`: remove the group
  and other bits (`chmod 600 <file>`). In a container make the app's uid own
  the file.
- `the key file is not valid JSON` or `format must be 1`: not a file made by
  `push-keys`.
- `keys[n].kid must be a non-empty string`, `keys[n].kid "x" is a duplicate`:
  each key needs its own id.
- `keys[n]: publicKey does not match privateKey`: the two come from different
  pairs; regenerate with `push-keys rotate`.
- `cannot open the key file: EACCES` (or another code): the process cannot
  read it. Check the owner and the 0600 mode (the app's uid must own it).
- `the key file is not a regular file`: the path is a directory, a FIFO or a
  device. A symlink to a regular file is fine.
- `pass vapid or keyRing, not both` / `pass vapid or keyRing`: give
  `createWebPushSender` exactly one identity.

An absent file is not an error: `loadVapidKeyFile` returns `null`.

## `refused` / `unknown-key`

`send(..., { kid })` named a key the ring does not hold, usually a `kid` that
was pruned while subscriptions still used it. Re-subscribe those clients, or
keep the key (`push-keys prune --keep`) until none is left.

## `push-keys: ... does not exist; run generate first`

`rotate`, `prune` and `public` need an existing file. Create it with
`push-keys generate --file <path> --subject mailto:...`.

## `push-keys: --file <path> is required`

Every command takes `--file`. `--subject` is also required by `generate`,
`--keep <kid>...` by `prune`; an extra argument is refused
(`unexpected argument`).

## `push-keys: another push-keys is running on <path>; remove <path>.lock if no other run is active`

A change holds `<path>.lock` while it runs. Wait for the other run, or, when
none is active (a crash), delete the lock file and run again.

## `push-keys: ... already exists` / `must be kept` / `no such kid`

`generate` never overwrites (use `rotate`); `prune` keeps the current key and
only drops ids that exist.

## `refused` / `invalid-endpoint`

`detail` says why. The endpoint must be https, on the default port, without
credentials, on a named host that is not `localhost`, `.local`, `.internal` or
an IP address. Real push services (FCM, Mozilla, Apple, Windows) all pass.
Refuse such a subscription when it is posted, with `checkEndpoint`.

## `WebPushConfigError: ... timeoutMs must be a finite integer above 0`

`timeoutMs` was `0`, negative, fractional, `NaN` or infinite. Omit it for the
10 s default, or pass a positive integer of milliseconds.

## `refused` / `invalid-endpoint` with `endpoint host is not allowed` or `has an empty label`

The host is not in the `allowedHosts` you passed (exact name or `*.suffix`; the
wildcard does not match the bare suffix), or the name has an empty label
(`a..b.com`, `localhost..`). Subscriptions from real push services never do.

## `refused` / `invalid-subscription`

`keys.p256dh` is not a 65-byte uncompressed point or `keys.auth` is not 16
bytes, both base64url. Store what `subscription.toJSON()` returned, unchanged.

## `refused` / `payload-too-large`

The payload is over 3993 bytes. Send an identifier and let the service worker
fetch the content.

## `refused` / `invalid-options`

`ttl` is a non-negative integer of seconds, `urgency` is one of `very-low`,
`low`, `normal`, `high`, and `topic` is 1 to 32 characters of `A-Z a-z 0-9 - _`.

## `refused` / `rejected` with `status: 401` or `403`

The push service refused the VAPID token. Typical causes: the browser
subscribed with a different `applicationServerKey` than the server's public
key (the subscription belongs to the old pair, delete it and subscribe again),
a wrong `subject`, or a clock far off from real time (the token carries an
expiry).

## `refused` / `rejected` with `status: 413`

The push service found the body too large. Keep the payload well under the 3993-byte limit.

## `TypeError`, `RangeError`, `Error` from the lower-level helpers

- `encryptPayload` / `encryptFor`: `TypeError: p256dh must be a 65-byte uncompressed point`, `auth must be 16 bytes`, `RangeError: payload is over 3993 bytes`. `send` turns the first two into `invalid-subscription` and the third into `payload-too-large`.
- `verifyVapidJwt`: `not a JWT`, `bad signature` (wrong key or tampered token), `alg is not ES256`.
- `fromBase64Url`: `TypeError: not base64url`.

## `refused` / `rejected` with `status: 400`

The push service did not accept the request, often a bad `Topic` or `TTL` it
dislikes, or a subscription made for another service. A redirect (3xx) is
refused as well: the sender never follows redirects.

## `gone` for every subscription after a deploy

The VAPID key pair changed. Subscriptions are bound to the public key they were
created with: keep the pair stable.

## `retryable` with `status: 408`

The push service timed out reading the request. Retry; it is not a refusal.

## `retryable` without a `status`

The request itself failed: DNS, connection reset or the timeout
(`timeoutMs`, default 10 s). `error` holds the error's name (`TypeError`, `TimeoutError`), never its message.

## The browser shows nothing though `sent`

The service worker must handle `push` and call `showNotification`
(`userVisibleOnly: true` subscriptions require a visible notification), and the
page needs notification permission. The server side cannot see this.
