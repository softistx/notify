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
});
