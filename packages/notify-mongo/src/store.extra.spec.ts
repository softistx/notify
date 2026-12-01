import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import type { Notice, PushSubscriptionRecord } from '@softistx/notify';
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
		const names = (await db().collection('notices').indexes()).map(
			(index) => index.name,
		);
		expect(names).toEqual(
			expect.arrayContaining(['recipientNewestFirst', 'recipientUnread']),
		);
	});
});

describe('the store, beyond the port suite', () => {
	it('puts same-instant notices later-inserted first, across pages', async () => {
		await syncNoticeStore(db());
		const store = createNoticeStore(db());
		await db().collection('notices').deleteMany({});
		for (const id of ['z', 'a', 'm', 'b']) await store.insertNotice(notice(id));
		const page = await store.listNotices(ADA, { first: 2 });
		expect(page.map((n) => n.id)).toEqual(['b', 'm', 'a']);
		const next = await store.listNotices(ADA, { first: 2, after: 'm' });
		expect(next.map((n) => n.id)).toEqual(['a', 'z']);
	});

	it('keeps a type with dots, percents and a dollar as an override', async () => {
		const store = createNoticeStore(db());
		await db().collection('notificationPreferences').deleteMany({});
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

	it('serves the unread list from its partial index', async () => {
		const plan = await db()
			.collection('notices')
			.find({ iss: ADA.iss, sub: ADA.sub, inApp: true, readAt: null })
			.sort({ createdAt: -1, seq: -1 })
			.explain();
		expect(JSON.stringify(plan)).toContain('recipientUnread');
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
