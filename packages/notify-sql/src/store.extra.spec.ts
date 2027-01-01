import { beforeEach, describe, expect, test } from 'bun:test';
import type { NoticeStore } from '@softistx/notify';
import { testDatabases } from '../test/database';
import { ADA, at, BOB, notice, subscription } from '../test/fixtures';
import { useStores } from '../test/stores';
import { createNoticeStore } from './store';

const databases = await testDatabases();

const ids = (rows: readonly { id: string }[]) => rows.map((row) => row.id);

describe.skipIf(!databases.available)('PostgreSQL, beyond the port', () => {
	const stores = useStores(databases.useTestDb());
	let store: NoticeStore;

	beforeEach(async () => {
		store = await stores.fresh();
	});

	test('one instant keeps insertion order across pages and cursors', async () => {
		for (const id of ['z', 'a', 'm', 'b']) {
			await store.insertNotice(notice(ADA, { id }));
		}
		expect(ids(await store.listNotices(ADA, { first: 2 }))).toEqual([
			'b',
			'm',
			'a',
		]);
		expect(ids(await store.listNotices(ADA, { first: 2, after: 'm' }))).toEqual(
			['a', 'z'],
		);
		await store.markRead(ADA, ['m'], at(1));
		expect(
			ids(await store.listNotices(ADA, { first: 5, after: 'm', unread: true })),
		).toEqual(['a', 'z']);
	});

	test('a notice comes back as it was recorded', async () => {
		const recorded = notice(ADA, {
			ref: 'post/1',
			data: { text: 'nul\0char', nested: { list: [1.5, null, true] } },
			createdAt: new Date('2030-01-01T00:00:00.123Z'),
			pushHold: 'group',
			mailHold: 'digest',
		});
		await store.insertNotice(recorded);
		expect(await store.getNotice(recorded.id)).toStrictEqual(recorded);
	});

	test('a subscription comes back as it was stored', async () => {
		const stored = subscription(ADA, {
			kid: 'key-1',
			expirationTime: 1_900_000_000_123,
			userAgent: 'Agent/1',
			lastSuccessAt: at(2),
		});
		await store.upsertSubscription(stored);
		expect(await store.getSubscription('s-1')).toStrictEqual(stored);
	});

	test('a very long endpoint is stored and found', async () => {
		const endpoint = `https://push.example/${crypto.randomUUID().repeat(200)}`;
		await store.upsertSubscription(subscription(ADA, { endpoint }));
		expect((await store.findSubscriptionByEndpoint(endpoint))?.id).toBe('s-1');
	});

	test('any type name is kept as given', async () => {
		const names = [
			'comment.created',
			'$odd%2E',
			'',
			'%',
			'%00',
			'%2500',
			'nul\0char',
			'__proto__',
		];
		await store.setOverrides(
			ADA,
			names.map((type) => ({ type, channel: 'mail' as const, value: true })),
		);
		const overrides = (await store.getPreferences(ADA))?.overrides ?? {};
		expect(Object.keys(overrides).sort()).toEqual([...names].sort());
		await store.setOverrides(
			ADA,
			names.map((type) => ({ type, channel: 'mail' as const, value: null })),
		);
		expect((await store.getPreferences(ADA))?.overrides).toEqual({});
	});

	test('the last change to a (type, channel) wins', async () => {
		await store.setOverrides(ADA, [
			{ type: 'a', channel: 'mail', value: true },
			{ type: 'a', channel: 'mail', value: null },
			{ type: 'b', channel: 'mail', value: null },
			{ type: 'b', channel: 'mail', value: false },
		]);
		expect((await store.getPreferences(ADA))?.overrides).toEqual({
			b: { mail: false },
		});
	});

	test('an id holding U+0000 matches nothing rather than fail', async () => {
		await store.insertNotice(notice(ADA));
		expect(await store.getNotice('n\0')).toBeNull();
		expect(await store.getSubscription('s\0')).toBeNull();
		expect(await store.deleteSubscription('s\0')).toBe(false);
		await store.markSubscriptionSuccess('s\0', at(1));
		expect(await store.listNotices(ADA, { first: 5, after: 'n\0' })).toEqual(
			[],
		);
		expect(await store.markRead(ADA, ['n\0', 'n-1'], at(1))).toBe(1);
	});

	test('an endpoint taken over belongs to its new owner alone', async () => {
		await store.upsertSubscription(subscription(ADA, { id: 'old' }));
		await store.upsertSubscription(subscription(BOB, { id: 'new' }));
		expect(await store.getSubscription('old')).toBeNull();
		expect(await store.listSubscriptions(ADA)).toEqual([]);
		expect(ids(await store.listSubscriptions(BOB))).toEqual(['new']);
	});

	test('partitions see nothing of each other, endpoints included', async () => {
		const other = createNoticeStore(stores.db(), { partition: 'b' });
		await store.insertNotice(notice(ADA));
		await store.upsertSubscription(subscription(ADA));
		await store.setShowPreviews(ADA, true);
		await store.setOverrides(ADA, [
			{ type: 'a', channel: 'mail', value: true },
		]);
		expect(await other.getNotice('n-1')).toBeNull();
		expect(await other.countUnread(ADA)).toBe(0);
		expect(await other.markRead(ADA, 'all', at(1))).toBe(0);
		expect(await other.getPreferences(ADA)).toBeNull();
		expect(
			await other.findSubscriptionByEndpoint('https://push.example/1'),
		).toBeNull();
		expect(await other.deleteSubscription('s-1')).toBe(false);
		await other.insertNotice(notice(ADA));
		await other.upsertSubscription(subscription(BOB));
		await other.setShowPreviews(ADA, false);
		expect((await other.getPreferences(ADA))?.overrides).toEqual({});
		expect((await store.getPreferences(ADA))?.showPreviews).toBe(true);
		expect(ids(await store.listSubscriptions(ADA))).toEqual(['s-1']);
		expect(await store.countUnread(ADA)).toBe(1);
	});

	test('a partition given empty or undefined is refused', () => {
		for (const partition of ['', undefined]) {
			expect(() =>
				createNoticeStore(stores.db(), { partition } as { partition: string }),
			).toThrow(TypeError);
		}
	});
});
