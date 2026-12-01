import { describe, expect, test } from 'bun:test';
import { fromBase64Url } from './base64url';
import {
	assertVapidKeys,
	checkVapidKeys,
	generateVapidKeys,
	WebPushConfigError,
} from './keys';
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
