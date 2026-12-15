import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import type { Notice, PushSubscriptionRecord } from '@softistx/notify';
import { StoreFailure } from '@softistx/notify';
import { ObjectId } from 'mongodb';
import { startMongo, type TestServer } from '../test/server';
import { createNoticeStore, syncNoticeStore } from './store';

let server: TestServer;
const db = () => server.client.db('notifyExtra');

beforeAll(async () => {
	server = await startMongo();
}, 120_000);

afterAll(async () => {
	await server.stop();
}, 120_000);

const ADA = { iss: 'https://id.example', sub: 'ada' };
const T0 = new Date('2030-01-01T00:00:00Z');

const notice = (id: string, createdAt = T0): Notice => ({
	id,
	...ADA,
	type: 'comment',
	ref: null,
	data: {},
	inApp: true,
	readAt: null,
	createdAt,
});

const device = (id: string, endpoint: string): PushSubscriptionRecord => ({
	id,
	...ADA,
	endpoint,
	keys: { p256dh: 'fake', auth: 'fake' },
	kid: null,
	expirationTime: null,
	createdAt: T0,
	lastSuccessAt: null,
});

describe('syncNoticeStore', () => {
	it('creates the collections and indexes, and a second run changes nothing', async () => {
		const first = await syncNoticeStore(db());
		expect(first.length).toBe(3);
		const again = await syncNoticeStore(db());
		for (const report of again) {
			expect(report.created).toBe(false);
			expect(report.indexes.created).toEqual([]);
			expect(report.indexes.recreated).toEqual([]);
			expect(report.indexes.dropped).toEqual([]);
			expect(report.validator).toBe('unchanged');
		}
		const names = (await db().collection('notifyNotices').indexes()).map(
			(index) => index.name,
		);
		expect(names).toEqual(
			expect.arrayContaining([
				'recipientNewestFirst',
				'recipientHeld',
				'recipientCarriedBy',
				'recipientMailHeld',
				'recipientMailedBy',
			]),
		);
	});
});

describe('the store, beyond the port suite', () => {
	it('puts same-instant notices later-inserted first, across pages', async () => {
		await syncNoticeStore(db());
		const store = createNoticeStore(db());
		await db().collection('notifyNotices').deleteMany({});
		for (const id of ['z', 'a', 'm', 'b']) await store.insertNotice(notice(id));
		const page = await store.listNotices(ADA, { first: 2 });
		expect(page.map((n) => n.id)).toEqual(['b', 'm', 'a']);
		const next = await store.listNotices(ADA, { first: 2, after: 'm' });
		expect(next.map((n) => n.id)).toEqual(['a', 'z']);
	});

	it('keeps a type with dots, percents and a dollar as an override', async () => {
		const store = createNoticeStore(db());
		await db().collection('notifyPreferences').deleteMany({});
		await store.setOverrides(ADA, [
			{ type: 'comment.created', channel: 'push', value: true },
			{ type: '$odd%2E', channel: 'mail', value: false },
			{ type: '', channel: 'mail', value: true },
		]);
		expect((await store.getPreferences(ADA))?.overrides).toEqual({
			'comment.created': { push: true },
			'$odd%2E': { mail: false },
			'': { mail: true },
		});
	});

	it('serves the list, the unread list and the cursor from recipientNewestFirst', async () => {
		const winning = async (filter: object) => {
			const plan = await db()
				.collection('notifyNotices')
				.find({ iss: ADA.iss, sub: ADA.sub, inApp: true, ...filter })
				.sort({ createdAt: -1, seq: -1 })
				.explain('queryPlanner');
			return JSON.stringify(plan['queryPlanner'].winningPlan);
		};
		const cursor = {
			$or: [
				{ createdAt: { $lt: T0 } },
				{ createdAt: T0, seq: { $lt: new ObjectId() } },
			],
		};
		for (const filter of [
			{},
			{ readAt: null },
			{ readAt: null, ...cursor },
			cursor,
		]) {
			const plan = await winning(filter);
			expect(plan).toContain('recipientNewestFirst');
			expect(plan).not.toContain('COLLSCAN');
		}
	});

	it('reads a document written before the mail digest existed', async () => {
		const store = createNoticeStore(db());
		await db().collection('notifyNotices').deleteMany({});
		await store.insertNotice(notice('old'));
		const found = await store.getNotice('old');
		expect(found?.mailHold).toBeUndefined();
		expect(found?.mailedWith).toBeUndefined();
		expect(
			await store.claimMailDigest(ADA, {
				leadKey: 'k',
				before: new Date(T0.getTime() + 1000),
			}),
		).toBe(0);
		await store.insertNotice({
			...notice('held'),
			mailHold: 'digest',
			mailedWith: null,
		});
		expect(
			await store.claimMailDigest(ADA, {
				leadKey: 'k',
				before: new Date(T0.getTime() + 1000),
			}),
		).toBe(1);
		expect((await store.getNotice('held'))?.mailedWith).toBe('k');
	});

	it('pages the unread list across createdAt ties', async () => {
		const store = createNoticeStore(db());
		await db().collection('notifyNotices').deleteMany({});
		const ids = ['a', 'b', 'c', 'd', 'e'];
		for (const id of ids) await store.insertNotice(notice(id));
		await store.markRead(ADA, ['c'], T0);
		const seen: string[] = [];
		let after: string | undefined;
		for (let i = 0; i < 5; i += 1) {
			const rows = await store.listNotices(ADA, {
				first: 1,
				unread: true,
				...(after !== undefined && { after }),
			});
			const row = rows[0];
			if (!row) break;
			seen.push(row.id);
			after = row.id;
		}
		expect(seen).toEqual(['e', 'd', 'b', 'a']);
	});

	it('still anchors a cursor on a notice read after its page was served', async () => {
		const store = createNoticeStore(db());
		await db().collection('notifyNotices').deleteMany({});
		for (const id of ['a', 'b', 'c']) await store.insertNotice(notice(id));
		const page = await store.listNotices(ADA, { first: 1, unread: true });
		expect(page[0]?.id).toBe('c');
		await store.markRead(ADA, ['c'], T0);
		const next = await store.listNotices(ADA, {
			first: 5,
			unread: true,
			after: 'c',
		});
		expect(next.map((n) => n.id)).toEqual(['b', 'a']);
	});

	for (const partition of [undefined, 'p']) {
		const label = partition === undefined ? 'default' : 'partitioned';
		it(`gives an endpoint to the last subscriber, ${label} layout`, async () => {
			await syncNoticeStore(db(), partition ? { partition } : {});
			const store = createNoticeStore(db(), partition ? { partition } : {});
			const bob = { iss: ADA.iss, sub: 'bob' };
			const endpoint = `https://push.example/takeover-${label}`;
			await store.upsertSubscription(device('t1', endpoint));
			await store.upsertSubscription({ ...device('t2', endpoint), ...bob });
			expect(await store.getSubscription('t1')).toBeNull();
			expect((await store.findSubscriptionByEndpoint(endpoint))?.sub).toBe(
				'bob',
			);
			expect(await store.listSubscriptions(ADA)).toEqual([]);
			expect((await store.listSubscriptions(bob)).map((s) => s.id)).toEqual([
				't2',
			]);
		});
	}

	it('keeps one document when 20 upserts hit one endpoint at once', async () => {
		const store = createNoticeStore(db());
		const endpoint = 'https://push.example/race';
		await Promise.all(
			Array.from({ length: 20 }, (_, i) =>
				store.upsertSubscription(device(`race-${i}`, endpoint)),
			),
		);
		const count = await db()
			.collection('notifyPushSubscriptions')
			.countDocuments({ endpoint });
		expect(count).toBe(1);
	});

	it('refuses an id already used by another endpoint', async () => {
		const store = createNoticeStore(db());
		await store.upsertSubscription(device('dup', 'https://push.example/d1'));
		await expect(
			store.upsertSubscription(device('dup', 'https://push.example/d2')),
		).rejects.toBeInstanceOf(StoreFailure);
	});

	it('round-trips awkward type names through the override keys', async () => {
		const store = createNoticeStore(db());
		await db().collection('notifyPreferences').deleteMany({});
		const types = ['a.b', '%2E', '%%2E', 'x%', 'nul\0char', '.', '%'];
		await store.setOverrides(
			ADA,
			types.map((type) => ({ type, channel: 'push' as const, value: true })),
		);
		const got = (await store.getPreferences(ADA))?.overrides ?? {};
		expect(Object.keys(got).sort()).toEqual([...types].sort());
	});

	it('keeps two partitions apart, endpoints included', async () => {
		await syncNoticeStore(db(), { partition: 'a' });
		const a = createNoticeStore(db(), { partition: 'a' });
		const b = createNoticeStore(db(), { partition: 'b' });
		await a.insertNotice(notice('same-id'));
		expect(await b.getNotice('same-id')).toBeNull();
		await a.upsertSubscription(device('s1', 'https://push.example/x'));
		await b.upsertSubscription(device('s2', 'https://push.example/x'));
		expect((await a.getSubscription('s1'))?.id).toBe('s1');
		expect(await a.getSubscription('s2')).toBeNull();
		expect((await b.listSubscriptions(ADA)).map((s) => s.id)).toEqual(['s2']);
	});

	it('refuses an empty or non-string partition', () => {
		expect(() => createNoticeStore(db(), { partition: '' })).toThrow(TypeError);
	});
});

/** The names of every index a query plan reads. */
function indexesOf(plan: unknown): string[] {
	if (typeof plan !== 'object' || plan === null) return [];
	return Object.entries(plan).flatMap(([key, value]) =>
		key === 'indexName' && typeof value === 'string'
			? [value]
			: indexesOf(value),
	);
}

describe('the unread index', () => {
	it('serves the unread list, the count and mark-all from recipientUnread', async () => {
		const store = createNoticeStore(db());
		await syncNoticeStore(db());
		await db().collection('notifyNotices').deleteMany({});
		for (const id of ['a', 'b', 'c']) await store.insertNotice(notice(id));
		const raw = db().collection('notifyNotices');
		const unread = { ...ADA, inApp: true, readAt: null };
		const list = await raw
			.find(unread)
			.sort({ createdAt: -1, seq: -1 })
			.explain('queryPlanner');
		const count = await raw
			.aggregate([{ $match: unread }, { $count: 'n' }])
			.explain('queryPlanner');
		for (const plan of [list, count]) {
			expect(indexesOf(plan)).toContain('recipientUnread');
		}
	});
});
