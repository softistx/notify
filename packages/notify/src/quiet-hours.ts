import { NotifyError } from './errors';
import type { QuietHours } from './types';

const CLOCK = /^([01]\d|2[0-3]):([0-5]\d)$/;
const DAY = 1440;

export const isClock = (time: unknown): time is string =>
	typeof time === 'string' && CLOCK.test(time);

/** The minute of the day a valid `HH:MM` stands for. */
export const minutesOf = (time: string): number => {
	const match = CLOCK.exec(time);
	return Number(match?.[1]) * 60 + Number(match?.[2]);
};

/** The window checked and copied, or an `invalid-argument` refusal. */
export function parseQuietHours(value: unknown): QuietHours {
	const refuse = (why: string) =>
		new NotifyError('invalid-argument', `quietHours: ${why}`);
	if (value === null || typeof value !== 'object') {
		throw refuse('must be an object or null');
	}
	const { start, end, timeZone } = value as Record<string, unknown>;
	for (const [name, time] of [
		['start', start],
		['end', end],
	] as const) {
		if (typeof time !== 'string' || !CLOCK.test(time)) {
			throw refuse(`${name} must be "HH:MM" on 24 hours`);
		}
	}
	if (start === end) throw refuse('start and end must differ');
	if (typeof timeZone !== 'string' || zoneParts(timeZone) === null) {
		throw refuse('timeZone must be an IANA time zone');
	}
	return { start: start as string, end: end as string, timeZone };
}

const formatters = new Map<string, Intl.DateTimeFormat | null>();

function formatter(timeZone: string): Intl.DateTimeFormat | null {
	if (!formatters.has(timeZone)) {
		try {
			formatters.set(
				timeZone,
				new Intl.DateTimeFormat('en-US', {
					timeZone,
					hourCycle: 'h23',
					hour: '2-digit',
					minute: '2-digit',
					second: '2-digit',
				}),
			);
		} catch {
			formatters.set(timeZone, null);
		}
	}
	return formatters.get(timeZone) ?? null;
}

/** The wall-clock minute of the day and the seconds into it; `null` for an unknown zone. */
export function zoneParts(
	timeZone: string,
	at: Date = new Date(0),
): { minute: number; second: number } | null {
	const format = formatter(timeZone);
	if (!format) return null;
	let hour = 0;
	let minute = 0;
	let second = 0;
	for (const part of format.formatToParts(at)) {
		if (part.type === 'hour') hour = Number(part.value) % 24;
		else if (part.type === 'minute') minute = Number(part.value);
		else if (part.type === 'second') second = Number(part.value);
	}
	return { minute: hour * 60 + minute, second };
}

/**
 * When the quiet window that holds `at` ends, as epoch milliseconds, or `null`
 * when `at` is outside it. The end is found on the zone's wall clock and
 * corrected by what the clock actually shows there, so a daylight-saving change
 * inside the window moves it by the right hour.
 */
export function quietEnd(at: Date, quiet: QuietHours): number | null {
	const here = zoneParts(quiet.timeZone, at);
	if (!here) return null;
	const start = minutesOf(quiet.start);
	const end = minutesOf(quiet.end);
	const inside =
		start < end
			? here.minute >= start && here.minute < end
			: here.minute >= start || here.minute < end;
	if (!inside) return null;
	const remaining = (end - here.minute + DAY) % DAY;
	let candidate =
		at.getTime() +
		remaining * 60_000 -
		here.second * 1000 -
		(at.getTime() % 1000);
	let latest = candidate;
	let matched = false;
	for (let attempt = 0; attempt < 3; attempt += 1) {
		const shown = zoneParts(quiet.timeZone, new Date(candidate));
		if (!shown) break;
		const signed = ((((end - shown.minute + 720) % DAY) + DAY) % DAY) - 720;
		if (signed === 0) {
			matched = true;
			break;
		}
		candidate += signed * 60_000;
		latest = Math.max(latest, candidate);
	}
	// The end does not exist on that night (a gap): the first instant after
	// the gap, never an earlier one.
	if (!matched) return latest;
	// A repeated hour (clocks going back): the quiet window lasts to its last pass.
	const again = candidate + 3_600_000;
	const repeated = zoneParts(quiet.timeZone, new Date(again));
	if (repeated && repeated.minute === end) return again;
	return candidate;
}
