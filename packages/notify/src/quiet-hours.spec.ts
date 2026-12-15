import { describe, expect, test } from 'bun:test';
import { NotifyError } from './errors';
import { parseQuietHours, quietEnd } from './quiet-hours';

const night = { start: '22:00', end: '07:00', timeZone: 'America/New_York' };

describe('quietEnd', () => {
	test('is null outside the window', () => {
		expect(quietEnd(new Date('2030-01-15T17:00:00Z'), night)).toBeNull();
	});

	test('a window that crosses midnight ends the next morning', () => {
		// 23:30 in New York (UTC-5 in January).
		const end = quietEnd(new Date('2030-01-16T04:30:00Z'), night);
		expect(end).toBe(Date.parse('2030-01-16T12:00:00Z'));
	});

	test('the early hours of the same window end that morning', () => {
		const end = quietEnd(new Date('2030-01-16T09:00:00Z'), night);
		expect(end).toBe(Date.parse('2030-01-16T12:00:00Z'));
	});

	test('a window inside one day', () => {
		const lunch = { start: '12:00', end: '13:00', timeZone: 'UTC' };
		expect(quietEnd(new Date('2030-01-15T12:30:00Z'), lunch)).toBe(
			Date.parse('2030-01-15T13:00:00Z'),
		);
		expect(quietEnd(new Date('2030-01-15T13:00:00Z'), lunch)).toBeNull();
	});

	test('the end follows the zone across a spring-forward change', () => {
		// 2030-03-10 02:00 New York jumps to 03:00: the night of the 9th ends
		// at 07:00 local, which is 11:00 UTC (UTC-4) the next morning.
		const end = quietEnd(new Date('2030-03-10T05:00:00Z'), night);
		expect(end).toBe(Date.parse('2030-03-10T11:00:00Z'));
	});

	test('the end follows the zone across a fall-back change', () => {
		// 2030-11-03: clocks go back at 02:00; 07:00 local is UTC-5 afterwards.
		const end = quietEnd(new Date('2030-11-03T03:00:00Z'), night);
		expect(end).toBe(Date.parse('2030-11-03T12:00:00Z'));
	});
});

describe('parseQuietHours', () => {
	test('returns a copy of a valid window', () => {
		const copy = parseQuietHours(night);
		expect(copy).toEqual(night);
		expect(copy).not.toBe(night);
	});

	test.each([
		[{ ...night, start: '25:00' }],
		[{ ...night, end: '7:00' }],
		[{ ...night, end: night.start }],
		[{ ...night, timeZone: 'Nowhere/Land' }],
		[{ ...night, timeZone: 3 }],
		['22:00-07:00'],
		[null],
	])('refuses %p', (value) => {
		expect(() => parseQuietHours(value)).toThrow(NotifyError);
	});
});
