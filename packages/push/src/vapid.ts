import { fromBase64Url, toBase64Url } from './base64url';
import { normalizeVapidKeys, privateJwk, publicJwk } from './keys';
import type { VapidConfig } from './types';

const encoder = new TextEncoder();
const json = (value: unknown) =>
	toBase64Url(encoder.encode(JSON.stringify(value)));

/** Seconds a token lives. The RFC caps it at 24 hours; stay well under. */
export const VAPID_TOKEN_SECONDS = 12 * 60 * 60;

/** Sign the ES256 JWT of RFC 8292 for a push service origin. */
export async function signVapidJwt(
	config: VapidConfig,
	audience: string,
	now: Date = new Date(),
	lifetimeSeconds: number = VAPID_TOKEN_SECONDS,
): Promise<string> {
	if (
		!Number.isInteger(lifetimeSeconds) ||
		lifetimeSeconds < 1 ||
		lifetimeSeconds > 86_400
	)
		throw new RangeError('lifetimeSeconds must be an integer from 1 to 86400');
	const key = await crypto.subtle.importKey(
		'jwk',
		privateJwk(config.privateKey, config.publicKey),
		{ name: 'ECDSA', namedCurve: 'P-256' },
		false,
		['sign'],
	);
	const signingInput = `${json({ typ: 'JWT', alg: 'ES256' })}.${json({
		aud: audience,
		exp: Math.floor(now.getTime() / 1000) + lifetimeSeconds,
		sub: config.subject,
	})}`;
	// Web Crypto returns the raw r||s form a JWT wants, not DER.
	const signature = await crypto.subtle.sign(
		{ name: 'ECDSA', hash: 'SHA-256' },
		key,
		encoder.encode(signingInput),
	);
	return `${signingInput}.${toBase64Url(new Uint8Array(signature))}`;
}

/** The `Authorization` header value: `vapid t=<jwt>, k=<public key>`. */
export async function vapidAuthorization(
	config: VapidConfig,
	endpoint: string,
	now?: Date,
): Promise<string> {
	const keys = normalizeVapidKeys(config);
	const jwt = await signVapidJwt(keys, new URL(endpoint).origin, now);
	return `vapid t=${jwt}, k=${keys.publicKey}`;
}

/**
 * Verify a VAPID JWT's signature and `alg` against a public key. Returns its
 * claims, or throws. It does not check `exp` or `aud`: compare them yourself.
 */
export async function verifyVapidJwt(
	jwt: string,
	publicKey: string,
): Promise<{ aud: string; exp: number; sub: string }> {
	const [header, payload, signature, extra] = jwt.split('.');
	if (!header || !payload || !signature || extra !== undefined)
		throw new Error('not a JWT');
	const key = await crypto.subtle.importKey(
		'jwk',
		publicJwk(publicKey),
		{ name: 'ECDSA', namedCurve: 'P-256' },
		false,
		['verify'],
	);
	const valid = await crypto.subtle.verify(
		{ name: 'ECDSA', hash: 'SHA-256' },
		key,
		fromBase64Url(signature),
		encoder.encode(`${header}.${payload}`),
	);
	if (!valid) throw new Error('bad signature');
	if (
		JSON.parse(new TextDecoder().decode(fromBase64Url(header))).alg !== 'ES256'
	)
		throw new Error('alg is not ES256');
	return JSON.parse(new TextDecoder().decode(fromBase64Url(payload)));
}
