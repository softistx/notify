import { createHash } from 'node:crypto';
import type { PushSubscriptionRecord } from '@softistx/notify';

export const SUBSCRIPTION_COLUMNS = `id, iss, sub, endpoint, p256dh, auth, kid,
	expiration_time as "expirationTime", user_agent as "userAgent",
	created_at as "createdAt", last_success_at as "lastSuccessAt"`;

export interface SubscriptionRow {
	readonly id: string;
	readonly iss: string;
	readonly sub: string;
	readonly endpoint: string;
	readonly p256dh: string;
	readonly auth: string;
	readonly kid: string | null;
	readonly expirationTime: number | null;
	readonly userAgent: string | null;
	readonly createdAt: Date;
	readonly lastSuccessAt: Date | null;
}

/**
 * What an endpoint is indexed by: a fixed length, whatever the URL's (a B-tree
 * entry is bounded), and no capability URL in a constraint's error.
 */
export function endpointKey(endpoint: string): string {
	return createHash('sha256').update(endpoint).digest('hex');
}

export function toSubscription(row: SubscriptionRow): PushSubscriptionRecord {
	const { p256dh, auth, userAgent, ...subscription } = row;
	return {
		...subscription,
		keys: { p256dh, auth },
		...(userAgent === null ? {} : { userAgent }),
	};
}
