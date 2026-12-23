---
'@softistx/notify-mongo': minor
---

A preferences document no longer stores `showPreviews: false` when another preference is set: the field stays absent until the recipient chooses. The validator now allows that, so run `syncNoticeStore` before this version starts writing; without it, a recipient's first preference is refused. No data migration: a `false` stored by an earlier version still counts as a choice.
