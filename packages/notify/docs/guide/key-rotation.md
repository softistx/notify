# Rotating the VAPID key

A Web Push subscription is bound to the public key it was made under, and each
stored subscription keeps that key's id (`kid`). The key file keeps the history,
so a rotation never kills the devices already subscribed.

## The steps

1. **Rotate.** A new current key goes first; the old ones stay.

   ```sh
   push-keys rotate --file /run/secrets/push-vapid.json
   ```

2. **Restart the app.** `loadVapidKeyFile` returns an immutable ring read once
   at start-up, so a rotation is seen after a restart. (`createNotify` reads
   `keys.current` on every call, so an app that holds its own mutable wrapper
   with a `current` getter over a reloaded ring is followed without one.)
   Pass the **same** ring object to the sender (`createWebPushSender({ keyRing })`)
   and to `push.keys`: with two copies, subscriptions record a key the sender
   no longer signs with (`unknown-key`).
3. **Clients move on their own.** `preferences.get(...).push.publicKey` now
   answers the new key. The UI calls `subscribe(publicKey)` again; the browser
   replaces the old subscription and reports the endpoint it replaced
   (`replaced` of `usePushSubscription`). Send it to `unsubscribePush`.
   See [ui.md](ui.md).
4. **Old devices keep working.** Each is sent with its own `kid`, so the old key
   must stay in the file until no subscription uses it.
5. **Prune.** Once no stored subscription carries an old `kid`:

   ```sh
   push-keys prune --file /run/secrets/push-vapid.json --keep <current-kid>
   ```

   Pruning a key still in use makes those sends `refused` (`unknown-key`).
   `prune` is irreversible: back the file up first.

## Checking

```sh
push-keys public --file /run/secrets/push-vapid.json   # current kid and public key
```

The two ids a subscription may carry are `kid` (the key it was made under) and
the ring's current one (`kid` in `preferences.get`). A mismatch is normal
after a rotation until the device subscribes again.
