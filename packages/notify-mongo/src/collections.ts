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
export const notifyNotices = defineCollection({
	name: 'notifyNotices',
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
		// Absent on a notice written before push holding existed.
		pushHold: z.enum(['quiet', 'group']).nullable().optional(),
		pushedWith: z.string().nullable().optional(),
		// Absent on a notice written before the daily mail digest existed.
		mailHold: z.enum(['digest', 'group']).nullable().optional(),
		mailedWith: z.string().nullable().optional(),
	}),
	indexes: [
		{
			// The release of a held push claims the recipient's unclaimed held notices.
			key: { iss: 1, sub: 1, pushHold: 1, type: 1 },
			name: 'recipientHeld',
			partialFilterExpression: { pushHold: { $type: 'string' } },
		},
		{
			// The digest and a mail window find and claim the recipient's unclaimed held mails.
			key: { iss: 1, sub: 1, mailHold: 1, createdAt: 1 },
			name: 'recipientMailHeld',
			partialFilterExpression: { mailHold: { $type: 'string' } },
		},
		{
			// The notices a digest or a window mail carried.
			key: { iss: 1, sub: 1, mailedWith: 1 },
			name: 'recipientMailedBy',
			partialFilterExpression: { mailedWith: { $type: 'string' } },
		},
		{
			// The group a lead notice carried.
			key: { iss: 1, sub: 1, pushedWith: 1 },
			name: 'recipientCarriedBy',
			partialFilterExpression: { pushedWith: { $type: 'string' } },
		},
		{
			key: { iss: 1, sub: 1, createdAt: -1, seq: -1 },
			name: 'recipientNewestFirst',
			partialFilterExpression: { inApp: true },
		},
		{
			// The bell's hot path: the unread count, "mark all read" and the
			// unread list read only the unread rows, a small part of the centre.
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
export const notifyPreferences = defineCollection({
	name: 'notifyPreferences',
	schema: z.object({
		_id: z.string(),
		iss: z.string(),
		sub: z.string(),
		overrides: z
			.record(z.string(), z.record(z.string(), z.boolean()))
			.optional(),
		/** Absent until the recipient chose. */
		showPreviews: z.boolean().optional(),
		seenUpTo: at.nullable().optional(),
		quietHours: z
			.object({ start: z.string(), end: z.string(), timeZone: z.string() })
			.optional(),
		mailDigest: z.object({ hour: z.string(), timeZone: z.string() }).optional(),
	}),
	indexes: [],
});

/**
 * The push subscriptions. `_id` is the endpoint, so an endpoint is unique by
 * construction and a replace on it is one atomic write; `id` is the port's id,
 * also unique. `seq` orders subscriptions created at the same instant.
 */
export const notifyPushSubscriptions = defineCollection({
	name: 'notifyPushSubscriptions',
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
	notifyNotices,
	notifyPreferences,
	notifyPushSubscriptions,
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

export const partitionedNotifyNotices = partitionedAs(
	notifyNotices,
	'partitionedNotifyNotices',
);
export const partitionedNotifyPreferences = partitionedAs(
	notifyPreferences,
	'partitionedNotifyPreferences',
);
export const partitionedNotifyPushSubscriptions = partitionedAs(
	notifyPushSubscriptions,
	'partitionedNotifyPushSubscriptions',
);

export const partitionedNoticeCollections = [
	partitionedNotifyNotices,
	partitionedNotifyPreferences,
	partitionedNotifyPushSubscriptions,
] as const;
