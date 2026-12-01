import { NotifyError } from './errors';
import type { NoticeStore } from './ports';
import type {
	PushSubscriptionJson,
	PushSubscriptionRecord,
	Recipient,
} from './types';

export const MAX_SUBSCRIPTIONS = 10;

export function createSubscriptions(options: {
	store: NoticeStore;
	push: { available: boolean; kid: string | null };
	clock: () => Date;
	newId: () => string;
}) {
	const { store, push, clock, newId } = options;
	return {
		/**
		 * Records a device. The last subscriber owns an endpoint: a subscription
		 * on the same endpoint under another recipient is removed. A recipient
		 * keeps at most 10; the oldest are dropped.
		 */
		async subscribe(
			recipient: Recipient,
			json: PushSubscriptionJson,
		): Promise<{ id: string; endpoint: string }> {
			if (!push.available) {
				throw new NotifyError(
					'push-unavailable',
					'Web Push has no keys configured',
				);
			}
			const { endpoint, keys } = json;
			const p256dh = keys?.['p256dh'];
			const auth = keys?.['auth'];
			if (!endpoint || !URL.canParse(endpoint) || !p256dh || !auth) {
				throw new NotifyError(
					'invalid-subscription',
					'A subscription needs an endpoint, keys.p256dh and keys.auth',
				);
			}
			if (new URL(endpoint).protocol !== 'https:') {
				throw new NotifyError(
					'invalid-subscription',
					'The endpoint must be https',
				);
			}
			const existing = await store.findSubscriptionByEndpoint(endpoint);
			if (existing) await store.deleteSubscription(existing.id);
			const record: PushSubscriptionRecord = {
				id: newId(),
				iss: recipient.iss,
				sub: recipient.sub,
				endpoint,
				keys: { p256dh, auth },
				kid: push.kid,
				expirationTime: json.expirationTime ?? null,
				...(json.userAgent ? { userAgent: json.userAgent } : {}),
				createdAt: clock(),
				lastSuccessAt: null,
			};
			await store.insertSubscription(record);
			const all = await store.listSubscriptions(recipient);
			for (const old of all.slice(
				0,
				Math.max(0, all.length - MAX_SUBSCRIPTIONS),
			)) {
				await store.deleteSubscription(old.id);
			}
			return { id: record.id, endpoint: record.endpoint };
		},

		/** Returns whether a subscription of this recipient was removed. */
		unsubscribe(recipient: Recipient, endpoint: string): Promise<boolean> {
			return store.deleteSubscriptionByEndpoint(recipient, endpoint);
		},
	};
}

export type Subscriptions = ReturnType<typeof createSubscriptions>;
