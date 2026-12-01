import { describe, expect, test } from 'bun:test';
import type { NotifyError } from './errors';
import { ADA, fakeKeys, makeNotify, subscriptionJson } from './notify.fixtures';

const refused = async (
	json: Parameters<ReturnType<typeof makeNotify>['notify']['subscribePush']>[1],
) => {
	const { notify } = makeNotify();
	const error = await notify.subscribePush(ADA, json).catch((e: unknown) => e);
	return (error as NotifyError).code;
};

describe('subscribePush: sizes', () => {
	const good = subscriptionJson(1);

	test('refuses an endpoint over 2048 characters', async () => {
		const endpoint = `https://push.example/${'x'.repeat(2048)}`;
		expect(await refused({ ...good, endpoint })).toBe('invalid-subscription');
	});

	test('refuses a p256dh that is not a 65-byte uncompressed point', async () => {
		const short = Buffer.alloc(64, 4).toString('base64url');
		const compressed = Buffer.from([2, ...new Array(64).fill(1)]).toString(
			'base64url',
		);
		for (const p256dh of [short, compressed, 'not base64url!', 'AAAA']) {
			expect(await refused({ ...good, keys: { ...fakeKeys(1), p256dh } })).toBe(
				'invalid-subscription',
			);
		}
	});

	test('refuses an auth that is not 16 bytes', async () => {
		for (const auth of [
			Buffer.alloc(15).toString('base64url'),
			Buffer.alloc(17).toString('base64url'),
			'***',
		]) {
			expect(await refused({ ...good, keys: { ...fakeKeys(1), auth } })).toBe(
				'invalid-subscription',
			);
		}
	});

	test('accepts well-formed keys and cuts the user agent to 512 characters', async () => {
		const { notify, store } = makeNotify();
		await notify.subscribePush(ADA, { ...good, userAgent: 'u'.repeat(900) });
		const [stored] = await store.listSubscriptions(ADA);
		expect(stored?.userAgent?.length).toBe(512);
	});
});
