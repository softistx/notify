import { describe, expect, test } from 'bun:test';
import { makeFile } from './keyfile.fixtures';
import { generateVapidKeys, WebPushConfigError } from './keys';
import { parseVapidKeyRing } from './ring';
import { createWebPushSender } from './send';
import { createTestSubscription } from './testing';
import { verifyVapidJwt } from './vapid';

async function setup() {
	const file = await makeFile('new', 'old');
	const keyRing = await parseVapidKeyRing(file);
	const seen: string[] = [];
	const fetcher = (async (_url: string, init: RequestInit) => {
		seen.push((init.headers as Record<string, string>)['authorization'] ?? '');
		return new Response(null, { status: 201 });
	}) as unknown as typeof fetch;
	const sender = await createWebPushSender({ keyRing, fetch: fetcher });
	return { file, keyRing, seen, sender, sub: await createTestSubscription() };
}

async function signedWith(authorization: string, publicKey: string) {
	const jwt = authorization.match(/t=(\S+),/)?.[1] as string;
	return verifyVapidJwt(jwt, publicKey);
}

describe('createWebPushSender with a key ring', () => {
	test('signs with the current key when no kid is given', async () => {
		const { file, seen, sender, sub } = await setup();
		expect((await sender.send(sub.subscription, 'x')).kind).toBe('sent');
		const claims = await signedWith(
			seen[0] as string,
			file.keys[0]?.publicKey as string,
		);
		expect(claims.sub).toBe(file.subject);
	});

	test('signs with the key of the given kid', async () => {
		const { file, seen, sender, sub } = await setup();
		await sender.send(sub.subscription, 'x', { kid: 'old' });
		await signedWith(seen[0] as string, file.keys[1]?.publicKey as string);
		await expect(
			signedWith(seen[0] as string, file.keys[0]?.publicKey as string),
		).rejects.toThrow('bad signature');
		expect(seen[0]).toContain(`k=${file.keys[1]?.publicKey}`);
	});

	test('refuses an unknown kid as unknown-key, without sending', async () => {
		const { seen, sender, sub } = await setup();
		const outcome = await sender.send(sub.subscription, 'x', { kid: 'gone' });
		expect(outcome).toMatchObject({ kind: 'refused', reason: 'unknown-key' });
		expect(seen).toHaveLength(0);
	});

	test('a single vapid pair ignores the kid', async () => {
		const seen: string[] = [];
		const keys = await generateVapidKeys();
		const sender = await createWebPushSender({
			vapid: { ...keys, subject: 'mailto:ops@example.com' },
			fetch: (async (_u: string, init: RequestInit) => {
				seen.push(
					(init.headers as Record<string, string>)['authorization'] ?? '',
				);
				return new Response(null, { status: 201 });
			}) as unknown as typeof fetch,
		});
		const sub = await createTestSubscription();
		expect(
			(await sender.send(sub.subscription, 'x', { kid: 'any' })).kind,
		).toBe('sent');
		await signedWith(seen[0] as string, keys.publicKey);
	});

	test('refuses both identities, or none', async () => {
		const { keyRing } = await setup();
		const keys = await generateVapidKeys();
		const vapid = { ...keys, subject: 'mailto:ops@example.com' };
		await expect(
			createWebPushSender({ vapid, keyRing } as never),
		).rejects.toBeInstanceOf(WebPushConfigError);
		await expect(createWebPushSender({} as never)).rejects.toBeInstanceOf(
			WebPushConfigError,
		);
	});
});
