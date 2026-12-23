---
'@softistx/notify-mongo': minor
---

Support the MongoDB Node driver 8: the `mongodb` peer is now `>=7.0.0 <9`, and
driver 7 keeps working. Driver 8 needs `@softistx/mongo` 0.36.0 or later. On
driver 8, a `bson` 7 value inside a notice's `data` is rejected
(`BSONVersionError`), so import `ObjectId` and the like from `mongodb`.
