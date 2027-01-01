import { describe, expect, test } from 'bun:test';
import type { Db } from '@softistx/sql';
import { testDatabases } from '../test/database';
import { ADA, at } from '../test/fixtures';
import { useStores } from '../test/stores';
import { createNoticeStore } from './store';

const databases = await testDatabases();

/** Enough rows of many recipients for the planner to have a choice. */
async function seed(db: Db): Promise<void> {
	await db.query(`insert into notify_notices (partition, id, iss, sub, type,
			data, in_app, created_at)
		select '', 'n' || i, 'https://id.example', 'user' || (i % 50), 'comment',
			'{}', true, timestamptz '2030-01-01' + i * interval '1 second'
		from generate_series(1, 2000) i`);
	await db.query(`insert into notify_push_subscriptions (partition,
			endpoint_key, id, iss, sub, endpoint, p256dh, auth, created_at)
		select '', 'k' || i, 's' || i, 'https://id.example', 'user' || (i % 50),
			'https://push.example/' || i, 'p', 'a', timestamptz '2030-01-01'
		from generate_series(1, 2000) i`);
	await db.query('analyze');
}

interface Sent {
	readonly text: string;
	readonly params: readonly unknown[];
}

describe.skipIf(!databases.available)('PostgreSQL, query plans', () => {
	const stores = useStores(databases.useTestDb());

	/**
	 * The plan of what one store call sends, with sequential scans priced out:
	 * an empty table would otherwise always be read whole.
	 */
	async function planOf(
		call: (store: ReturnType<typeof createNoticeStore>) => Promise<unknown>,
	): Promise<string> {
		await stores.fresh();
		const db = stores.db();
		await seed(db);
		const sent: Sent[] = [];
		await call(
			createNoticeStore({
				...db,
				query: async <T>(text: string, params: readonly unknown[] = []) => {
					sent.push({ text, params });
					return db.query<T>(text, params);
				},
			}),
		);
		const [query] = sent;
		if (query === undefined) throw new Error('nothing was sent');
		const rows = await db.transaction(async (tx) => {
			await tx.query('set local enable_seqscan = off');
			return tx.query(`explain ${query.text}`, query.params);
		});
		return rows.map((row) => row['QUERY PLAN']).join('\n');
	}

	const lead = { leadId: 'n' };

	test.each([
		['notify_notices_centre', 'listNotices'],
		['notify_notices_unread', 'countUnread'],
		['notify_notices_unread', 'markRead'],
		['notify_notices_held_push', 'claimHeldPush'],
		['notify_notices_pushed_with', 'listPushedWith'],
		['notify_notices_held_mail', 'findHeldMail'],
		['notify_notices_held_mail', 'claimHeldMail'],
		['notify_notices_mailed_with', 'listMailedWith'],
		['notify_push_subscriptions_recipient', 'listSubscriptions'],
		['notify_push_subscriptions_pkey', 'findSubscriptionByEndpoint'],
		['notify_notices_pkey', 'getNotice'],
	] as const)('%s serves %s', async (index, method) => {
		const plan = await planOf((store) =>
			({
				listNotices: () => store.listNotices(ADA, { first: 5 }),
				countUnread: () => store.countUnread(ADA),
				markRead: () => store.markRead(ADA, 'all', at(0)),
				claimHeldPush: () =>
					store.claimHeldPush(ADA, { hold: 'quiet', ...lead }),
				listPushedWith: () => store.listPushedWith(ADA, 'n'),
				findHeldMail: () => store.findHeldMail(ADA),
				claimHeldMail: () => store.claimHeldMail(ADA, lead),
				listMailedWith: () => store.listMailedWith(ADA, 'k'),
				listSubscriptions: () => store.listSubscriptions(ADA),
				findSubscriptionByEndpoint: () =>
					store.findSubscriptionByEndpoint('https://push.example/1'),
				getNotice: () => store.getNotice('n'),
			})[method](),
		);
		expect(plan).toContain(index);
	});
});
