import { describe, expect, test } from 'bun:test';
import { StoreFailure } from '../../errors';
import type { NoticeStore } from '../../ports';
import { ADA, notice, subscription } from './fixtures';

export const describeFailure = (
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
				() => store.setQuietHours(ADA, null),
				() => store.claimHeldPush(ADA, { hold: 'quiet', leadId: 'n' }),
				() => store.listPushedWith(ADA, 'n'),
				() => store.setMailDigest(ADA, null),
				() => store.claimMailDigest(ADA, { leadKey: 'k', before: new Date() }),
				() => store.listMailedWith(ADA, 'k'),
				() => store.findHeldMail(ADA),
				() => store.claimHeldMail(ADA, { leadId: 'n' }),
			];
			for (const call of calls) {
				await expect(call()).rejects.toBeInstanceOf(StoreFailure);
			}
		});
	});
};
