import { getCollection, type TypedCollection } from '@softistx/mongo';
import type { Db } from 'mongodb';
import {
	notices,
	notificationPreferences,
	partitionedNotices,
	partitionedNotificationPreferences,
	partitionedPushSubscriptions,
	pushSubscriptions,
} from './collections';
import type { Partition } from './partition';

export type NoticeCollection = TypedCollection<typeof notices>['raw'];
export type PreferenceCollection = TypedCollection<
	typeof notificationPreferences
>['raw'];
export type SubscriptionCollection = TypedCollection<
	typeof pushSubscriptions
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
			partitioned ? (partitionedNotices as unknown as typeof notices) : notices,
		).raw,
		preferences: getCollection(
			db,
			partitioned
				? (partitionedNotificationPreferences as unknown as typeof notificationPreferences)
				: notificationPreferences,
		).raw,
		subscriptions: getCollection(
			db,
			partitioned
				? (partitionedPushSubscriptions as unknown as typeof pushSubscriptions)
				: pushSubscriptions,
		).raw,
	};
}
