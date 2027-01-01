# @softistx/notify-sql

## 0.1.0

### Minor Changes

- [#57](https://github.com/softistx/notify/pull/57) [`33c791f`](https://github.com/softistx/notify/commit/33c791f004c785121389e1b911c83647e63f212c) Thanks [@SteveGT96](https://github.com/SteveGT96)! - New package: the PostgreSQL store for `@softistx/notify`, over `@softistx/sql`.
  `createNoticeStore(db, { partition? })` implements the whole `NoticeStore` port,
  and `createNoticeTables` from `./migrations` creates its tables through
  `@softistx/sql/migrate`.
