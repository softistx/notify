import { describe, expect, test } from 'bun:test';
import { JobError } from '@softistx/redis';
import { NotifyError } from '../errors';
import { asRetry, MAX_RETRY_MS, MIN_RETRY_MS } from './retry';

const retryable = (retryAfterMs?: number) =>
	new NotifyError('delivery-retryable', 'again', {
		...(retryAfterMs !== undefined && { retryAfterMs }),
	});

describe('asRetry', () => {
	test('a retryAfterMs becomes the job retry delay', () => {
		const out = asRetry(retryable(5000)) as JobError;
		expect(out).toBeInstanceOf(JobError);
		expect(out.retryIn).toBe(5000);
	});

	test('under one second is raised to one second', () => {
		expect((asRetry(retryable(0)) as JobError).retryIn).toBe(MIN_RETRY_MS);
		expect((asRetry(retryable(200)) as JobError).retryIn).toBe(MIN_RETRY_MS);
	});

	test('over thirty minutes is cut to thirty minutes', () => {
		const out = asRetry(retryable(3 * 3_600_000)) as JobError;
		expect(out.retryIn).toBe(MAX_RETRY_MS);
	});

	test('a fraction rounds up', () => {
		expect((asRetry(retryable(1500.2)) as JobError).retryIn).toBe(1501);
	});

	test('other errors pass through unchanged', () => {
		const plain = new Error('store down');
		expect(asRetry(plain)).toBe(plain);
		const noWait = retryable();
		expect(asRetry(noWait)).toBe(noWait);
		const other = new NotifyError('unknown-type');
		expect(asRetry(other)).toBe(other);
		expect(asRetry('text')).toBe('text');
	});
});
