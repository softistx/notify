import { describe, expect, test } from 'bun:test';
import { jobId } from './ids';

describe('jobId', () => {
	test('a valid id is kept as is', async () => {
		expect(await jobId('push', 'n1', 's1')).toBe('push-n1-s1');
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

	test('the composed push id is what is checked', async () => {
		const id = await jobId('push', 'n'.repeat(130), 's'.repeat(130));
		expect(id).toMatch(/^push-[A-Za-z0-9_-]{43}$/);
	});
});
