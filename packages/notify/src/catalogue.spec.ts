import { describe, expect, test } from 'bun:test';
import { defineNotices } from './catalogue';

describe('defineNotices', () => {
	test('keeps the declared types', () => {
		const catalogue = defineNotices({
			types: { a: {}, b: { sensitive: true } },
		});
		expect(Object.keys(catalogue.types)).toEqual(['a', 'b']);
		expect(catalogue.types.b.sensitive).toBe(true);
	});

	test('refuses a lock on an unknown channel', () => {
		expect(() =>
			defineNotices({ types: { a: { locked: ['sms' as never] } } }),
		).toThrow(TypeError);
	});

	test('keeps a grouping window', () => {
		const catalogue = defineNotices({
			types: { a: { push: { groupWithinMs: 60_000 } } },
		});
		expect(catalogue.types.a.push?.groupWithinMs).toBe(60_000);
	});

	test.each([0, -1, 1.5, 86_400_001, Number.NaN])(
		'refuses a grouping window of %p',
		(groupWithinMs) => {
			expect(() =>
				defineNotices({ types: { a: { push: { groupWithinMs } } } }),
			).toThrow(TypeError);
		},
	);
});
