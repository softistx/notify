import { beforeEach, describe, expect, test } from 'bun:test';
import type { NoticeStore } from '../ports';
import type { Notice, PushSubscriptionRecord, Recipient } from '../types';

const ADA: Recipient = { iss: 'https://id.example', sub: 'ada' };
const BOB: Recipient = { iss: 'https://id.example', sub: 'bob' };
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

/**
 * The contract every `NoticeStore` keeps. Call it from a spec file with a
 * factory that returns a clean store each time (an adapter clears its
 * collections or opens a fresh partition).
 */
export function describeNoticeStore(
	name: string,
	makeStore: () => NoticeStore | Promise<NoticeStore>,
): void {
	describe(`NoticeStore: ${name}`, () => {
		let store: NoticeStore;
		beforeEach(async () => {
			store = await makeStore();
		});

		describe('notices', () => {
			test('an absent notice is null', async () => {
				expect(await store.getNotice('missing')).toBeNull();
			});

			test('a stored notice is read back whole', async () => {
				const one = notice(ADA, { ref: 'doc-1', data: { by: 'bob' } });
				await store.insertNotice(one);
				expect(await store.getNotice(one.id)).toEqual(one);
			});

			test('lists newest first, for one recipient, in-app only', async () => {
				const first = notice(ADA);
				const second = notice(ADA);
				const hidden = notice(ADA, { inApp: false });
				const other = notice(BOB);
				for (const n of [first, second, hidden, other])
					await store.insertNotice(n);
				const rows = await store.listNotices(ADA, { first: 10 });
				expect(rows.map((n) => n.id)).toEqual([second.id, first.id]);
			});

			test('returns one row past the page so the caller sees a next page', async () => {
				const a = notice(ADA);
				const b = notice(ADA);
				const c = notice(ADA);
				for (const n of [a, b, c]) await store.insertNotice(n);
				const page = await store.listNotices(ADA, { first: 2 });
				expect(page.map((n) => n.id)).toEqual([c.id, b.id, a.id]);
			});

			test('continues after a cursor and filters unread', async () => {
				const a = notice(ADA);
				const b = notice(ADA);
				const c = notice(ADA);
				for (const n of [a, b, c]) await store.insertNotice(n);
				await store.markRead(ADA, [b.id], at(100));
				const next = await store.listNotices(ADA, { first: 5, after: c.id });
				expect(next.map((n) => n.id)).toEqual([b.id, a.id]);
				const unread = await store.listNotices(ADA, { first: 5, unread: true });
				expect(unread.map((n) => n.id)).toEqual([c.id, a.id]);
			});

			test('counts unread in-app notices only', async () => {
				await store.insertNotice(notice(ADA));
				await store.insertNotice(notice(ADA, { inApp: false }));
				await store.insertNotice(notice(BOB));
				expect(await store.countUnread(ADA)).toBe(1);
			});

			test("marks given ids read, only the recipient's, once", async () => {
				const mine = notice(ADA);
				const theirs = notice(BOB);
				await store.insertNotice(mine);
				await store.insertNotice(theirs);
				expect(await store.markRead(ADA, [mine.id, theirs.id], at(50))).toBe(1);
				expect((await store.getNotice(mine.id))?.readAt).toEqual(at(50));
				expect((await store.getNotice(theirs.id))?.readAt).toBeNull();
				expect(await store.markRead(ADA, [mine.id], at(60))).toBe(0);
				expect((await store.getNotice(mine.id))?.readAt).toEqual(at(50));
			});

			test('marks every unread one read with "all"', async () => {
				await store.insertNotice(notice(ADA));
				await store.insertNotice(notice(ADA));
				await store.insertNotice(notice(BOB));
				expect(await store.markRead(ADA, 'all', at(70))).toBe(2);
				expect(await store.countUnread(ADA)).toBe(0);
				expect(await store.countUnread(BOB)).toBe(1);
			});
		});

		describe('preferences', () => {
			test('none stored is null', async () => {
				expect(await store.getPreferences(ADA)).toBeNull();
			});

			test('stores overrides, replaces one and clears it with null', async () => {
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
				await store.setOverrides(ADA, [
					{ type: 'comment', channel: 'mail', value: true },
				]);
				expect((await store.getPreferences(ADA))?.showPreviews).toBe(false);
				await store.setShowPreviews(ADA, true);
				expect((await store.getPreferences(ADA))?.showPreviews).toBe(true);
			});

			test('seenUpTo only moves forward', async () => {
				await store.advanceSeenUpTo(ADA, at(10));
				await store.advanceSeenUpTo(ADA, at(5));
				expect((await store.getPreferences(ADA))?.seenUpTo).toEqual(at(10));
				await store.advanceSeenUpTo(ADA, at(20));
				expect((await store.getPreferences(ADA))?.seenUpTo).toEqual(at(20));
			});
		});

		describe('push subscriptions', () => {
			test('an absent subscription is null', async () => {
				expect(await store.getSubscription('missing')).toBeNull();
				expect(
					await store.findSubscriptionByEndpoint('https://none.example'),
				).toBeNull();
			});

			test('finds by id and by endpoint, whoever owns it', async () => {
				const one = subscription(ADA);
				await store.insertSubscription(one);
				expect(await store.getSubscription(one.id)).toEqual(one);
				expect(await store.findSubscriptionByEndpoint(one.endpoint)).toEqual(
					one,
				);
			});

			test("lists a recipient's subscriptions oldest first", async () => {
				const first = subscription(ADA);
				const second = subscription(ADA);
				await store.insertSubscription(second);
				await store.insertSubscription(first);
				await store.insertSubscription(subscription(BOB));
				expect((await store.listSubscriptions(ADA)).map((s) => s.id)).toEqual([
					first.id,
					second.id,
				]);
			});

			test('deletes by id and by endpoint, answering whether one went', async () => {
				const one = subscription(ADA);
				const two = subscription(ADA);
				await store.insertSubscription(one);
				await store.insertSubscription(two);
				expect(await store.deleteSubscription(one.id)).toBe(true);
				expect(await store.deleteSubscription(one.id)).toBe(false);
				expect(
					await store.deleteSubscriptionByEndpoint(BOB, two.endpoint),
				).toBe(false);
				expect(
					await store.deleteSubscriptionByEndpoint(ADA, two.endpoint),
				).toBe(true);
				expect(await store.listSubscriptions(ADA)).toEqual([]);
			});

			test('records the last success', async () => {
				const one = subscription(ADA);
				await store.insertSubscription(one);
				await store.markSubscriptionSuccess(one.id, at(90));
				expect((await store.getSubscription(one.id))?.lastSuccessAt).toEqual(
					at(90),
				);
			});
		});
	});
}
