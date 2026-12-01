import { concat, fromBase64Url, toBase64Url } from './base64url';
import type { VapidConfig } from './types';

/** Thrown at start-up when the VAPID configuration is malformed. */
export class WebPushConfigError extends Error {
	override readonly name = 'WebPushConfigError';
	constructor(readonly problems: string[]) {
		super(`Invalid VAPID configuration: ${problems.join('; ')}`);
	}
}

const CURVE = { name: 'ECDSA', namedCurve: 'P-256' } as const;

/** Make a P-256 key pair in the shapes the environment variables hold. */
export async function generateVapidKeys(): Promise<{
	publicKey: string;
	privateKey: string;
}> {
	const pair = await crypto.subtle.generateKey(CURVE, true, ['sign', 'verify']);
	const jwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
	return {
		publicKey: toBase64Url(
			new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey)),
		),
		privateKey: jwk.d as string,
	};
}

/** The JWK of a private key given as scalar plus uncompressed public point. */
export function privateJwk(privateKey: string, publicKey: string): JsonWebKey {
	const point = fromBase64Url(publicKey);
	return {
		kty: 'EC',
		crv: 'P-256',
		d: toBase64Url(fromBase64Url(privateKey)),
		x: toBase64Url(point.slice(1, 33)),
		y: toBase64Url(point.slice(33, 65)),
		ext: true,
	};
}

export function publicJwk(publicKey: string): JsonWebKey {
	const { d: _d, ...jwk } = privateJwk('', publicKey);
	return jwk;
}

function shapeProblems(
	name: string,
	text: string,
	length: number,
	first?: number,
): string[] {
	let bytes: Uint8Array;
	try {
		bytes = fromBase64Url(text);
	} catch {
		return [`${name} is not base64url`];
	}
	if (bytes.length !== length)
		return [`${name} must decode to ${length} bytes, got ${bytes.length}`];
	if (first !== undefined && bytes[0] !== first)
		return [`${name} must be an uncompressed point (0x04 prefix)`];
	return [];
}

/**
 * Check a VAPID configuration: the shape of each key, the subject, and that
 * the public key belongs to the private key (it signs, then verifies).
 * Returns the problems; empty means usable.
 */
export async function checkVapidKeys(config: VapidConfig): Promise<string[]> {
	const problems = [
		...shapeProblems('publicKey', config.publicKey, 65, 0x04),
		...shapeProblems('privateKey', config.privateKey, 32),
	];
	if (!/^(mailto:[^\s@]+@[^\s@]+|https:\/\/[^\s/]+\S*)$/.test(config.subject)) {
		problems.push('subject must be a mailto: or https: URL');
	}
	if (problems.length > 0) return problems;
	try {
		const signing = await crypto.subtle.importKey(
			'jwk',
			privateJwk(config.privateKey, config.publicKey),
			CURVE,
			false,
			['sign'],
		);
		const verifying = await crypto.subtle.importKey(
			'jwk',
			publicJwk(config.publicKey),
			CURVE,
			false,
			['verify'],
		);
		const probe = concat(new TextEncoder().encode('vapid-key-check'));
		const signature = await crypto.subtle.sign(
			{ name: 'ECDSA', hash: 'SHA-256' },
			signing,
			probe,
		);
		const matches = await crypto.subtle.verify(
			{ name: 'ECDSA', hash: 'SHA-256' },
			verifying,
			signature,
			probe,
		);
		if (!matches) problems.push('publicKey does not match privateKey');
	} catch {
		problems.push(
			'publicKey does not match privateKey (or is not a valid P-256 point)',
		);
	}
	return problems;
}

/**
 * The same configuration with both keys as unpadded base64url, the form the
 * `k=` parameter and the JWK need. A padded key passes `checkVapidKeys`; call
 * this after it so the padding is never sent on. Throws on malformed keys.
 */
export function normalizeVapidKeys(config: VapidConfig): VapidConfig {
	return {
		...config,
		publicKey: toBase64Url(fromBase64Url(config.publicKey)),
		privateKey: toBase64Url(fromBase64Url(config.privateKey)),
	};
}

/** `checkVapidKeys`, thrown as a `WebPushConfigError` when anything is wrong. */
export async function assertVapidKeys(config: VapidConfig): Promise<void> {
	const problems = await checkVapidKeys(config);
	if (problems.length > 0) throw new WebPushConfigError(problems);
}
