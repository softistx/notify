import { describe, expect, test } from 'bun:test';
import {
	ADA,
	ADA_ELSEWHERE,
	at,
	BOB,
	notice,
	type Suite,
	subscription,
} from './fixtures';

export const describeNoticeState: Suite = (get) => {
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

export const describeIssuers: Suite = (get) => {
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
