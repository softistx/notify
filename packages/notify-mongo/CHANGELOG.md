# @softistx/notify-mongo

## 0.4.3

### Patch Changes

- [#54](https://github.com/softistx/notify/pull/54) [`f5f59e4`](https://github.com/softistx/notify/commit/f5f59e458e29b6f82745e65e485700da7477fde3) Thanks [@SteveGT96](https://github.com/SteveGT96)! - Declaration files are now written by Bun, and declaration maps (`.d.ts.map`) no longer ship; the API does not change. Their relative imports carry a `.js` extension, so the types also resolve under `moduleResolution: "nodenext"`.
- Updated dependencies [[`f5f59e4`](https://github.com/softistx/notify/commit/f5f59e458e29b6f82745e65e485700da7477fde3)]:
  - @softistx/notify@0.5.1

## 0.4.2

### Patch Changes

- Updated dependencies [[`d31ecfa`](https://github.com/softistx/notify/commit/d31ecfaf79f5bade2e38e29eed68af85ce34ae64)]:
  - @softistx/notify@0.5.0

## 0.4.1

### Patch Changes

- Updated dependencies [[`5933da2`](https://github.com/softistx/notify/commit/5933da2cc12107687dd9173342ed4117dcc3117f)]:
  - @softistx/notify@0.4.0

## 0.4.0

### Minor Changes

- [#42](https://github.com/softistx/notify/pull/42) [`bbbf34e`](https://github.com/softistx/notify/commit/bbbf34e8d84e7563730b95c084555b379a718f23) Thanks [@SteveGT96](https://github.com/SteveGT96)! - The store holds and claims a mail window's notices (`mailHold: 'group'`, `findHeldMail`, `claimHeldMail`), for `@softistx/notify`'s `mail.groupWithinMs`. The notice validator changed: run `syncNoticeStore` at the deploy. No data migration.

- [#42](https://github.com/softistx/notify/pull/42) [`bbbf34e`](https://github.com/softistx/notify/commit/bbbf34e8d84e7563730b95c084555b379a718f23) Thanks [@SteveGT96](https://github.com/SteveGT96)! - A preferences document no longer stores `showPreviews: false` when another preference is set: the field stays absent until the recipient chooses. The validator now allows that, so run `syncNoticeStore` before this version starts writing; without it, a recipient's first preference is refused. No data migration: a `false` stored by an earlier version still counts as a choice.

### Patch Changes

- Updated dependencies [[`bbbf34e`](https://github.com/softistx/notify/commit/bbbf34e8d84e7563730b95c084555b379a718f23), [`bbbf34e`](https://github.com/softistx/notify/commit/bbbf34e8d84e7563730b95c084555b379a718f23)]:
  - @softistx/notify@0.3.0

## 0.3.0

### Minor Changes

- [#38](https://github.com/softistx/notify/pull/38) [`a7ceaaf`](https://github.com/softistx/notify/commit/a7ceaaf655e229441b155466176ce6301b4424a1) Thanks [@SteveGT96](https://github.com/SteveGT96)! - Support the MongoDB Node driver 8: the `mongodb` peer is now `>=7.0.0 <9`, and
  driver 7 keeps working. Driver 8 needs `@softistx/mongo` 0.36.0 or later. On
  driver 8, a `bson` 7 value inside a notice's `data` is rejected
  (`BSONVersionError`), so import `ObjectId` and the like from `mongodb`.

## 0.2.0

### Minor Changes

- [#34](https://github.com/softistx/notify/pull/34) [`ce96952`](https://github.com/softistx/notify/commit/ce96952fd007ad212ae57229b2545769749139d7) Thanks [@SteveGT96](https://github.com/SteveGT96)! - Daily mail digest. A recipient sets `mailDigest` (`{ hour: 'HH:MM', timeZone }`, or `null` for mail at once) through `preferences.update`, read back by `preferences.get`; a type declares `mail: { immediate: true }` to stay mailed at once. A notice whose mail would go out is held (`mailHold: 'digest'`) and a delayed job at the next digest time (DST-safe) claims every held, not yet mailed notice, read or not, re-checks `allowChannel` per notice, and sends one mail with the idempotency key `digest-<hash>` through your `render` (`RenderContext` gains `kind` and `notices`). A notice is never mailed twice; in-app and push are unaffected. `DeliverJob` gains `only: 'digest'` and `digest`, the Redis adapter schedules `digest-<hash>` jobs and reports `queue: 'digest'` outcomes, and the inline dispatcher dedupes them. `NoticeStore` gains `setMailDigest`, `claimMailDigest` and `listMailedWith`; `Notice` gains `mailHold` and `mailedWith`. In `@softistx/notify-mongo`, re-run `syncNoticeStore` to create the two new indexes.

- [#32](https://github.com/softistx/notify/pull/32) [`90f62a4`](https://github.com/softistx/notify/commit/90f62a486074978cd74f67566fa22868d9dcb943) Thanks [@SteveGT96](https://github.com/SteveGT96)! - Hold and group push deliveries. A recipient sets `quietHours` (`{ start, end, timeZone }`) through `preferences.update`, read back by `preferences.get`; a type declares `push: { groupWithinMs, ignoreQuietHours }`. A push due inside quiet hours or an open grouping window is held and released as one push (a grouped one, with `RenderContext.count` and no preview, when several notices are still unread); in-app and mail are never held. The dispatcher job gains `notBefore` and `only`, the Redis adapter releases through a delayed `hold-<id>` job, and `createInlineDispatcher({ clock })` gains `releaseDue()`. `NoticeStore` gains `setQuietHours`, `claimHeldPush` and `listPushedWith`; `Notice` gains `pushHold` and `pushedWith`. In `@softistx/notify-mongo`, re-run `syncNoticeStore` to create the two new indexes.

### Patch Changes

- Updated dependencies [[`53120c8`](https://github.com/softistx/notify/commit/53120c8d7d6736fd0910a6b064e36c6e60416861), [`ce96952`](https://github.com/softistx/notify/commit/ce96952fd007ad212ae57229b2545769749139d7), [`90f62a4`](https://github.com/softistx/notify/commit/90f62a486074978cd74f67566fa22868d9dcb943)]:
  - @softistx/notify@0.2.0

## 0.1.0

### Minor Changes

- [#18](https://github.com/softistx/notify/pull/18) [`e978fb4`](https://github.com/softistx/notify/commit/e978fb4e07dc4797efc86dfb4c779ae45e9c7fdd) Thanks [@SteveGT96](https://github.com/SteveGT96)! - First public release. `@softistx/push` sends Web Push on WebCrypto alone (VAPID, `aes128gcm`, typed outcomes, a key ring and the `push-keys` command). `@softistx/notify` stores a notice once and delivers it per user preference by channel (in-app, Web Push, e-mail), with a catalogue, ports, a conformance suite and fakes under `./testing`, and background delivery on `@softistx/redis` queues under `./redis`. `@softistx/notify-mongo` is its MongoDB store, with a `syncNoticeStore` deployment step.

### Patch Changes

- Updated dependencies [[`e978fb4`](https://github.com/softistx/notify/commit/e978fb4e07dc4797efc86dfb4c779ae45e9c7fdd)]:
  - @softistx/notify@0.1.0
