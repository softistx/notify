/** A browser `PushSubscription`, as `subscription.toJSON()` gives it. */
export interface PushSubscriptionData {
	endpoint: string;
	keys: {
		/** The browser's ECDH public key, base64url, 65 bytes uncompressed. */
		p256dh: string;
		/** The 16-byte authentication secret, base64url. */
		auth: string;
	};
}

export interface VapidConfig {
	/** Base64url uncompressed P-256 public key (65 bytes). */
	publicKey: string;
	/** Base64url raw P-256 private scalar (32 bytes). */
	privateKey: string;
	/** `mailto:` or `https:` contact of the sender. */
	subject: string;
}

export type PushUrgency = 'very-low' | 'low' | 'normal' | 'high';

export interface SendOptions {
	/** Seconds the push service keeps the message. Default 86400 (one day); 0 means now or never. */
	ttl?: number;
	urgency?: PushUrgency;
	/** Replaces a pending message with the same topic: up to 32 base64url characters. */
	topic?: string;
	/**
	 * With a key ring: the key id the subscription was made under. Omitted, the
	 * current key signs; an id the ring does not hold is refused as `unknown-key`.
	 * With a single `vapid` pair the id is ignored.
	 */
	kid?: string | undefined;
}

/** Why a send was refused for good. */
export type RefusalReason =
	| 'invalid-endpoint'
	| 'invalid-subscription'
	| 'invalid-options'
	| 'payload-too-large'
	| 'unknown-key'
	| 'rejected';

/**
 * What a send came to. Switch on `kind`:
 * - `sent`: the push service accepted it.
 * - `gone`: 404 or 410, the subscription is dead, delete it.
 * - `retryable`: 429, 5xx or a network failure, try again (after `retryAfterMs` when given).
 * - `refused`: final, do not retry the same message.
 */
export type SendOutcome =
	| { kind: 'sent'; status: number; location?: string }
	| { kind: 'gone'; status: number }
	| {
			kind: 'retryable';
			status?: number;
			retryAfterMs?: number;
			error?: string;
	  }
	| {
			kind: 'refused';
			reason: RefusalReason;
			status?: number;
			detail?: string;
	  };

export interface WebPushSender {
	send(
		subscription: PushSubscriptionData,
		payload: string | Uint8Array,
		options?: SendOptions,
	): Promise<SendOutcome>;
}
