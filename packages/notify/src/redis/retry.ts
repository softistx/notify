import { JobError } from '@softistx/redis';
import { NotifyError } from '../errors';

/** The longest wait a provider's Retry-After may ask for: the backoff's cap. */
export const MAX_RETRY_MS = 30 * 60_000;
/** The shortest: a zero would retry in a hot loop. */
export const MIN_RETRY_MS = 1000;

/**
 * What a worker throws for a failed run. A `delivery-retryable` that carries
 * the provider's `retryAfterMs` becomes a `JobError` with that wait (kept
 * between 1 s and 30 min); anything else is rethrown as is, so the queue's
 * own backoff applies.
 */
export function asRetry(error: unknown): unknown {
	if (
		error instanceof NotifyError &&
		error.code === 'delivery-retryable' &&
		error.retryAfterMs !== undefined
	) {
		const wait = Math.min(
			Math.max(Math.ceil(error.retryAfterMs), MIN_RETRY_MS),
			MAX_RETRY_MS,
		);
		return new JobError(error.message, { retryIn: wait });
	}
	return error;
}
