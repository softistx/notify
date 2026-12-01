import { beforeEach, describe, expect, test } from 'bun:test';
import { StoreFailure } from '../errors';
import type { NoticeStore } from '../ports';
import type { Notice, PushSubscriptionRecord, Recipient } from '../types';

const ADA: Recipient = { iss: 'https://id.example', sub: 'ada' };
const BOB: Recipient = { iss: 'https://id.example', sub: 'bob' };
/** Same `sub` as ADA under another issuer: a different person. */
const ADA_ELSEWHERE: Recipient = { iss: 'https://other.example', sub: 'ada' };
const T0 = new Date('2030-01-01T00:00:00Z');
const at = (seconds: number) => new Date(T0.getTime() + seconds * 1000);

let counter = 0;
const notice = (
	recipient: Recipient,
	overrides: Partial<Notice> = {},
): Notice => ({
	id: `n-${++counter}`,
	iss: recipient.iss,
	sub: recipient.sub,
	type: 'comment',
	ref: null,
	data: {},
	inApp: true,
	readAt: null,
	createdAt: at(counter),
	...overrides,
});

const subscription = (
	recipient: Recipient,
	overrides: Partial<PushSubscriptionRecord> = {},
): PushSubscriptionRecord => ({
	id: `s-${++counter}`,
	iss: recipient.iss,
	sub: recipient.sub,
	endpoint: `https://push.example/${counter}`,
	keys: { p256dh: 'fake-p256dh', auth: 'fake-auth' },
	kid: null,
	expirationTime: null,
	createdAt: at(counter),
	lastSuccessAt: null,
	...overrides,
});

type Suite = (get: () => NoticeStore) => void;

const describeNoticeListing: Suite = (get) => {
	describe('notice listing', () => {
		test('an absent notice is null', async () => {
			expect(await get().getNotice('missing')).toBeNull();
		});

		test('a stored notice is read back whole', async () => {
			const one = notice(ADA, { ref: 'doc-1', data: { by: 'bob' } });
			await get().insertNotice(one);
			expect(await get().getNotice(one.id)).toEqual(one);
		});

		test('lists newest first, for one recipient, in-app only', async () => {
			const first = notice(ADA);
			const second = notice(ADA);
			const hidden = notice(ADA, { inApp: false });
			const other = notice(BOB);
			for (const n of [first, second, hidden, other])
				await get().insertNotice(n);
			const rows = await get().listNotices(ADA, { first: 10 });
			expect(rows.map((n) => n.id)).toEqual([second.id, first.id]);
		});

		test('returns one row past the page so the caller sees a next page', async () => {
			const [a, b, c] = [notice(ADA), notice(ADA), notice(ADA)];
			for (const n of [a, b, c]) await get().insertNotice(n);
			const page = await get().listNotices(ADA, { first: 2 });
			expect(page.map((n) => n.id)).toEqual([c.id, b.id, a.id]);
		});

		test('continues after a cursor and filters unread', async () => {
			const [a, b, c] = [notice(ADA), notice(ADA), notice(ADA)];
			for (const n of [a, b, c]) await get().insertNotice(n);
			await get().markRead(ADA, [b.id], at(100));
			const next = await get().listNotices(ADA, { first: 5, after: c.id });
			expect(next.map((n) => n.id)).toEqual([b.id, a.id]);
			const unread = await get().listNotices(ADA, {
				first: 5,
				unread: true,
			});
			expect(unread.map((n) => n.id)).toEqual([c.id, a.id]);
		});

		test('an unread cursor pages through same-instant notices without skipping or repeating', async () => {
			const same = at(700);
			const rows = [1, 2, 3, 4].map(() => notice(ADA, { createdAt: same }));
			for (const n of rows) await get().insertNotice(n);
			await get().markRead(ADA, [rows[2]?.id ?? ''], at(800));
			const seen: string[] = [];
			let after: string | undefined;
			for (let page = 0; page < 4; page += 1) {
				const got = await get().listNotices(ADA, {
					first: 1,
					unread: true,
					...(after !== undefined && { after }),
				});
				const row = got[0];
				if (!row) break;
				seen.push(row.id);
				after = row.id;
			}
			expect(seen).toEqual(
				[rows[3], rows[1], rows[0]].flatMap((n) => (n ? [n.id] : [])),
			);
		});

		test('notices created at the same instant: the later inserted first, and a cursor skips and repeats none', async () => {
			const same = at(500);
			const [a, b, c] = [
				notice(ADA, { createdAt: same }),
				notice(ADA, { createdAt: same }),
				notice(ADA, { createdAt: same }),
			];
			for (const n of [a, b, c]) await get().insertNotice(n);
			const all = await get().listNotices(ADA, { first: 10 });
			expect(all.map((n) => n.id)).toEqual([c.id, b.id, a.id]);
			const seen: string[] = [];
			let after: string | undefined;
			for (let page = 0; page < 3; page += 1) {
				const rows = await get().listNotices(ADA, {
					first: 1,
					...(after !== undefined && { after }),
				});
				const row = rows[0];
				if (!row) break;
				seen.push(row.id);
				after = row.id;
			}
			expect(seen).toEqual([c.id, b.id, a.id]);
		});

		test('a cursor that matches no notice returns no rows', async () => {
			await get().insertNotice(notice(ADA));
			expect(
				await get().listNotices(ADA, { first: 5, after: 'no-such-notice' }),
			).toEqual([]);
		});
	});
};

const describeNoticeState: Suite = (get) => {
	describe('notice state', () => {
		test('counts unread in-app notices only', async () => {
			await get().insertNotice(notice(ADA));
			await get().insertNotice(notice(ADA, { inApp: false }));
			await get().insertNotice(notice(BOB));
			expect(await get().countUnread(ADA)).toBe(1);
		});

		test("marks given ids read, only the recipient's, once", async () => {
			const mine = notice(ADA);
			const theirs = notice(BOB);
			await get().insertNotice(mine);
			await get().insertNotice(theirs);
			expect(await get().markRead(ADA, [mine.id, theirs.id], at(50))).toBe(1);
			expect((await get().getNotice(mine.id))?.readAt).toEqual(at(50));
			expect((await get().getNotice(theirs.id))?.readAt).toBeNull();
			expect(await get().markRead(ADA, [mine.id], at(60))).toBe(0);
			expect((await get().getNotice(mine.id))?.readAt).toEqual(at(50));
		});

		test('marks every unread one read with "all"', async () => {
			await get().insertNotice(notice(ADA));
			await get().insertNotice(notice(ADA));
			await get().insertNotice(notice(BOB));
			expect(await get().markRead(ADA, 'all', at(70))).toBe(2);
			expect(await get().countUnread(ADA)).toBe(0);
			expect(await get().countUnread(BOB)).toBe(1);
		});

		test('a notice kept out of the centre (inApp: false) is never marked read', async () => {
			const hidden = notice(ADA, { inApp: false });
			await get().insertNotice(hidden);
			expect(await get().markRead(ADA, 'all', at(80))).toBe(0);
			expect(await get().markRead(ADA, [hidden.id], at(80))).toBe(0);
			expect((await get().getNotice(hidden.id))?.readAt).toBeNull();
		});
	});
};

const describePreferences: Suite = (get) => {
	describe('preferences', () => {
		test('none stored is null', async () => {
			expect(await get().getPreferences(ADA)).toBeNull();
		});

		test('stores overrides, replaces one and clears it with null', async () => {
			const store = get();
			await store.setOverrides(ADA, [
				{ type: 'comment', channel: 'mail', value: true },
				{ type: 'comment', channel: 'push', value: false },
			]);
			expect((await store.getPreferences(ADA))?.overrides).toEqual({
				comment: { mail: true, push: false },
			});
			await store.setOverrides(ADA, [
				{ type: 'comment', channel: 'mail', value: false },
				{ type: 'comment', channel: 'push', value: null },
			]);
			expect((await store.getPreferences(ADA))?.overrides).toEqual({
				comment: { mail: false },
			});
			expect(await store.getPreferences(BOB)).toBeNull();
		});

		test('previews are off until set', async () => {
			const store = get();
			await store.setOverrides(ADA, [
				{ type: 'comment', channel: 'mail', value: true },
			]);
			expect((await store.getPreferences(ADA))?.showPreviews).toBe(false);
			await store.setShowPreviews(ADA, true);
			expect((await store.getPreferences(ADA))?.showPreviews).toBe(true);
		});

		test('seenUpTo only moves forward', async () => {
			const store = get();
			await store.advanceSeenUpTo(ADA, at(10));
			await store.advanceSeenUpTo(ADA, at(5));
			expect((await store.getPreferences(ADA))?.seenUpTo).toEqual(at(10));
			await store.advanceSeenUpTo(ADA, at(20));
			expect((await store.getPreferences(ADA))?.seenUpTo).toEqual(at(20));
		});

		test('only seenUpTo set: no overrides, previews off', async () => {
			await get().advanceSeenUpTo(ADA, at(10));
			expect(await get().getPreferences(ADA)).toEqual({
				overrides: {},
				showPreviews: false,
				seenUpTo: at(10),
			});
		});

		test('only previews set: no overrides, nothing seen', async () => {
			await get().setShowPreviews(ADA, true);
			expect(await get().getPreferences(ADA)).toEqual({
				overrides: {},
				showPreviews: true,
				seenUpTo: null,
			});
		});
	});
};

const describeSubscriptions: Suite = (get) => {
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

const describeIssuers: Suite = (get) => {
	describe('the same sub under another issuer is another recipient', () => {
		test('notices, preferences and subscriptions stay apart', async () => {
			const store = get();
			const mine = notice(ADA);
			const theirs = notice(ADA_ELSEWHERE);
			await store.insertNotice(mine);
			await store.insertNotice(theirs);
			expect(
				(await store.listNotices(ADA, { first: 5 })).map((n) => n.id),
			).toEqual([mine.id]);
			expect(await store.countUnread(ADA_ELSEWHERE)).toBe(1);
			expect(await store.markRead(ADA, 'all', at(40))).toBe(1);
			expect((await store.getNotice(theirs.id))?.readAt).toBeNull();
			await store.setShowPreviews(ADA, true);
			expect(await store.getPreferences(ADA_ELSEWHERE)).toBeNull();
			const device = subscription(ADA);
			await store.upsertSubscription(device);
			expect(await store.listSubscriptions(ADA_ELSEWHERE)).toEqual([]);
			expect(
				await store.deleteSubscriptionByEndpoint(
					ADA_ELSEWHERE,
					device.endpoint,
				),
			).toBe(false);
		});
	});
};

const describeFailure = (
	get: () => NoticeStore,
	breakStore: (store: NoticeStore) => void | Promise<void>,
): void => {
	describe('a broken store', () => {
		test('throws StoreFailure, it never answers null or empty', async () => {
			const store = get();
			await breakStore(store);
			const calls: Array<() => Promise<unknown>> = [
				() => store.getNotice('n'),
				() => store.insertNotice(notice(ADA)),
				() => store.listNotices(ADA, { first: 5 }),
				() => store.countUnread(ADA),
				() => store.getPreferences(ADA),
				() => store.getSubscription('s'),
				() => store.listSubscriptions(ADA),
				() => store.upsertSubscription(subscription(ADA)),
			];
			for (const call of calls) {
				await expect(call()).rejects.toBeInstanceOf(StoreFailure);
			}
		});
	});
};

export interface NoticeStoreSuiteOptions {
	/**
	 * Makes the store fail from now on (close its connection, point it at a
	 * dead server). The suite then checks every call rejects with
	 * `StoreFailure`. Leave it out when the adapter cannot be broken.
	 */
	readonly breakStore?: (store: NoticeStore) => void | Promise<void>;
}

/**
 * The contract every `NoticeStore` keeps. Call it from a spec file with a
 * factory that returns a clean store each time (an adapter clears its
 * collections or opens a fresh partition).
 */
export function describeNoticeStore(
	name: string,
	makeStore: () => NoticeStore | Promise<NoticeStore>,
	options: NoticeStoreSuiteOptions = {},
): void {
	describe(`NoticeStore: ${name}`, () => {
		let store: NoticeStore;
		beforeEach(async () => {
			store = await makeStore();
		});
		const get = () => store;
		describeNoticeListing(get);
		describeNoticeState(get);
		describePreferences(get);
		describeSubscriptions(get);
		describeIssuers(get);
		if (options.breakStore) describeFailure(get, options.breakStore);
	});
}
