import {
	type SyncOptions,
	type SyncReport,
	syncCollections,
} from '@softistx/mongo';
import type { NoticeStore } from '@softistx/notify';
import type { Db } from 'mongodb';
import { noticeCollections, partitionedNoticeCollections } from './collections';
import { handlesOf } from './handles';
import { noticeMethods } from './notices';
import { type PartitionOption, partitionOf } from './partition';
import { preferenceMethods } from './preferences';
import { subscriptionMethods } from './subscriptions';

/** `{ partition }` keeps several pools in one database; see `PartitionOption`. */
export type NoticeStoreOptions = PartitionOption;

/**
 * The `NoticeStore` the core takes, over one MongoDB database. It connects to
 * nothing and sends nothing at construction. Create the collections and
 * indexes once, at deploy time, with `syncNoticeStore(db, options)`.
 *
 * ```ts
 * await syncNoticeStore(db); // a deployment step
 * const store = createNoticeStore(db);
 * const notify = createNotify({ store, ... });
 * ```
 *
 * An absence is `null`; every driver failure is a `StoreFailure` (the core's
 * own class, so `instanceof` holds), with the driver's error as `cause`.
 */
export function createNoticeStore(
	db: Db,
	options: NoticeStoreOptions = {},
): NoticeStore {
	const partition = partitionOf(options, 'createNoticeStore');
	const handles = handlesOf(db, partition);
	return {
		...noticeMethods(handles.notices, partition),
		...preferenceMethods(handles.preferences, partition),
		...subscriptionMethods(handles.subscriptions, partition),
	};
}

/**
 * Creates the three collections, their validators and their indexes, and says
 * what it changed. Run it twice and the second run sends nothing. With
 * `partition` it creates the partitioned layout, leaving the default one
 * alone. A deployment step, never a request-time one: it needs `dbAdmin`.
 */
export function syncNoticeStore(
	db: Db,
	options: NoticeStoreOptions & SyncOptions = {},
): Promise<SyncReport[]> {
	const { partition, ...sync } = options;
	const partitioned = partitionOf(
		partition === undefined ? {} : { partition },
		'syncNoticeStore',
	);
	return syncCollections(
		db,
		partitioned === null ? noticeCollections : partitionedNoticeCollections,
		sync,
	);
}
