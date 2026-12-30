# @softistx/push

## 0.1.1

### Patch Changes

- [#54](https://github.com/softistx/notify/pull/54) [`f5f59e4`](https://github.com/softistx/notify/commit/f5f59e458e29b6f82745e65e485700da7477fde3) Thanks [@SteveGT96](https://github.com/SteveGT96)! - Declaration files are now written by Bun, and declaration maps (`.d.ts.map`) no longer ship; the API does not change. Their relative imports carry a `.js` extension, so the types also resolve under `moduleResolution: "nodenext"`.

## 0.1.0

### Minor Changes

- [#18](https://github.com/softistx/notify/pull/18) [`e978fb4`](https://github.com/softistx/notify/commit/e978fb4e07dc4797efc86dfb4c779ae45e9c7fdd) Thanks [@SteveGT96](https://github.com/SteveGT96)! - First public release. `@softistx/push` sends Web Push on WebCrypto alone (VAPID, `aes128gcm`, typed outcomes, a key ring and the `push-keys` command). `@softistx/notify` stores a notice once and delivers it per user preference by channel (in-app, Web Push, e-mail), with a catalogue, ports, a conformance suite and fakes under `./testing`, and background delivery on `@softistx/redis` queues under `./redis`. `@softistx/notify-mongo` is its MongoDB store, with a `syncNoticeStore` deployment step.
