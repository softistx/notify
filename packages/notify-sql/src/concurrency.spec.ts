import { beforeEach, describe, expect, test } from 'bun:test';
import type { Notice, NoticeStore } from '@softistx/notify';
import { testDatabases } from '../test/database';
import { ADA, at, notice, subscription } from '../test/fixtures';
import { useStores, warmUp } from '../test/stores';

const databases = await testDatabases();

const CALLS = 8;
const calls = <T>(call: (index: number) => Promise<T>): Promise<T[]> =>
	Promise.all(Array.from({ length: CALLS }, (_, index) => call(index)));

const total = (counts: number[]) => counts.reduce((sum, n) => sum + n, 0);

const BULK = 200;

async function record(
	store: NoticeStore,
	extra: Partial<Notice>,
): Promise<string[]> {
	const ids = Array.from({ length: BULK }, (_, i) => `n-${i}`);
	for (const [i, id] of ids.entries()) {
		await store.insertNotice(notice(ADA, { id, createdAt: at(i), ...extra }));
	}
	return ids;
}

describe.skipIf(!databases.available)('PostgreSQL, calls in parallel', () => {
	const stores = useStores(databases.useTestDb());
	let store: NoticeStore;

	beforeEach(async () => {
		store = await stores.fresh();
		await warmUp(stores.db());
	});

	test('a held push is claimed by one lead only', async () => {
		const ids = await record(store, { pushHold: 'quiet' });
		const counts = await calls((i) =>
			store.claimHeldPush(ADA, { hold: 'quiet', leadId: `lead-${i}` }),
		);
		expect(total(counts)).toBe(ids.length);
		const carried = await calls((i) => store.listPushedWith(ADA, `lead-${i}`));
		expect(carried.map((rows) => rows.length)).toEqual(counts);
	});

	test('a digest is claimed by one key only', async () => {
		const ids = await record(store, { mailHold: 'digest' });
		const counts = await calls((i) =>
			store.claimMailDigest(ADA, { leadKey: `key-${i}`, before: at(BULK) }),
		);
		expect(total(counts)).toBe(ids.length);
	});

	test('a mail window is claimed by one lead only', async () => {
		const ids = await record(store, { mailHold: 'group' });
		const counts = await calls((i) =>
			store.claimHeldMail(ADA, { leadId: `lead-${i}` }),
		);
		expect(total(counts)).toBe(ids.length);
	});

	test('a notice is counted as read once', async () => {
		const ids = await record(store, {});
		const counts = await calls((i) =>
			store.markRead(ADA, i % 2 === 0 ? 'all' : ids, at(BULK + i)),
		);
		expect(total(counts)).toBe(ids.length);
	});

	test('one subscription per endpoint, whoever upserts it', async () => {
		for (let round = 0; round < 5; round += 1) {
			await calls((i) =>
				store.upsertSubscription(
					subscription(ADA, {
						id: `s-${round}-${i}`,
						endpoint: `https://push.example/${round}`,
					}),
				),
			);
		}
		expect(await store.listSubscriptions(ADA)).toHaveLength(5);
	});

	test('one subscription upserted twice at once is stored once', async () => {
		for (let round = 0; round < 20; round += 1) {
			await calls(() =>
				store.upsertSubscription(
					subscription(ADA, {
						id: `s-${round}`,
						endpoint: `https://push.example/${round}`,
					}),
				),
			);
		}
		expect(await store.listSubscriptions(ADA)).toHaveLength(20);
	});

	test('seenUpTo ends at the latest date', async () => {
		for (let round = 1; round <= 10; round += 1) {
			await calls((i) =>
				store.advanceSeenUpTo(ADA, at(round * 100 - (i === 0 ? 0 : i * 10))),
			);
			expect((await store.getPreferences(ADA))?.seenUpTo).toEqual(
				at(round * 100),
			);
		}
	});

	test('overrides written at once are all kept', async () => {
		await calls((i) =>
			store.setOverrides(ADA, [
				{ type: `type-${i}`, channel: 'mail', value: true },
				{ type: 'shared', channel: 'mail', value: i % 2 === 0 },
				{ type: 'shared', channel: 'push', value: i % 2 === 0 ? null : false },
			]),
		);
		const overrides = (await store.getPreferences(ADA))?.overrides ?? {};
		expect(Object.keys(overrides)).toHaveLength(CALLS + 1);
	});
});
