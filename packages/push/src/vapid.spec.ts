import { describe, expect, test } from 'bun:test';
import { createPublicKey, verify } from 'node:crypto';
import { fromBase64Url } from './base64url';
import {
	assertVapidKeys,
	checkVapidKeys,
	generateVapidKeys,
	normalizeVapidKeys,
	WebPushConfigError,
} from './keys';
import { createWebPushSender } from './send';
import { createTestSubscription } from './testing';
import { signVapidJwt, vapidAuthorization, verifyVapidJwt } from './vapid';

const subject = 'mailto:ops@example.com';

describe('VAPID keys', () => {
	test('a generated pair has the documented shape and passes the check', async () => {
		const keys = await generateVapidKeys();
		expect(fromBase64Url(keys.publicKey).length).toBe(65);
		expect(fromBase64Url(keys.privateKey).length).toBe(32);
		expect(await checkVapidKeys({ ...keys, subject })).toEqual([]);
	});

	test('reports each malformed part', async () => {
		const keys = await generateVapidKeys();
		expect(
			await checkVapidKeys({ ...keys, publicKey: 'not base64!', subject }),
		).toContain('publicKey is not base64url');
		expect(
			(await checkVapidKeys({ ...keys, privateKey: 'AAAA', subject }))[0],
		).toContain('privateKey must decode to 32 bytes');
		expect(
			(await checkVapidKeys({ ...keys, subject: 'ops@example.com' }))[0],
		).toContain('subject');
	});

	test('detects a public key that belongs to another private key', async () => {
		const a = await generateVapidKeys();
		const b = await generateVapidKeys();
		expect(
			await checkVapidKeys({
				publicKey: a.publicKey,
				privateKey: b.privateKey,
				subject,
			}),
		).toEqual([
			'publicKey does not match privateKey (or is not a valid P-256 point)',
		]);
	});

	test('assertVapidKeys throws a WebPushConfigError listing the problems', async () => {
		const error = await assertVapidKeys({
			publicKey: 'x',
			privateKey: 'y',
			subject: 'z',
		}).catch((e) => e);
		expect(error).toBeInstanceOf(WebPushConfigError);
		expect(error.problems.length).toBe(3);
	});
});

describe('VAPID JWT', () => {
	test('verifies with the public key and carries aud, exp and sub', async () => {
		const keys = await generateVapidKeys();
		const now = new Date('2026-01-01T00:00:00Z');
		const jwt = await signVapidJwt(
			{ ...keys, subject },
			'https://push.example.com',
			now,
		);
		const claims = await verifyVapidJwt(jwt, keys.publicKey);
		expect(claims).toEqual({
			aud: 'https://push.example.com',
			exp: now.getTime() / 1000 + 43_200,
			sub: subject,
		});
		expect(fromBase64Url(jwt.split('.')[2] as string).length).toBe(64);
	});

	test('does not verify with another key or after tampering', async () => {
		const keys = await generateVapidKeys();
		const other = await generateVapidKeys();
		const jwt = await signVapidJwt(
			{ ...keys, subject },
			'https://push.example.com',
		);
		await expect(verifyVapidJwt(jwt, other.publicKey)).rejects.toThrow(
			'bad signature',
		);
		const [h, , s] = jwt.split('.');
		const forged = `${h}.${btoa('{"aud":"https://evil.example","exp":1,"sub":"x"}').replace(/=/g, '')}.${s}`;
		await expect(verifyVapidJwt(forged, keys.publicKey)).rejects.toThrow();
	});

	test('the header is `vapid t=<jwt>, k=<key>` for the endpoint origin', async () => {
		const keys = await generateVapidKeys();
		const header = await vapidAuthorization(
			{ ...keys, subject },
			'https://push.example.com/send/xyz?q=1',
		);
		const [, jwt, key] = header.match(/^vapid t=(\S+), k=(\S+)$/) ?? [];
		expect(key).toBe(keys.publicKey);
		expect((await verifyVapidJwt(jwt as string, keys.publicKey)).aud).toBe(
			'https://push.example.com',
		);
	});
});

describe('VAPID JWT, checked with node:crypto', () => {
	test('the signature is raw r||s over ES256 and verifies independently', async () => {
		const keys = await generateVapidKeys();
		const jwt = await signVapidJwt(
			{ ...keys, subject },
			'https://push.example.com',
			new Date('2026-01-01T00:00:00Z'),
		);
		const [header, payload, signature] = jwt.split('.') as [
			string,
			string,
			string,
		];
		expect(fromBase64Url(signature).length).toBe(64);
		const point = fromBase64Url(keys.publicKey);
		const publicKey = createPublicKey({
			key: {
				kty: 'EC',
				crv: 'P-256',
				x: Buffer.from(point.slice(1, 33)).toString('base64url'),
				y: Buffer.from(point.slice(33, 65)).toString('base64url'),
			},
			format: 'jwk',
		});
		const input = Buffer.from(`${header}.${payload}`);
		const ok = verify(
			'sha256',
			input,
			{ key: publicKey, dsaEncoding: 'ieee-p1363' },
			Buffer.from(signature, 'base64url'),
		);
		expect(ok).toBe(true);
		// A DER reading of the same bytes must not verify.
		expect(
			verify(
				'sha256',
				input,
				{ key: publicKey, dsaEncoding: 'der' },
				Buffer.from(signature, 'base64url'),
			),
		).toBe(false);
		expect(JSON.parse(Buffer.from(payload, 'base64url').toString())).toEqual({
			aud: 'https://push.example.com',
			exp: 1_767_225_600 + 12 * 3600,
			sub: subject,
		});
	});
});

describe('padded VAPID keys', () => {
	test('are normalised: the header carries the unpadded public key', async () => {
		const keys = await generateVapidKeys();
		const padded = {
			publicKey: `${keys.publicKey}=`,
			privateKey: `${keys.privateKey}=`,
			subject,
		};
		expect(normalizeVapidKeys(padded)).toEqual({ ...keys, subject });
		const header = await vapidAuthorization(
			padded,
			'https://push.example.com/x',
		);
		expect(header.endsWith(`k=${keys.publicKey}`)).toBe(true);

		const sub = await createTestSubscription();
		let sent = '';
		const sender = await createWebPushSender({
			vapid: padded,
			fetch: (async (_url: string, init: RequestInit) => {
				sent = (init.headers as Record<string, string>)[
					'authorization'
				] as string;
				return new Response(null, { status: 201 });
			}) as unknown as typeof fetch,
		});
		expect((await sender.send(sub.subscription, 'x')).kind).toBe('sent');
		expect(sent).not.toContain('=,');
		expect(sent.endsWith(`k=${keys.publicKey}`)).toBe(true);
	});
});

describe('signVapidJwt lifetime', () => {
	test.each([0, -1, 1.5, 86_401, Number.NaN])(
		'refuses lifetimeSeconds %p',
		async (lifetime) => {
			const keys = await generateVapidKeys();
			await expect(
				signVapidJwt(
					{ ...keys, subject },
					'https://push.example.com',
					new Date(),
					lifetime,
				),
			).rejects.toBeInstanceOf(RangeError);
		},
	);

	test('accepts the 24 hour ceiling', async () => {
		const keys = await generateVapidKeys();
		await expect(
			signVapidJwt(
				{ ...keys, subject },
				'https://push.example.com',
				new Date(),
				86_400,
			),
		).resolves.toContain('.');
	});
});
