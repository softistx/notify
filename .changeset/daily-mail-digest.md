---
'@softistx/notify': minor
'@softistx/notify-mongo': minor
---

Daily mail digest. A recipient sets `mailDigest` (`{ hour: 'HH:MM', timeZone }`, or `null` for mail at once) through `preferences.update`, read back by `preferences.get`; a type declares `mail: { immediate: true }` to stay mailed at once. A notice whose mail would go out is held (`mailHold: 'digest'`) and a delayed job at the next digest time (DST-safe) claims every held, not yet mailed notice, read or not, re-checks `allowChannel` per notice, and sends one mail with the idempotency key `digest-<hash>` through your `render` (`RenderContext` gains `kind` and `notices`). A notice is never mailed twice; in-app and push are unaffected. `DeliverJob` gains `only: 'digest'` and `digest`, the Redis adapter schedules `digest-<hash>` jobs and reports `queue: 'digest'` outcomes, and the inline dispatcher dedupes them. `NoticeStore` gains `setMailDigest`, `claimMailDigest` and `listMailedWith`; `Notice` gains `mailHold` and `mailedWith`. In `@softistx/notify-mongo`, re-run `syncNoticeStore` to create the two new indexes.
