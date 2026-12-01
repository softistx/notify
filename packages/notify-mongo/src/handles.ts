import { getCollection, type TypedCollection } from '@softistx/mongo';
import type { Db } from 'mongodb';
import {
	notifyNotices,
	notifyPreferences,
	notifyPushSubscriptions,
	partitionedNotifyNotices,
	partitionedNotifyPreferences,
	partitionedNotifyPushSubscriptions,
} from './collections';
import type { Partition } from './partition';

export type NoticeCollection = TypedCollection<typeof notifyNotices>['raw'];
export type PreferenceCollection = TypedCollection<
	typeof notifyPreferences
>['raw'];
export type SubscriptionCollection = TypedCollection<
	typeof notifyPushSubscriptions
>['raw'];

export interface Handles {
	readonly notices: NoticeCollection;
	readonly preferences: PreferenceCollection;
	readonly subscriptions: SubscriptionCollection;
}

/** The driver's own collections, in the default or the partitioned layout. Every conditional write is one driver call, which `@softistx/mongo`'s typed methods do not express. */
export function handlesOf(db: Db, partition: Partition): Handles {
	const partitioned = partition !== null;
	return {
		notices: getCollection(
			db,
			partitioned
				? (partitionedNotifyNotices as unknown as typeof notifyNotices)
				: notifyNotices,
		).raw,
		preferences: getCollection(
			db,
			partitioned
				? (partitionedNotifyPreferences as unknown as typeof notifyPreferences)
				: notifyPreferences,
		).raw,
		subscriptions: getCollection(
			db,
			partitioned
				? (partitionedNotifyPushSubscriptions as unknown as typeof notifyPushSubscriptions)
				: notifyPushSubscriptions,
		).raw,
	};
}
