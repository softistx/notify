import { concat, fromBase64Url, toBase64Url } from './base64url';

const encoder = new TextEncoder();

/** Largest plaintext one 4096-byte record carries (RFC 8291 section 4). */
// Twin of MAX_PAYLOAD_BYTES in @softistx/notify (src/preview.ts): keep both equal.
export const MAX_PAYLOAD_BYTES = 3993;

/** Record size announced in the header; push services accept up to 4096. */
const RECORD_SIZE = 4096;
const ECDH = { name: 'ECDH', namedCurve: 'P-256' } as const;

export interface EncryptOptions {
	/** Test hook: fixed 16-byte salt. Never set in production. */
	salt?: Uint8Array;
	/** Test hook: fixed sender key pair (`d` scalar and 65-byte public point, base64url). */
	senderKeys?: { privateKey: string; publicKey: string };
}

async function hkdf(
	salt: Uint8Array,
	ikm: Uint8Array,
	info: Uint8Array,
	bytes: number,
): Promise<Uint8Array<ArrayBuffer>> {
	const key = await crypto.subtle.importKey(
		'raw',
		ikm as BufferSource,
		'HKDF',
		false,
		['deriveBits'],
	);
	const bits = await crypto.subtle.deriveBits(
		{
			name: 'HKDF',
			hash: 'SHA-256',
			salt: salt as BufferSource,
			info: info as BufferSource,
		},
		key,
		bytes * 8,
	);
	return new Uint8Array(bits);
}

function jwkOf(publicKey: Uint8Array, d?: string): JsonWebKey {
	return {
		kty: 'EC',
		crv: 'P-256',
		x: toBase64Url(publicKey.slice(1, 33)),
		y: toBase64Url(publicKey.slice(33, 65)),
		...(d ? { d } : {}),
		ext: true,
	};
}

/** The content-encryption key and nonce of RFC 8291 section 3.4 and RFC 8188. */
async function deriveContentKeys(
	privateKey: CryptoKey,
	peerPublic: Uint8Array,
	authSecret: Uint8Array,
	uaPublic: Uint8Array,
	asPublic: Uint8Array,
	salt: Uint8Array,
) {
	const peer = await crypto.subtle.importKey(
		'raw',
		peerPublic as BufferSource,
		ECDH,
		false,
		[],
	);
	const secret = new Uint8Array(
		await crypto.subtle.deriveBits(
			{ name: 'ECDH', public: peer },
			privateKey,
			256,
		),
	);
	const prk = await hkdf(
		authSecret,
		secret,
		concat(encoder.encode('WebPush: info\0'), uaPublic, asPublic),
		32,
	);
	return {
		cek: await hkdf(
			salt,
			prk,
			encoder.encode('Content-Encoding: aes128gcm\0'),
			16,
		),
		nonce: await hkdf(
			salt,
			prk,
			encoder.encode('Content-Encoding: nonce\0'),
			12,
		),
	};
}

/**
 * Encrypt a payload for a subscription into the `aes128gcm` body
 * (RFC 8291 over RFC 8188): one record, header carrying the salt and the
 * sender's one-time public key. Throws when a subscription key is malformed.
 */
export async function encryptPayload(
	payload: Uint8Array,
	keys: { p256dh: string; auth: string },
	options: EncryptOptions = {},
): Promise<Uint8Array<ArrayBuffer>> {
	const uaPublic = fromBase64Url(keys.p256dh);
	const authSecret = fromBase64Url(keys.auth);
	if (uaPublic.length !== 65 || uaPublic[0] !== 0x04)
		throw new TypeError('p256dh must be a 65-byte uncompressed point');
	if (authSecret.length !== 16) throw new TypeError('auth must be 16 bytes');
	if (payload.length > MAX_PAYLOAD_BYTES)
		throw new RangeError(`payload is over ${MAX_PAYLOAD_BYTES} bytes`);

	let sender: { privateKey: CryptoKey; publicKey: Uint8Array };
	if (options.senderKeys) {
		const publicKey = fromBase64Url(options.senderKeys.publicKey);
		sender = {
			publicKey,
			privateKey: await crypto.subtle.importKey(
				'jwk',
				jwkOf(publicKey, options.senderKeys.privateKey),
				ECDH,
				false,
				['deriveBits'],
			),
		};
	} else {
		const pair = await crypto.subtle.generateKey(ECDH, true, ['deriveBits']);
		sender = {
			privateKey: pair.privateKey,
			publicKey: new Uint8Array(
				await crypto.subtle.exportKey('raw', pair.publicKey),
			),
		};
	}
	const salt = options.salt ?? crypto.getRandomValues(new Uint8Array(16));
	const { cek, nonce } = await deriveContentKeys(
		sender.privateKey,
		uaPublic,
		authSecret,
		uaPublic,
		sender.publicKey,
		salt,
	);

	const aes = await crypto.subtle.importKey(
		'raw',
		cek as BufferSource,
		'AES-GCM',
		false,
		['encrypt'],
	);
	// 0x02 closes the only record (RFC 8188 section 2).
	const plaintext = concat(payload, new Uint8Array([2]));
	const ciphertext = new Uint8Array(
		await crypto.subtle.encrypt(
			{ name: 'AES-GCM', iv: nonce as BufferSource },
			aes,
			plaintext as BufferSource,
		),
	);

	const header = new Uint8Array(21);
	header.set(salt, 0);
	new DataView(header.buffer).setUint32(16, RECORD_SIZE);
	header[20] = sender.publicKey.length;
	return concat(header, sender.publicKey, ciphertext);
}

/**
 * Decrypt an `aes128gcm` body with the subscription's private key. This is the
 * browser's half; it exists for specs, see `@softistx/push/testing`.
 */
export async function decryptPayload(
	body: Uint8Array,
	subscriptionKeys: { privateKey: string; publicKey: string; auth: string },
): Promise<Uint8Array<ArrayBuffer>> {
	if (body.length < 21 + 65 + 17)
		throw new RangeError('body is too short for an aes128gcm record');
	const salt = body.slice(0, 16);
	const idLength = body[20] ?? 0;
	const asPublic = body.slice(21, 21 + idLength);
	const ciphertext = body.slice(21 + idLength);
	const uaPublic = fromBase64Url(subscriptionKeys.publicKey);
	const privateKey = await crypto.subtle.importKey(
		'jwk',
		jwkOf(uaPublic, subscriptionKeys.privateKey),
		ECDH,
		false,
		['deriveBits'],
	);
	const { cek, nonce } = await deriveContentKeys(
		privateKey,
		asPublic,
		fromBase64Url(subscriptionKeys.auth),
		uaPublic,
		asPublic,
		salt,
	);
	const aes = await crypto.subtle.importKey(
		'raw',
		cek as BufferSource,
		'AES-GCM',
		false,
		['decrypt'],
	);
	const plaintext = new Uint8Array(
		await crypto.subtle.decrypt(
			{ name: 'AES-GCM', iv: nonce as BufferSource },
			aes,
			ciphertext as BufferSource,
		),
	);
	let end = plaintext.length;
	while (end > 0 && plaintext[end - 1] === 0) end--;
	if (end === 0 || plaintext[end - 1] !== 2)
		throw new Error('missing record delimiter');
	return plaintext.slice(0, end - 1);
}
