import { describe, expect, test } from 'bun:test';
import { digestKey, nextDigest, parseMailDigest } from './digest-time';

const TORONTO = { hour: '08:00', timeZone: 'America/Toronto' };

describe('parseMailDigest', () => {
	test('copies a valid digest', () => {
		expect(parseMailDigest({ ...TORONTO, extra: 1 })).toEqual(TORONTO);
	});

	test.each([
		null,
		'08:00',
		{ hour: '8:00', timeZone: 'UTC' },
		{ hour: '24:00', timeZone: 'UTC' },
		{ hour: '08:00', timeZone: 'Mars/Olympus' },
		{ hour: '08:00' },
	])('refuses %p', (value) => {
		expect(() => parseMailDigest(value)).toThrow(
			expect.objectContaining({ code: 'invalid-argument' }),
		);
	});
});

describe('nextDigest', () => {
	test('is today when the hour is still ahead, tomorrow once it passed', () => {
		const morning = nextDigest(new Date('2030-01-15T12:00:00Z'), TORONTO);
		expect(new Date(morning.at).toISOString()).toBe('2030-01-15T13:00:00.000Z');
		expect(morning.date).toBe('2030-01-15');
		const after = nextDigest(new Date('2030-01-15T13:00:01Z'), TORONTO);
		expect(new Date(after.at).toISOString()).toBe('2030-01-16T13:00:00.000Z');
		expect(after.date).toBe('2030-01-16');
	});

	test('the digest time itself belongs to the next day', () => {
		const exact = nextDigest(new Date('2030-01-15T13:00:00Z'), TORONTO);
		expect(exact.date).toBe('2030-01-16');
	});

	test('reads the local day, not the UTC one', () => {
		// 02:00 UTC on the 16th is 21:00 on the 15th in Toronto.
		const late = nextDigest(new Date('2030-01-16T02:00:00Z'), TORONTO);
		expect(late.date).toBe('2030-01-16');
		expect(new Date(late.at).toISOString()).toBe('2030-01-16T13:00:00.000Z');
	});

	test('follows daylight saving time', () => {
		// Clocks go forward on 2030-03-10 in Toronto: 08:00 is UTC-4 that day.
		const before = nextDigest(new Date('2030-03-09T20:00:00Z'), TORONTO);
		expect(new Date(before.at).toISOString()).toBe('2030-03-10T12:00:00.000Z');
		const after = nextDigest(new Date('2030-03-10T14:00:00Z'), TORONTO);
		expect(new Date(after.at).toISOString()).toBe('2030-03-11T12:00:00.000Z');
	});

	test('a time inside the spring-forward gap lands after it', () => {
		const gap = nextDigest(new Date('2030-03-10T03:00:00Z'), {
			hour: '02:30',
			timeZone: 'America/Toronto',
		});
		const at = new Date(gap.at);
		expect(gap.date).toBe('2030-03-10');
		expect(at.getTime()).toBeGreaterThanOrEqual(
			new Date('2030-03-10T07:00:00Z').getTime(),
		);
		expect(at.getTime()).toBeLessThanOrEqual(
			new Date('2030-03-10T08:00:00Z').getTime(),
		);
	});

	test('a repeated hour fires at its first pass', () => {
		// Clocks go back on 2030-11-03: 01:30 happens twice.
		const repeated = nextDigest(new Date('2030-11-03T03:00:00Z'), {
			hour: '01:30',
			timeZone: 'America/Toronto',
		});
		expect(new Date(repeated.at).toISOString()).toBe(
			'2030-11-03T05:30:00.000Z',
		);
	});
});

describe('digestKey', () => {
	const ada = { iss: 'https://id.example', sub: 'ada' };

	test('is stable and tells recipients, days and times apart', async () => {
		const key = await digestKey(ada, '2030-01-15', TORONTO);
		expect(key).toMatch(/^digest-[\w-]{43}$/);
		expect(await digestKey(ada, '2030-01-15', TORONTO)).toBe(key);
		expect(
			await digestKey({ ...ada, sub: 'bob' }, '2030-01-15', TORONTO),
		).not.toBe(key);
		expect(await digestKey(ada, '2030-01-16', TORONTO)).not.toBe(key);
		expect(
			await digestKey(ada, '2030-01-15', { ...TORONTO, hour: '09:00' }),
		).not.toBe(key);
	});
});
