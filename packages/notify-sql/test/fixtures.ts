/** What the package's own specs record; the conformance suite has its own. */

import type {
	Notice,
	PushSubscriptionRecord,
	Recipient,
} from '@softistx/notify';

export const ADA: Recipient = { iss: 'https://id.example', sub: 'ada' };
export const BOB: Recipient = { iss: 'https://id.example', sub: 'bob' };

export function at(minutes: number): Date {
	return new Date(Date.UTC(2030, 0, 1, 0, minutes));
}

export function notice(
	recipient: Recipient,
	extra: Partial<Notice> = {},
): Notice {
	return {
		id: 'n-1',
		...recipient,
		type: 'comment',
		ref: null,
		data: {},
		inApp: true,
		readAt: null,
		createdAt: at(0),
		...extra,
	};
}

export function subscription(
	recipient: Recipient,
	extra: Partial<PushSubscriptionRecord> = {},
): PushSubscriptionRecord {
	return {
		id: 's-1',
		...recipient,
		endpoint: 'https://push.example/1',
		keys: { p256dh: 'p256dh-value', auth: 'auth-value' },
		kid: null,
		expirationTime: null,
		createdAt: at(0),
		lastSuccessAt: null,
		...extra,
	};
}
