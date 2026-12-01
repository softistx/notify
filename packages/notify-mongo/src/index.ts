/**
 * `@softistx/notify-mongo`: the MongoDB store for `@softistx/notify`.
 *
 * Implements the core's `NoticeStore` port over one database, on
 * `@softistx/mongo`. It defines **no error class**: a failure is the core's
 * own `StoreFailure`, from the peer the application installed.
 */

export {
	noticeCollections,
	notifyNotices,
	notifyPreferences,
	notifyPushSubscriptions,
	partitionedNoticeCollections,
	partitionedNotifyNotices,
	partitionedNotifyPreferences,
	partitionedNotifyPushSubscriptions,
} from './collections';
export type { PartitionOption } from './partition';
export {
	createNoticeStore,
	type NoticeStoreOptions,
	syncNoticeStore,
} from './store';
