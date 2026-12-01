import { describe, expect, test } from 'bun:test';
import { NotifyError } from './errors';
import { ADA, BOB, makeNotify, subscriptionJson } from './notify.fixtures';

describe('subscribePush', () => {
	test('is push-unavailable without a sender or without keys', async () => {
		for (const options of [
			{ push: false as const },
			{ push: { keys: null } },
		]) {
			const { notify } = makeNotify(options);
			const error = await notify
				.subscribePush(ADA, subscriptionJson(1))
				.catch((e: unknown) => e);
			expect(error).toBeInstanceOf(NotifyError);
			expect((error as NotifyError).code).toBe('push-unavailable');
		}
	});

	test('refuses a subscription without endpoint or keys, or over http', async () => {
		const { notify } = makeNotify();
		for (const json of [
			{},
			{ endpoint: 'https://push.example/x' },
			{ endpoint: 'https://push.example/x', keys: { p256dh: 'a' } },
			{ endpoint: 'http://push.example/x', keys: { p256dh: 'a', auth: 'b' } },
			{ endpoint: 'not a url', keys: { p256dh: 'a', auth: 'b' } },
		]) {
			const error = await notify
				.subscribePush(ADA, json)
				.catch((e: unknown) => e);
			expect((error as NotifyError).code).toBe('invalid-subscription');
		}
	});

	test('stores the device under the current key id, without returning its keys', async () => {
		const { notify, store } = makeNotify({
			push: { keys: { kid: 'k2', publicKey: 'pk2' } },
		});
		const result = await notify.subscribePush(ADA, subscriptionJson(1));
		expect(Object.keys(result).sort()).toEqual(['endpoint', 'id']);
		const [stored] = await store.listSubscriptions(ADA);
		expect(stored?.kid).toBe('k2');
		expect(stored?.keys).toEqual({ p256dh: 'p256dh-1', auth: 'auth-1' });
	});

	test('the last subscriber owns an endpoint', async () => {
		const { notify, store } = makeNotify();
		await notify.subscribePush(ADA, subscriptionJson(1));
		await notify.subscribePush(BOB, subscriptionJson(1));
		expect(await store.listSubscriptions(ADA)).toEqual([]);
		expect((await store.listSubscriptions(BOB)).length).toBe(1);
	});

	test('the same device subscribing again keeps one subscription', async () => {
		const { notify, store } = makeNotify();
		await notify.subscribePush(ADA, subscriptionJson(1));
		await notify.subscribePush(ADA, subscriptionJson(1));
		expect((await store.listSubscriptions(ADA)).length).toBe(1);
	});

	test('keeps at most 10 per recipient, dropping the oldest', async () => {
		const { notify, store } = makeNotify();
		for (let n = 1; n <= 12; n++)
			await notify.subscribePush(ADA, subscriptionJson(n));
		const endpoints = (await store.listSubscriptions(ADA)).map(
			(s) => s.endpoint,
		);
		expect(endpoints.length).toBe(10);
		expect(endpoints[0]).toBe('https://push.example/device-3');
		expect(endpoints.at(-1)).toBe('https://push.example/device-12');
	});
});

describe('unsubscribePush', () => {
	test("removes the recipient's own subscription and says so", async () => {
		const { notify } = makeNotify();
		await notify.subscribePush(ADA, subscriptionJson(1));
		const endpoint = subscriptionJson(1).endpoint;
		expect(await notify.unsubscribePush(BOB, endpoint)).toBe(false);
		expect(await notify.unsubscribePush(ADA, endpoint)).toBe(true);
		expect(await notify.unsubscribePush(ADA, endpoint)).toBe(false);
	});
});
