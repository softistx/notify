import { describe, expect, test } from 'bun:test';
import { jobId } from './ids';

describe('jobId', () => {
	test('a valid id is kept as is', async () => {
		expect(await jobId('notice', 'n1')).toBe('notice-n1');
	});

	test('braces or more than 256 characters give a stable hashed id', async () => {
		for (const bad of ['a{b}', 'x'.repeat(300)]) {
			const first = await jobId('notice', bad);
			expect(first).toMatch(/^notice-[A-Za-z0-9_-]{43}$/);
			expect(await jobId('notice', bad)).toBe(first);
		}
		expect(await jobId('notice', 'a{b}')).not.toBe(
			await jobId('notice', 'a{c}'),
		);
	});

	test('a push id always hashes the pair, so two pairs never collide', async () => {
		const id = await jobId('push', 'n1', 's1');
		expect(id).toMatch(/^push-[A-Za-z0-9_-]{43}$/);
		expect(await jobId('push', 'n1', 's1')).toBe(id);
		expect(await jobId('push', 'a-b', 'c')).not.toBe(
			await jobId('push', 'a', 'b-c'),
		);
		expect(await jobId('push', 'n'.repeat(130), 's'.repeat(130))).toMatch(
			/^push-[A-Za-z0-9_-]{43}$/,
		);
	});
});
