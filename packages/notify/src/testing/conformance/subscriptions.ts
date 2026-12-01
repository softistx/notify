import { describe, expect, test } from 'bun:test';
import { ADA, at, BOB, type Suite, subscription } from './fixtures';

export const describeSubscriptions: Suite = (get) => {
	describe('push subscriptions', () => {
		test('an absent subscription is null', async () => {
			expect(await get().getSubscription('missing')).toBeNull();
			expect(
				await get().findSubscriptionByEndpoint('https://none.example'),
			).toBeNull();
		});

		test('finds by id and by endpoint, whoever owns it', async () => {
			const one = subscription(ADA);
			await get().upsertSubscription(one);
			expect(await get().getSubscription(one.id)).toEqual(one);
			expect(await get().findSubscriptionByEndpoint(one.endpoint)).toEqual(one);
		});

		test("lists a recipient's subscriptions oldest first", async () => {
			const first = subscription(ADA);
			const second = subscription(ADA);
			await get().upsertSubscription(second);
			await get().upsertSubscription(first);
			await get().upsertSubscription(subscription(BOB));
			expect((await get().listSubscriptions(ADA)).map((s) => s.id)).toEqual([
				first.id,
				second.id,
			]);
		});

		test('a second subscription on an endpoint replaces the first, whoever owned it', async () => {
			const store = get();
			const first = subscription(ADA);
			await store.upsertSubscription(first);
			const again = subscription(ADA, { endpoint: first.endpoint });
			await store.upsertSubscription(again);
			expect((await store.listSubscriptions(ADA)).map((s) => s.id)).toEqual([
				again.id,
			]);
			expect(await store.getSubscription(first.id)).toBeNull();
			const taken = subscription(BOB, { endpoint: first.endpoint });
			await store.upsertSubscription(taken);
			expect(await store.listSubscriptions(ADA)).toEqual([]);
			expect(await store.findSubscriptionByEndpoint(first.endpoint)).toEqual(
				taken,
			);
		});

		test('deletes by id and by endpoint, answering whether one went', async () => {
			const store = get();
			const one = subscription(ADA);
			const two = subscription(ADA);
			await store.upsertSubscription(one);
			await store.upsertSubscription(two);
			expect(await store.deleteSubscription(one.id)).toBe(true);
			expect(await store.deleteSubscription(one.id)).toBe(false);
			expect(await store.deleteSubscriptionByEndpoint(BOB, two.endpoint)).toBe(
				false,
			);
			expect(await store.deleteSubscriptionByEndpoint(ADA, two.endpoint)).toBe(
				true,
			);
			expect(await store.listSubscriptions(ADA)).toEqual([]);
		});

		test('records the last success; an absent id is not an error', async () => {
			const one = subscription(ADA);
			await get().upsertSubscription(one);
			await get().markSubscriptionSuccess(one.id, at(90));
			expect((await get().getSubscription(one.id))?.lastSuccessAt).toEqual(
				at(90),
			);
			await get().markSubscriptionSuccess('missing', at(91));
		});
	});
};
