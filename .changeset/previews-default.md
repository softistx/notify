---
'@softistx/notify': minor
---

`defineNotices({ showPreviews: true, types })` shows previews to a recipient who never chose; the default stays `false`, a recipient's own choice wins, and a `sensitive` type stays generic.

`StoredPreferences.showPreviews` is now `boolean | null`, `null` meaning not chosen. A custom `NoticeStore` returns `null` until `setShowPreviews` is called, whatever else it stored.
