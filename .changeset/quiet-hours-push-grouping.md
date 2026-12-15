---
'@softistx/notify': minor
'@softistx/notify-mongo': minor
---

Hold and group push deliveries. A recipient sets `quietHours` (`{ start, end, timeZone }`) through `preferences.update`, read back by `preferences.get`; a type declares `push: { groupWithinMs, ignoreQuietHours }`. A push due inside quiet hours or an open grouping window is held and released as one push (a grouped one, with `RenderContext.count` and no preview, when several notices are still unread); in-app and mail are never held. The dispatcher job gains `notBefore` and `only`, the Redis adapter releases through a delayed `hold-<id>` job, and `createInlineDispatcher({ clock })` gains `releaseDue()`. `NoticeStore` gains `setQuietHours`, `claimHeldPush` and `listPushedWith`; `Notice` gains `pushHold` and `pushedWith`. In `@softistx/notify-mongo`, re-run `syncNoticeStore` to create the two new indexes.
