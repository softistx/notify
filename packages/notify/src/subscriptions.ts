import { NotifyError } from './errors';
import type { EndpointCheck, NoticeStore, PushOptions } from './ports';
import { pushInfo } from './push-state';
import type {
	PushSubscriptionJson,
	PushSubscriptionRecord,
	Recipient,
} from './types';

export const MAX_SUBSCRIPTIONS = 10;
export const MAX_ENDPOINT_LENGTH = 2048;
export const MAX_USER_AGENT_LENGTH = 512;

const BASE64URL = /^[A-Za-z0-9_-]+={0,2}$/;

/** The bytes of a base64url text, or `null` when it is not one. */
function decode(text: string): Uint8Array | null {
	if (!BASE64URL.test(text)) return null;
	try {
		return Buffer.from(text, 'base64url');
	} catch {
		return null;
	}
}

/** p256dh is an uncompressed P-256 point (65 bytes, 0x04 first); auth is 16 bytes. */
function keysAreValid(p256dh: string, auth: string): boolean {
	const point = decode(p256dh);
	const secret = decode(auth);
	return (
		point !== null &&
		point.length === 65 &&
		point[0] === 4 &&
		secret !== null &&
		secret.length === 16
	);
}

export function createSubscriptions(options: {
	store: NoticeStore;
	push: PushOptions | undefined;
	checkEndpoint?: ((endpoint: string) => EndpointCheck) | undefined;
	clock: () => Date;
	newId: () => string;
}) {
	const { store, push, checkEndpoint, clock, newId } = options;
	return {
		/**
		 * Records a device under the key current now. The last subscriber owns an
		 * endpoint: the store replaces any subscription on it, whoever had it, in
		 * one step. `checkEndpoint` may refuse an endpoint (an SSRF guard). A recipient
		 * keeps at most 10; the oldest are dropped.
		 */
		async subscribe(
			recipient: Recipient,
			json: PushSubscriptionJson,
		): Promise<{ id: string; endpoint: string }> {
			const { available, kid } = pushInfo(push);
			if (!available) {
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
			if (endpoint.length > MAX_ENDPOINT_LENGTH) {
				throw new NotifyError(
					'invalid-subscription',
					`The endpoint is over ${MAX_ENDPOINT_LENGTH} characters`,
				);
			}
			if (!keysAreValid(p256dh, auth)) {
				throw new NotifyError(
					'invalid-subscription',
					'keys.p256dh must be a 65-byte uncompressed P-256 point and keys.auth 16 bytes, both base64url',
				);
			}
			if (new URL(endpoint).protocol !== 'https:') {
				throw new NotifyError(
					'invalid-subscription',
					'The endpoint must be https',
				);
			}
			const check = checkEndpoint?.(endpoint);
			if (check && !check.ok) {
				throw new NotifyError(
					'invalid-subscription',
					`The endpoint is refused: ${check.reason ?? 'not allowed'}`,
				);
			}
			const record: PushSubscriptionRecord = {
				id: newId(),
				iss: recipient.iss,
				sub: recipient.sub,
				endpoint,
				keys: { p256dh, auth },
				kid,
				expirationTime: json.expirationTime ?? null,
				...(json.userAgent
					? { userAgent: json.userAgent.slice(0, MAX_USER_AGENT_LENGTH) }
					: {}),
				createdAt: clock(),
				lastSuccessAt: null,
			};
			await store.upsertSubscription(record);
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
