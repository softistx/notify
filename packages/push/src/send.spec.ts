import { describe, expect, test } from 'bun:test';
import { MAX_PAYLOAD_BYTES } from './encrypt';
import { generateVapidKeys, WebPushConfigError } from './keys';
import { createWebPushSender, outcomeOf, parseRetryAfter } from './send';
import { createFakeWebPushSender, createTestSubscription } from './testing';
import { verifyVapidJwt } from './vapid';

const subject = 'mailto:ops@example.com';

async function setup(
	respond: (request: {
		url: string;
		init: RequestInit;
	}) => Response | Promise<Response>,
) {
	const keys = await generateVapidKeys();
	const calls: { url: string; init: RequestInit }[] = [];
	const fetcher = (async (url: string, init: RequestInit) => {
		calls.push({ url, init });
		return respond({ url, init });
	}) as unknown as typeof fetch;
	const sender = await createWebPushSender({
		vapid: { ...keys, subject },
		fetch: fetcher,
	});
	return { keys, calls, sender, sub: await createTestSubscription() };
}

describe('createWebPushSender', () => {
	test('refuses a malformed VAPID configuration at creation', async () => {
		await expect(
			createWebPushSender({
				vapid: { publicKey: 'a', privateKey: 'b', subject },
			}),
		).rejects.toBeInstanceOf(WebPushConfigError);
	});

	test('sends an encrypted, signed request with TTL, Urgency and Topic', async () => {
		const { keys, calls, sender, sub } = await setup(
			() =>
				new Response(null, {
					status: 201,
					headers: { location: 'https://push.example.com/m/1' },
				}),
		);
		const outcome = await sender.send(sub.subscription, '{"hello":"world"}', {
			ttl: 60,
			urgency: 'high',
			topic: 'chat-1',
		});
		expect(outcome).toEqual({
			kind: 'sent',
			status: 201,
			location: 'https://push.example.com/m/1',
		});
		const { url, init } = calls[0] as (typeof calls)[number];
		const headers = init.headers as Record<string, string>;
		expect(url).toBe(sub.subscription.endpoint);
		expect(init.method).toBe('POST');
		expect(init.redirect).toBe('manual');
		expect(headers).toMatchObject({
			'content-encoding': 'aes128gcm',
			ttl: '60',
			urgency: 'high',
			topic: 'chat-1',
		});
		const jwt = (headers['authorization'] as string).match(
			/t=(\S+),/,
		)?.[1] as string;
		expect((await verifyVapidJwt(jwt, keys.publicKey)).aud).toBe(
			'https://push.example.com',
		);
		expect(
			new TextDecoder().decode(await sub.decrypt(init.body as Uint8Array)),
		).toBe('{"hello":"world"}');
	});

	test('sends TTL 0 as 0, not as the default', async () => {
		const { calls, sender, sub } = await setup(
			() => new Response(null, { status: 201 }),
		);
		await sender.send(sub.subscription, 'x', { ttl: 0 });
		expect(
			(
				(calls[0] as (typeof calls)[number]).init.headers as Record<
					string,
					string
				>
			)['ttl'],
		).toBe('0');
	});

	test('a Retry-After date is read against the clock', async () => {
		const { outcomeOf } = await import('./send');
		const response = new Response(null, {
			status: 503,
			headers: { 'Retry-After': 'Thu, 01 Jan 2026 00:00:10 GMT' },
		});
		expect(outcomeOf(response, new Date('2026-01-01T00:00:00Z'))).toEqual({
			kind: 'retryable',
			status: 503,
			retryAfterMs: 10_000,
		});
	});

	test('the testing helpers round trip', async () => {
		const { encryptFor } = await import('./testing');
		const sub = await createTestSubscription();
		expect(
			new TextDecoder().decode(
				await sub.decrypt(await encryptFor(sub, 'ping')),
			),
		).toBe('ping');
		await expect(sub.decrypt(new Uint8Array(5))).rejects.toThrow(RangeError);
	});

	test('defaults TTL to a day and omits Urgency and Topic', async () => {
		const { calls, sender, sub } = await setup(
			() => new Response(null, { status: 201 }),
		);
		await sender.send(sub.subscription, 'x');
		const headers = (calls[0] as (typeof calls)[number]).init.headers as Record<
			string,
			string
		>;
		expect(headers['ttl']).toBe('86400');
		expect(headers['urgency']).toBeUndefined();
		expect(headers['topic']).toBeUndefined();
	});

	test.each([404, 410])('%d means the subscription is gone', async (status) => {
		const { sender, sub } = await setup(() => new Response(null, { status }));
		expect(await sender.send(sub.subscription, 'x')).toEqual({
			kind: 'gone',
			status,
		});
	});

	test('429 and 5xx are retryable, with Retry-After in seconds', async () => {
		const { sender, sub } = await setup(
			() =>
				new Response(null, { status: 429, headers: { 'Retry-After': '30' } }),
		);
		expect(await sender.send(sub.subscription, 'x')).toEqual({
			kind: 'retryable',
			status: 429,
			retryAfterMs: 30_000,
		});
		const again = await setup(() => new Response(null, { status: 503 }));
		expect(await again.sender.send(again.sub.subscription, 'x')).toEqual({
			kind: 'retryable',
			status: 503,
		});
	});

	test.each([400, 401, 403, 413])('%d is a final refusal', async (status) => {
		const { sender, sub } = await setup(() => new Response(null, { status }));
		expect(await sender.send(sub.subscription, 'x')).toEqual({
			kind: 'refused',
			reason: 'rejected',
			status,
		});
	});

	test('a redirect is a refusal, never followed', async () => {
		const { sender, sub } = await setup(
			() =>
				new Response(null, {
					status: 302,
					headers: { location: 'https://169.254.169.254/' },
				}),
		);
		expect(await sender.send(sub.subscription, 'x')).toEqual({
			kind: 'refused',
			reason: 'rejected',
			status: 302,
		});
	});

	test('a network failure is retryable', async () => {
		const { sender, sub } = await setup(() => {
			throw new Error('connect ECONNRESET');
		});
		expect(await sender.send(sub.subscription, 'x')).toEqual({
			kind: 'retryable',
			error: 'Error',
		});
	});

	test('refuses before any request: endpoint, options, size, subscription keys', async () => {
		const { calls, sender, sub } = await setup(
			() => new Response(null, { status: 201 }),
		);
		const reasons = [
			await sender.send(
				{ ...sub.subscription, endpoint: 'https://127.0.0.1/x' },
				'x',
			),
			await sender.send(sub.subscription, 'x', { topic: 'has space' }),
			await sender.send(sub.subscription, 'x', { ttl: -1 }),
			await sender.send(
				sub.subscription,
				new Uint8Array(MAX_PAYLOAD_BYTES + 1),
			),
			await sender.send(
				{ ...sub.subscription, keys: { p256dh: 'bad', auth: 'bad' } },
				'x',
			),
		].map((outcome) =>
			outcome.kind === 'refused' ? outcome.reason : outcome.kind,
		);
		expect(reasons).toEqual([
			'invalid-endpoint',
			'invalid-options',
			'invalid-options',
			'payload-too-large',
			'invalid-subscription',
		]);
		expect(calls).toHaveLength(0);
	});
});

describe('parseRetryAfter', () => {
	test('reads seconds, dates and nonsense', () => {
		const now = new Date('2026-01-01T00:00:00Z');
		expect(parseRetryAfter('120', now)).toBe(120_000);
		expect(parseRetryAfter('Thu, 01 Jan 2026 00:01:00 GMT', now)).toBe(60_000);
		expect(parseRetryAfter('soon', now)).toBeUndefined();
		expect(parseRetryAfter(null, now)).toBeUndefined();
	});
});

describe('fake sender', () => {
	test('records sends and answers with queued outcomes, then sent', async () => {
		const fake = createFakeWebPushSender();
		const sub = await createTestSubscription();
		fake.queue({ kind: 'gone', status: 410 });
		expect(await fake.send(sub.subscription, 'a', { topic: 't' })).toEqual({
			kind: 'gone',
			status: 410,
		});
		expect(await fake.send(sub.subscription, 'b')).toEqual({
			kind: 'sent',
			status: 201,
		});
		expect(fake.sent.map((s) => s.payload)).toEqual(['a', 'b']);
		expect(fake.sent[0]?.options).toEqual({ topic: 't' });
		fake.reset();
		expect(fake.sent).toHaveLength(0);
	});
});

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

describe('408', () => {
	test('is retryable, not a refusal', () => {
		expect(outcomeOf(new Response(null, { status: 408 }))).toEqual({
			kind: 'retryable',
			status: 408,
		});
	});
});

describe('network failure detail', () => {
	test('retryable carries the error name, never its message', async () => {
		const { sender, sub } = await setup(() => {
			throw new TypeError(
				'connect to https://push.example.com/send/secret failed',
			);
		});
		expect(await sender.send(sub.subscription, 'x')).toEqual({
			kind: 'retryable',
			error: 'TypeError',
		});
	});
});
