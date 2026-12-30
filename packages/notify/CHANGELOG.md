# @softistx/notify

## 0.5.1

### Patch Changes

- [#54](https://github.com/softistx/notify/pull/54) [`f5f59e4`](https://github.com/softistx/notify/commit/f5f59e458e29b6f82745e65e485700da7477fde3) Thanks [@SteveGT96](https://github.com/SteveGT96)! - Declaration files are now written by Bun, and declaration maps (`.d.ts.map`) no longer ship; the API does not change. Their relative imports carry a `.js` extension, so the types also resolve under `moduleResolution: "nodenext"`.

## 0.5.0

### Minor Changes

- [#51](https://github.com/softistx/notify/pull/51) [`d31ecfa`](https://github.com/softistx/notify/commit/d31ecfaf79f5bade2e38e29eed68af85ce34ae64) Thanks [@SteveGT96](https://github.com/SteveGT96)! - `notify()` tries every delivery job of a notice even when one cannot be enqueued, then throws `NotifyError` with the new code `enqueue-failed` and the `failedJobs`. Hand those to the dispatcher again instead of calling `notify()` again, which would store a second notice. The dispatcher's own error, thrown as is until now, is its `cause`: a caller that matched on it (a `QueueError` such as `ENQUEUE_TIMEOUT`) reads `error.cause`.

## 0.4.0

### Minor Changes

- [#49](https://github.com/softistx/notify/pull/49) [`5933da2`](https://github.com/softistx/notify/commit/5933da2cc12107687dd9173342ed4117dcc3117f) Thanks [@SteveGT96](https://github.com/SteveGT96)! - `createInProcessDispatcher({ onFailed })` delivers in the process that notifies, for an app that runs without Redis: due jobs at once, held pushes, mail windows and digests on a timer. Nothing is retried, and waiting jobs are lost when the process stops. Use it in place of `createInlineDispatcher` from `/testing`, which is for specs only.

## 0.3.0

### Minor Changes

- [#42](https://github.com/softistx/notify/pull/42) [`bbbf34e`](https://github.com/softistx/notify/commit/bbbf34e8d84e7563730b95c084555b379a718f23) Thanks [@SteveGT96](https://github.com/SteveGT96)! - `defineNotices({ showPreviews: true, types })` shows previews to a recipient who never chose; the default stays `false`, a recipient's own choice wins, and a `sensitive` type stays generic.
  
  `StoredPreferences.showPreviews` is now `boolean | null`, `null` meaning not chosen. A custom `NoticeStore` returns `null` until `setShowPreviews` is called, whatever else it stored.

- [#42](https://github.com/softistx/notify/pull/42) [`bbbf34e`](https://github.com/softistx/notify/commit/bbbf34e8d84e7563730b95c084555b379a718f23) Thanks [@SteveGT96](https://github.com/SteveGT96)! - `mail.groupWithinMs` on a notice type groups its mail: the first held notice opens one window per recipient, and when it closes the notices still unread go out as one summary mail (the normal mail when one is left, none when all were read). A daily `mailDigest` and `mail.immediate` take precedence; a type cannot have both `immediate` and `groupWithinMs`.
  
  A custom `NoticeStore` must implement `findHeldMail` and `claimHeldMail`. With MongoDB, take `@softistx/notify-mongo` with this release and run `syncNoticeStore` before using the option.

## 0.2.0

### Minor Changes

- [#33](https://github.com/softistx/notify/pull/33) [`53120c8`](https://github.com/softistx/notify/commit/53120c8d7d6736fd0910a6b064e36c6e60416861) Thanks [@SteveGT96](https://github.com/SteveGT96)! - Add an optional `allowChannel` port to `createNotify` for organisation-level switches. It is asked at delivery time for push and mail (never in-app) in `planDelivery`, `deliverPush` and `deliverMail`; `false` skips the channel with the reason `channel-gated`, and a throw fails closed with a new `channel-gate-failed` warning. `preferences.get` gains `disabledBy` (`{ [type]: { push?, mail? } }` with `'organisation'`) so a UI can grey a channel out, while the user's own choice stays stored. Without the port nothing changes. New types: `AllowChannel`, `ChannelGateInput`, `GatedChannel`, `DisabledBy`.

- [#34](https://github.com/softistx/notify/pull/34) [`ce96952`](https://github.com/softistx/notify/commit/ce96952fd007ad212ae57229b2545769749139d7) Thanks [@SteveGT96](https://github.com/SteveGT96)! - Daily mail digest. A recipient sets `mailDigest` (`{ hour: 'HH:MM', timeZone }`, or `null` for mail at once) through `preferences.update`, read back by `preferences.get`; a type declares `mail: { immediate: true }` to stay mailed at once. A notice whose mail would go out is held (`mailHold: 'digest'`) and a delayed job at the next digest time (DST-safe) claims every held, not yet mailed notice, read or not, re-checks `allowChannel` per notice, and sends one mail with the idempotency key `digest-<hash>` through your `render` (`RenderContext` gains `kind` and `notices`). A notice is never mailed twice; in-app and push are unaffected. `DeliverJob` gains `only: 'digest'` and `digest`, the Redis adapter schedules `digest-<hash>` jobs and reports `queue: 'digest'` outcomes, and the inline dispatcher dedupes them. `NoticeStore` gains `setMailDigest`, `claimMailDigest` and `listMailedWith`; `Notice` gains `mailHold` and `mailedWith`. In `@softistx/notify-mongo`, re-run `syncNoticeStore` to create the two new indexes.

- [#32](https://github.com/softistx/notify/pull/32) [`90f62a4`](https://github.com/softistx/notify/commit/90f62a486074978cd74f67566fa22868d9dcb943) Thanks [@SteveGT96](https://github.com/SteveGT96)! - Hold and group push deliveries. A recipient sets `quietHours` (`{ start, end, timeZone }`) through `preferences.update`, read back by `preferences.get`; a type declares `push: { groupWithinMs, ignoreQuietHours }`. A push due inside quiet hours or an open grouping window is held and released as one push (a grouped one, with `RenderContext.count` and no preview, when several notices are still unread); in-app and mail are never held. The dispatcher job gains `notBefore` and `only`, the Redis adapter releases through a delayed `hold-<id>` job, and `createInlineDispatcher({ clock })` gains `releaseDue()`. `NoticeStore` gains `setQuietHours`, `claimHeldPush` and `listPushedWith`; `Notice` gains `pushHold` and `pushedWith`. In `@softistx/notify-mongo`, re-run `syncNoticeStore` to create the two new indexes.

## 0.1.0

### Minor Changes

- [#18](https://github.com/softistx/notify/pull/18) [`e978fb4`](https://github.com/softistx/notify/commit/e978fb4e07dc4797efc86dfb4c779ae45e9c7fdd) Thanks [@SteveGT96](https://github.com/SteveGT96)! - First public release. `@softistx/push` sends Web Push on WebCrypto alone (VAPID, `aes128gcm`, typed outcomes, a key ring and the `push-keys` command). `@softistx/notify` stores a notice once and delivers it per user preference by channel (in-app, Web Push, e-mail), with a catalogue, ports, a conformance suite and fakes under `./testing`, and background delivery on `@softistx/redis` queues under `./redis`. `@softistx/notify-mongo` is its MongoDB store, with a `syncNoticeStore` deployment step.
