---
'@softistx/notify': minor
---

Add an optional `allowChannel` port to `createNotify` for organisation-level switches. It is asked at delivery time for push and mail (never in-app) in `planDelivery`, `deliverPush` and `deliverMail`; `false` skips the channel with the reason `channel-gated`, and a throw fails closed with a new `channel-gate-failed` warning. `preferences.get` gains `disabledBy` (`{ [type]: { push?, mail? } }` with `'organisation'`) so a UI can grey a channel out, while the user's own choice stays stored. Without the port nothing changes. New types: `AllowChannel`, `ChannelGateInput`, `GatedChannel`, `DisabledBy`.
