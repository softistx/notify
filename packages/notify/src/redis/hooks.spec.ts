import { afterEach, describe, expect, spyOn, test } from 'bun:test';
import type { Worker } from '@softistx/redis';
import { watch } from './hooks';

function fakeWorker() {
	const listeners = new Map<string, (payload: never) => void>();
	const worker = {
		on(event: string, listener: (payload: never) => void) {
			listeners.set(event, listener);
			return () => listeners.delete(event);
		},
	} as unknown as Worker;
	return {
		worker,
		emit: (event: string, payload: unknown) =>
			listeners.get(event)?.(payload as never),
	};
}

const failure = { id: 'j', attempt: 5, error: { name: 'E', message: 'm' } };

describe('watch', () => {
	afterEach(() => {
		(console.error as { mockRestore?: () => void }).mockRestore?.();
	});

	test('routes error, failed and retrying to the hooks', () => {
		const seen: unknown[] = [];
		const { worker, emit } = fakeWorker();
		watch(worker, 'push', {
			onError: (e) => seen.push(['error', e]),
			onFailed: (f) => seen.push(['failed', f]),
			onRetry: (r) => seen.push(['retry', r]),
		});
		emit('error', 'boom');
		emit('failed', failure);
		emit('retrying', { ...failure, delay: 30000 });
		expect(seen).toEqual([
			['error', 'boom'],
			['failed', { queue: 'push', ...failure }],
			['retry', { queue: 'push', ...failure, delay: 30000 }],
		]);
	});

	test('without hooks, error and failed go to console.error', () => {
		const spy = spyOn(console, 'error').mockImplementation(() => {});
		const { worker, emit } = fakeWorker();
		watch(worker, 'mail', {});
		emit('error', 'boom');
		emit('failed', failure);
		emit('retrying', { ...failure, delay: 1 });
		expect(spy).toHaveBeenCalledTimes(2);
	});

	test('a hook that throws is ignored', () => {
		const { worker, emit } = fakeWorker();
		const boom = () => {
			throw new Error('hook');
		};
		watch(worker, 'deliver', { onError: boom, onFailed: boom, onRetry: boom });
		expect(() => {
			emit('error', 'x');
			emit('failed', failure);
			emit('retrying', { ...failure, delay: 1 });
		}).not.toThrow();
	});
});
