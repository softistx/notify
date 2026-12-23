import type { Catalogue } from './catalogue';
import type { Notice, StoredPreferences } from './types';

/** The most a Web Push payload may hold, in bytes. */
// Twin of MAX_PAYLOAD_BYTES in @softistx/push (src/encrypt.ts): keep both equal.
export const MAX_PAYLOAD_BYTES = 3993;
/** How long a push service keeps an undelivered message: one day. */
export const PUSH_TTL_SECONDS = 86400;

const encoder = new TextEncoder();

export interface PushPayload {
	title: string;
	body?: string;
	url: string;
	tag: string;
}

/** The recipient's own choice, else the catalogue's default, else off. */
export function showPreviewsOf(
	catalogue: Catalogue,
	stored: StoredPreferences | null,
): boolean {
	return stored?.showPreviews ?? catalogue.showPreviews ?? false;
}

/** Full content only when the user allows previews and the type is not sensitive. */
export function showsPreview(options: {
	showPreviews: boolean;
	sensitive: boolean;
}): boolean {
	return options.showPreviews && !options.sensitive;
}

/** The tag replaces an earlier notice of the same type and ref on the device. */
export function tagOf(notice: Pick<Notice, 'id' | 'type' | 'ref'>): string {
	return `${notice.type}:${notice.ref ?? notice.id}`;
}

/** The push topic: base64url of SHA-256 over the tag, cut to 32 characters. */
export async function topicOf(
	notice: Pick<Notice, 'id' | 'type' | 'ref'>,
): Promise<string> {
	const digest = new Uint8Array(
		await crypto.subtle.digest('SHA-256', encoder.encode(tagOf(notice))),
	);
	let binary = '';
	for (const byte of digest) binary += String.fromCharCode(byte);
	return btoa(binary)
		.replaceAll('+', '-')
		.replaceAll('/', '_')
		.replaceAll('=', '')
		.slice(0, 32);
}

const PLACEHOLDER_ORIGIN = 'https://x.invalid';

/**
 * An app path on the same origin: one leading slash, not `//`, no backslash, no
 * control character or whitespace (a browser strips tabs and newlines, so
 * `/\t/evil.com` would become `//evil.com`), and a URL parser keeps it on the
 * origin it is resolved against.
 */
export function isAppPath(url: string): boolean {
	if (!url.startsWith('/') || url.startsWith('//')) return false;
	for (const char of url) {
		const code = char.codePointAt(0) ?? 0;
		if (code <= 0x20 || code === 0x7f || char === '\\' || /\s/u.test(char)) {
			return false;
		}
	}
	try {
		return new URL(url, PLACEHOLDER_ORIGIN).origin === PLACEHOLDER_ORIGIN;
	} catch {
		return false;
	}
}

const size = (payload: PushPayload): number =>
	encoder.encode(JSON.stringify(payload)).length;

/**
 * The JSON text to push, or `null` when it cannot fit. A body that is too long
 * is cut on a code point (so never inside a UTF-8 sequence) and ends with `…`.
 */
export function encodePayload(payload: PushPayload): string | null {
	if (size(payload) <= MAX_PAYLOAD_BYTES) return JSON.stringify(payload);
	const { body, ...rest } = payload;
	if (size(rest) > MAX_PAYLOAD_BYTES) return null;
	if (!body) return JSON.stringify(rest);
	const points = Array.from(body);
	let low = 0;
	let high = points.length;
	while (low < high) {
		const middle = Math.ceil((low + high) / 2);
		const candidate = { ...rest, body: `${points.slice(0, middle).join('')}…` };
		if (size(candidate) <= MAX_PAYLOAD_BYTES) low = middle;
		else high = middle - 1;
	}
	if (low === 0) return JSON.stringify(rest);
	return JSON.stringify({ ...rest, body: `${points.slice(0, low).join('')}…` });
}
