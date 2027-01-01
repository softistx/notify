/**
 * `@softistx/notify-sql`: the PostgreSQL store for `@softistx/notify`.
 *
 * Implements the core's `NoticeStore` port over one database, on
 * `@softistx/sql`. It defines **no error class**: a failure is the core's own
 * `StoreFailure`, from the peer the application installed.
 *
 * The tables are a migration, in `@softistx/notify-sql/migrations`.
 */

export type { PartitionOption } from './partition';
export { createNoticeStore, type NoticeStoreOptions } from './store';
