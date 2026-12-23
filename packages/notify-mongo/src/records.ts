import type {
	Notice,
	PushSubscriptionRecord,
	StoredPreferences,
} from '@softistx/notify';
import type { Collection, ObjectId } from 'mongodb';
import type {
	NoticeCollection,
	PreferenceCollection,
	SubscriptionCollection,
} from './handles';
import { keyOf, type Partition, plainOf, where } from './partition';

type DocumentOf<C> = C extends Collection<infer D> ? D : never;
type NoticeDocument = DocumentOf<NoticeCollection>;
type PreferenceDocument = DocumentOf<PreferenceCollection>;
type SubscriptionDocument = DocumentOf<SubscriptionCollection>;

export function noticeDocument(
	partition: Partition,
	notice: Notice,
	seq: ObjectId,
): NoticeDocument {
	return {
		_id: keyOf(partition, notice.id),
		iss: notice.iss,
		sub: notice.sub,
		type: notice.type,
		ref: notice.ref,
		data: { ...notice.data },
		inApp: notice.inApp,
		readAt: notice.readAt,
		createdAt: notice.createdAt,
		seq,
		...(notice.pushHold === undefined ? {} : { pushHold: notice.pushHold }),
		...(notice.pushedWith === undefined
			? {}
			: { pushedWith: notice.pushedWith }),
		...(notice.mailHold === undefined ? {} : { mailHold: notice.mailHold }),
		...(notice.mailedWith === undefined
			? {}
			: { mailedWith: notice.mailedWith }),
		...where(partition),
	};
}

export function toNotice(
	partition: Partition,
	document: NoticeDocument,
): Notice {
	return {
		id: plainOf(partition, document._id),
		iss: document.iss,
		sub: document.sub,
		type: document.type,
		ref: document.ref,
		data: document.data,
		inApp: document.inApp,
		readAt: document.readAt,
		createdAt: document.createdAt,
		...(document.pushHold == null ? {} : { pushHold: document.pushHold }),
		...(document.pushedWith == null ? {} : { pushedWith: document.pushedWith }),
		...(document.mailHold == null ? {} : { mailHold: document.mailHold }),
		...(document.mailedWith == null ? {} : { mailedWith: document.mailedWith }),
	};
}

export function subscriptionDocument(
	partition: Partition,
	record: PushSubscriptionRecord,
	seq: ObjectId,
): SubscriptionDocument {
	return {
		_id: keyOf(partition, record.endpoint),
		id: record.id,
		iss: record.iss,
		sub: record.sub,
		endpoint: record.endpoint,
		keys: { p256dh: record.keys.p256dh, auth: record.keys.auth },
		kid: record.kid,
		expirationTime: record.expirationTime,
		...(record.userAgent === undefined ? {} : { userAgent: record.userAgent }),
		createdAt: record.createdAt,
		lastSuccessAt: record.lastSuccessAt,
		seq,
		...where(partition),
	};
}

export function toSubscription(
	document: SubscriptionDocument,
): PushSubscriptionRecord {
	return {
		id: document.id,
		iss: document.iss,
		sub: document.sub,
		endpoint: document.endpoint,
		keys: { p256dh: document.keys.p256dh, auth: document.keys.auth },
		kid: document.kid,
		expirationTime: document.expirationTime,
		...(document.userAgent === undefined
			? {}
			: { userAgent: document.userAgent }),
		createdAt: document.createdAt,
		lastSuccessAt: document.lastSuccessAt,
	};
}

/**
 * A type name as a field name: `.` would split the path an override is
 * written under, `%` is the escape, and the `t:` prefix keeps the key from
 * starting with `$` or being empty.
 */
export function overrideKey(type: string): string {
	return `t:${type.replaceAll('%', '%25').replaceAll('.', '%2E').replaceAll('\0', '%00')}`;
}

function typeOfKey(key: string): string {
	return key
		.slice(2)
		.replaceAll('%2E', '.')
		.replaceAll('%00', '\0')
		.replaceAll('%25', '%');
}

export function toPreferences(document: PreferenceDocument): StoredPreferences {
	const overrides: Record<string, Record<string, boolean>> = {};
	for (const [key, channels] of Object.entries(document.overrides ?? {})) {
		// A type whose last override was cleared is no override at all.
		if (Object.keys(channels).length > 0) overrides[typeOfKey(key)] = channels;
	}
	return {
		overrides: overrides as StoredPreferences['overrides'],
		showPreviews: document.showPreviews ?? null,
		seenUpTo: document.seenUpTo ?? null,
		...(document.quietHours
			? {
					quietHours: {
						start: document.quietHours.start,
						end: document.quietHours.end,
						timeZone: document.quietHours.timeZone,
					},
				}
			: {}),
		...(document.mailDigest
			? {
					mailDigest: {
						hour: document.mailDigest.hour,
						timeZone: document.mailDigest.timeZone,
					},
				}
			: {}),
	};
}
