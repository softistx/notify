import type { NoticeStore } from '@softistx/notify';
import type { Db, SchemaShape } from '@softistx/sql';
import { holdMethods } from './holds';
import { noticeMethods } from './notices';
import { type PartitionOption, partitionOf } from './partition';
import { preferenceMethods } from './preferences';
import { subscriptionMethods } from './subscriptions';

/** `{ partition }` keeps several pools in one database; see `PartitionOption`. */
export type NoticeStoreOptions = PartitionOption;

/**
 * The `NoticeStore` the core takes, over one PostgreSQL database. It connects
 * to nothing and sends nothing at construction, and it never creates a table:
 * the tables are a migration of the application's
 * (`@softistx/notify-sql/migrations`).
 *
 * ```ts
 * const db = createDb(process.env.DATABASE_URL);
 * const store = createNoticeStore(db);
 * const notify = createNotify({ store, ... });
 * ```
 *
 * An absence is `null`; every database failure is a `StoreFailure` (the core's
 * own class, so `instanceof` holds), with the server's message as `cause`.
 */
export function createNoticeStore<S extends SchemaShape>(
	db: Db<S>,
	options: NoticeStoreOptions = {},
): NoticeStore {
	const partition = partitionOf(options, 'createNoticeStore');
	return {
		...noticeMethods(db, partition),
		...holdMethods(db, partition),
		...preferenceMethods(db, partition),
		...subscriptionMethods(db, partition),
	};
}
