export type NotifyErrorCode =
	| 'push-unavailable'
	| 'notice-not-found'
	| 'invalid-subscription'
	| 'unknown-type'
	| 'unknown-channel'
	| 'channel-locked'
	| 'delivery-retryable';

/** A refusal or a failure of the service itself, told by its `code`. */
export class NotifyError extends Error {
	override readonly name = 'NotifyError';
	readonly code: NotifyErrorCode;
	/** Set on `delivery-retryable` when the provider said when to retry. */
	readonly retryAfterMs: number | undefined;

	constructor(
		code: NotifyErrorCode,
		message?: string,
		options?: { cause?: unknown; retryAfterMs?: number },
	) {
		super(message ?? code, options);
		this.code = code;
		this.retryAfterMs = options?.retryAfterMs;
	}
}

/**
 * What a store adapter throws when it failed (not when something is absent: an
 * absence is `null`). Defined here once and exported for the adapters; an
 * adapter peers this package so there is one class at run time.
 */
export class StoreFailure extends Error {
	override readonly name = 'StoreFailure';

	constructor(message: string, options?: { cause?: unknown }) {
		super(message, options);
	}
}
