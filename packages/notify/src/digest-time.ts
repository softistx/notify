import { NotifyError } from './errors';
import { isClock, minutesOf, zoneParts } from './quiet-hours';
import type { MailDigest, Recipient } from './types';

/** The digest checked and copied, or an `invalid-argument` refusal. */
export function parseMailDigest(value: unknown): MailDigest {
	const refuse = (why: string) =>
		new NotifyError('invalid-argument', `mailDigest: ${why}`);
	if (value === null || typeof value !== 'object') {
		throw refuse('must be an object or null');
	}
	const { hour, timeZone } = value as Record<string, unknown>;
	if (!isClock(hour)) throw refuse('hour must be "HH:MM" on 24 hours');
	if (typeof timeZone !== 'string' || zoneParts(timeZone) === null) {
		throw refuse('timeZone must be an IANA time zone');
	}
	return { hour, timeZone };
}

const dateFormatters = new Map<string, Intl.DateTimeFormat>();

/** The zone's wall clock at `at`, as a UTC-based millisecond count and its `YYYY-MM-DD`. */
function wallClock(
	timeZone: string,
	at: Date,
): { local: number; date: string } {
	let format = dateFormatters.get(timeZone);
	if (!format) {
		format = new Intl.DateTimeFormat('en-US', {
			timeZone,
			hourCycle: 'h23',
			year: 'numeric',
			month: '2-digit',
			day: '2-digit',
			hour: '2-digit',
			minute: '2-digit',
			second: '2-digit',
		});
		dateFormatters.set(timeZone, format);
	}
	const parts: Record<string, number> = {};
	for (const part of format.formatToParts(at)) {
		if (part.type !== 'literal') parts[part.type] = Number(part.value);
	}
	const [year, month, day] = [
		parts['year'] ?? 0,
		parts['month'] ?? 1,
		parts['day'] ?? 1,
	];
	const local = Date.UTC(
		year,
		month - 1,
		day,
		(parts['hour'] ?? 0) % 24,
		parts['minute'] ?? 0,
		parts['second'] ?? 0,
	);
	return { local, date: new Date(local).toISOString().slice(0, 10) };
}

/**
 * The instant a wall-clock time (`day` at `minute` of the day, both read as
 * UTC-based milliseconds) happens in the zone. Corrected by what the clock
 * shows there, so a daylight-saving change moves it by the right hour; a time
 * that does not exist that day (a gap) is the first instant after the gap, and
 * a repeated one is its first pass.
 */
function instantOf(timeZone: string, wanted: number): number {
	let candidate = wanted;
	let latest = candidate;
	for (let attempt = 0; attempt < 4; attempt += 1) {
		const shown = wallClock(timeZone, new Date(candidate)).local;
		const diff = wanted - shown;
		if (diff === 0) return candidate;
		candidate += diff;
		latest = Math.max(latest, candidate);
	}
	return latest;
}

/** The next digest time strictly after `now`, and the local day it belongs to. */
export function nextDigest(
	now: Date,
	digest: MailDigest,
): { at: number; date: string } {
	const minute = minutesOf(digest.hour);
	const here = wallClock(digest.timeZone, now);
	const midnight = here.local - (here.local % 86_400_000);
	const todaysDigest = midnight + minute * 60_000;
	const day = here.local < todaysDigest ? midnight : midnight + 86_400_000;
	const wanted = day + minute * 60_000;
	return {
		at: instantOf(digest.timeZone, wanted),
		date: new Date(day).toISOString().slice(0, 10),
	};
}

/** `digest-<base64url SHA-256>` of the recipient, the local day and the digest time. */
export async function digestKey(
	recipient: Recipient,
	date: string,
	digest: MailDigest,
): Promise<string> {
	const raw = [
		recipient.iss,
		recipient.sub,
		date,
		digest.hour,
		digest.timeZone,
	].join('\u0000');
	const hash = await crypto.subtle.digest(
		'SHA-256',
		new TextEncoder().encode(raw),
	);
	return `digest-${Buffer.from(hash).toString('base64url').slice(0, 43)}`;
}
