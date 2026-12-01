---
"@softistx/push": minor
"@softistx/notify": minor
"@softistx/notify-mongo": minor
---

First public release. `@softistx/push` sends Web Push on WebCrypto alone (VAPID, `aes128gcm`, typed outcomes, a key ring and the `push-keys` command). `@softistx/notify` stores a notice once and delivers it per user preference by channel (in-app, Web Push, e-mail), with a catalogue, ports, a conformance suite and fakes under `./testing`, and background delivery on `@softistx/redis` queues under `./redis`. `@softistx/notify-mongo` is its MongoDB store, with a `syncNoticeStore` deployment step.
