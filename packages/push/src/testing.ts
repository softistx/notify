import { toBase64Url } from '../base64url';
import { decryptPayload, encryptPayload } from '../encrypt';
import type {
	PushSubscriptionData,
	SendOptions,
	SendOutcome,
	WebPushSender,
} from '../types';

export { decryptPayload, encryptPayload };

/** A browser stand-in: a subscription and the keys to read what was sent to it. */
export interface TestSubscription {
	subscription: PushSubscriptionData;
	keys: { privateKey: string; publicKey: string; auth: string };
	/** Decrypt an `aes128gcm` body sent to this subscription. */
	decrypt(body: Uint8Array): Promise<Uint8Array>;
}

export async function createTestSubscription(
	endpoint = 'https://push.example.com/send/abc123',
): Promise<TestSubscription> {
	const pair = await crypto.subtle.generateKey(
		{ name: 'ECDH', namedCurve: 'P-256' },
		true,
		['deriveBits'],
	);
	const jwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
	const publicKey = toBase64Url(
		new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey)),
	);
	const auth = toBase64Url(crypto.getRandomValues(new Uint8Array(16)));
	const keys = { privateKey: jwk.d as string, publicKey, auth };
	return {
		subscription: { endpoint, keys: { p256dh: publicKey, auth } },
		keys,
		decrypt: (body) => decryptPayload(body, keys),
	};
}

export interface RecordedSend {
	subscription: PushSubscriptionData;
	/** The payload as a string when it was one, bytes otherwise. */
	payload: string | Uint8Array;
	options: SendOptions;
}

export interface FakeWebPushSender extends WebPushSender {
	readonly sent: RecordedSend[];
	/** Outcomes for the next sends, one each, in order. Afterwards `{ kind: 'sent' }`. */
	queue(...outcomes: SendOutcome[]): void;
	reset(): void;
}

/** A `WebPushSender` that records every send and answers with queued outcomes. */
export function createFakeWebPushSender(): FakeWebPushSender {
	const sent: RecordedSend[] = [];
	let outcomes: SendOutcome[] = [];
	return {
		sent,
		queue: (...next) => {
			outcomes.push(...next);
		},
		reset: () => {
			sent.length = 0;
			outcomes = [];
		},
		async send(subscription, payload, options = {}) {
			sent.push({ subscription, payload, options });
			return outcomes.shift() ?? { kind: 'sent', status: 201 };
		},
	};
}

/** Convenience: encrypt for a test subscription, as the sender would. */
export function encryptFor(
	subscription: TestSubscription,
	payload: string | Uint8Array,
) {
	const bytes =
		typeof payload === 'string' ? new TextEncoder().encode(payload) : payload;
	return encryptPayload(bytes, subscription.subscription.keys);
}
