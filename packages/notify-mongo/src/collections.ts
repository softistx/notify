import {
	type AnyCollectionDefinition,
	defineCollection,
	objectId,
} from '@softistx/mongo';
import type { IndexDescription } from 'mongodb';
import { z } from 'zod';

const at = z.date();

/**
 * The notices. `_id` is the notice id. `seq` is an `ObjectId` made at insert:
 * it is the monotonic key that breaks a tie between two notices created at the
 * same instant (later-inserted first), since notice ids are random.
 */
export const notices = defineCollection({
	name: 'notices',
	schema: z.object({
		_id: z.string(),
		iss: z.string(),
		sub: z.string(),
		type: z.string(),
		ref: z.string().nullable(),
		data: z.record(z.string(), z.unknown()),
		inApp: z.boolean(),
		readAt: at.nullable(),
		createdAt: at,
		seq: objectId(),
	}),
	indexes: [
		{
			key: { iss: 1, sub: 1, createdAt: -1, seq: -1 },
			name: 'recipientNewestFirst',
			partialFilterExpression: { inApp: true },
		},
		{
			key: { iss: 1, sub: 1, createdAt: -1, seq: -1 },
			name: 'recipientUnread',
			partialFilterExpression: { inApp: true, readAt: null },
		},
	],
});

/**
 * One document per recipient, holding what the user chose and nothing else:
 * the overrides (types and channels keyed through `overrideKey`), the preview
 * switch and `seenUpTo`. `_id` is the recipient's key, so a recipient is one
 * document by construction.
 */
export const notificationPreferences = defineCollection({
	name: 'notificationPreferences',
	schema: z.object({
		_id: z.string(),
		iss: z.string(),
		sub: z.string(),
		overrides: z
			.record(z.string(), z.record(z.string(), z.boolean()))
			.optional(),
		showPreviews: z.boolean(),
		seenUpTo: at.nullable().optional(),
	}),
	indexes: [],
});

/**
 * The push subscriptions. `_id` is the endpoint, so an endpoint is unique by
 * construction and a replace on it is one atomic write; `id` is the port's id,
 * also unique. `seq` orders subscriptions created at the same instant.
 */
export const pushSubscriptions = defineCollection({
	name: 'pushSubscriptions',
	schema: z.object({
		_id: z.string(),
		id: z.string(),
		iss: z.string(),
		sub: z.string(),
		endpoint: z.string(),
		keys: z.object({ p256dh: z.string(), auth: z.string() }),
		kid: z.string().nullable(),
		expirationTime: z.number().nullable(),
		userAgent: z.string().optional(),
		createdAt: at,
		lastSuccessAt: at.nullable(),
		seq: objectId(),
	}),
	indexes: [
		{ key: { id: 1 }, name: 'idUnique', unique: true },
		{ key: { iss: 1, sub: 1, createdAt: 1, seq: 1 }, name: 'recipientOldest' },
	],
});

export const noticeCollections = [
	notices,
	notificationPreferences,
	pushSubscriptions,
] as const;

function partitionIndex(index: IndexDescription): IndexDescription {
	return { ...index, key: { partition: 1, ...index.key } };
}

/** The definition under another name, with `partition` in its schema and at the head of its indexes. Not a second `defineCollection`, which would register the name in `@softistx/mongo`'s registry. */
function partitionedAs<D extends AnyCollectionDefinition>(
	definition: D,
	name: string,
): D {
	return {
		...definition,
		name,
		schema: (definition.schema as z.ZodObject).extend({
			partition: z.string(),
		}),
		indexes: (definition.indexes ?? []).map(partitionIndex),
	} as unknown as D;
}

export const partitionedNotices = partitionedAs(notices, 'partitionedNotices');
export const partitionedNotificationPreferences = partitionedAs(
	notificationPreferences,
	'partitionedNotificationPreferences',
);
export const partitionedPushSubscriptions = partitionedAs(
	pushSubscriptions,
	'partitionedPushSubscriptions',
);

export const partitionedNoticeCollections = [
	partitionedNotices,
	partitionedNotificationPreferences,
	partitionedPushSubscriptions,
] as const;
