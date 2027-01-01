---
'@softistx/notify-sql': minor
---

New package: the PostgreSQL store for `@softistx/notify`, over `@softistx/sql`.
`createNoticeStore(db, { partition? })` implements the whole `NoticeStore` port,
and `createNoticeTables` from `./migrations` creates its tables through
`@softistx/sql/migrate`.
