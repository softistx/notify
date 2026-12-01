import { describe, expect, test } from 'bun:test';
import { createPublicKey, verify } from 'node:crypto';
import { fromBase64Url } from './base64url';
import { checkEndpoint } from './endpoint';
import {
	generateVapidKeys,
	normalizeVapidKeys,
	WebPushConfigError,
} from './keys';
import { createWebPushSender, outcomeOf } from './send';
import { createTestSubscription } from './testing';
import { signVapidJwt, vapidAuthorization } from './vapid';

const subject = 'mailto:ops@example.com';

describe('timeoutMs', () => {
	test.each([0, -1, Number.NaN, Number.POSITIVE_INFINITY, 1.5])(
		'refuses %p at creation',
		async (timeoutMs) => {
			const keys = await generateVapidKeys();
			await expect(
				createWebPushSender({ vapid: { ...keys, subject }, timeoutMs }),
			).rejects.toBeInstanceOf(WebPushConfigError);
		},
	);

	test('a send that outlives it is retryable, and the signal aborts', async () => {
		const keys = await generateVapidKeys();
		const sub = await createTestSubscription();
		let aborted = false;
		const sender = await createWebPushSender({
			vapid: { ...keys, subject },
			timeoutMs: 20,
			fetch: ((_url: string, init: RequestInit) =>
				new Promise((_resolve, reject) => {
					init.signal?.addEventListener('abort', () => {
						aborted = true;
						reject(init.signal?.reason);
					});
				})) as unknown as typeof fetch,
		});
		const outcome = await sender.send(sub.subscription, 'x');
		expect(aborted).toBe(true);
		expect(outcome.kind).toBe('retryable');
		expect('status' in outcome && outcome.status).toBeFalsy();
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

describe('endpoint hardening', () => {
	test.each([
		'https://push..example.com/x',
		'https://localhost../x',
		'https://.push.example.com/x',
	])('refuses empty host labels: %s', (endpoint) => {
		const result = checkEndpoint(endpoint);
		expect(result.ok).toBe(false);
	});

	const allowedHosts = [
		'fcm.googleapis.com',
		'*.push.services.mozilla.com',
		'web.push.apple.com',
		'*.notify.windows.com',
	];

	test.each([
		'https://fcm.googleapis.com/fcm/send/a',
		'https://updates.push.services.mozilla.com/wpush/v2/x',
		'https://web.push.apple.com/Q',
		'https://par02.notify.windows.com/?token=t',
	])('allowedHosts accepts %s', (endpoint) => {
		expect(checkEndpoint(endpoint, { allowedHosts }).ok).toBe(true);
	});

	test.each([
		'https://push.example.com/x',
		'https://push.services.mozilla.com/x',
		'https://evil-fcm.googleapis.com.example.net/x',
		'https://xfcm.googleapis.com/x',
	])('allowedHosts refuses %s', (endpoint) => {
		const result = checkEndpoint(endpoint, { allowedHosts });
		expect(result.ok).toBe(false);
		if (!result.ok) expect(result.reason).toContain('not allowed');
	});

	test('the sender refuses a host outside allowedHosts before any request', async () => {
		const keys = await generateVapidKeys();
		const sub = await createTestSubscription('https://push.example.com/send/1');
		let called = false;
		const sender = await createWebPushSender({
			vapid: { ...keys, subject },
			allowedHosts,
			fetch: (async () => {
				called = true;
				return new Response(null, { status: 201 });
			}) as unknown as typeof fetch,
		});
		expect(await sender.send(sub.subscription, 'x')).toMatchObject({
			kind: 'refused',
			reason: 'invalid-endpoint',
			detail: 'endpoint host is not allowed',
		});
		expect(called).toBe(false);
	});
});

describe('408', () => {
	test('is retryable, not a refusal', () => {
		expect(outcomeOf(new Response(null, { status: 408 }))).toEqual({
			kind: 'retryable',
			status: 408,
		});
	});
});
