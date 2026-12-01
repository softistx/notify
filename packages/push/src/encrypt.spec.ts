import { describe, expect, test } from 'bun:test';
import { fromBase64Url, toBase64Url } from './base64url';
import { decryptPayload, encryptPayload, MAX_PAYLOAD_BYTES } from './encrypt';
import { createTestSubscription } from './testing';

// RFC 8291 appendix A.
const vector = {
	plaintext: 'When I grow up, I want to be a watermelon',
	asPrivate: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw',
	asPublic:
		'BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8',
	uaPrivate: 'q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94',
	uaPublic:
		'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
	auth: 'BTBZMqHH6r4Tts7J_aSIgg',
	salt: 'DGv6ra1nlYgDCS1FRnbzlw',
	body: 'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN',
};

describe('encryptPayload', () => {
	test('matches the RFC 8291 test vector byte for byte', async () => {
		const body = await encryptPayload(
			new TextEncoder().encode(vector.plaintext),
			{ p256dh: vector.uaPublic, auth: vector.auth },
			{
				salt: fromBase64Url(vector.salt),
				senderKeys: {
					privateKey: vector.asPrivate,
					publicKey: vector.asPublic,
				},
			},
		);
		expect(toBase64Url(body)).toBe(vector.body);
	});

	test('the user agent decrypts the RFC vector body', async () => {
		const plain = await decryptPayload(fromBase64Url(vector.body), {
			privateKey: vector.uaPrivate,
			publicKey: vector.uaPublic,
			auth: vector.auth,
		});
		expect(new TextDecoder().decode(plain)).toBe(vector.plaintext);
	});

	test('round trips with fresh keys and salt, and differs each time', async () => {
		const sub = await createTestSubscription();
		const payload = new TextEncoder().encode('{"title":"héllo ✓"}');
		const first = await encryptPayload(payload, sub.subscription.keys);
		const second = await encryptPayload(payload, sub.subscription.keys);
		expect(toBase64Url(first)).not.toBe(toBase64Url(second));
		expect(new TextDecoder().decode(await sub.decrypt(first))).toBe(
			'{"title":"héllo ✓"}',
		);
	});

	test('carries a payload of the maximum size and refuses one byte more', async () => {
		const sub = await createTestSubscription();
		const full = new Uint8Array(MAX_PAYLOAD_BYTES).fill(7);
		const body = await encryptPayload(full, sub.subscription.keys);
		expect(body.length).toBe(4096);
		expect((await sub.decrypt(body)).length).toBe(MAX_PAYLOAD_BYTES);
		await expect(
			encryptPayload(
				new Uint8Array(MAX_PAYLOAD_BYTES + 1),
				sub.subscription.keys,
			),
		).rejects.toThrow(RangeError);
	});

	test('rejects malformed subscription keys', async () => {
		const sub = await createTestSubscription();
		await expect(
			encryptPayload(new Uint8Array(1), {
				p256dh: 'abc',
				auth: sub.subscription.keys.auth,
			}),
		).rejects.toThrow();
		await expect(
			encryptPayload(new Uint8Array(1), {
				p256dh: sub.subscription.keys.p256dh,
				auth: 'AAAA',
			}),
		).rejects.toThrow();
	});

	test('a wrong auth secret fails to decrypt', async () => {
		const sub = await createTestSubscription();
		const body = await encryptPayload(
			new Uint8Array([1]),
			sub.subscription.keys,
		);
		await expect(
			decryptPayload(body, {
				...sub.keys,
				auth: toBase64Url(new Uint8Array(16)),
			}),
		).rejects.toThrow();
	});
});
