import { describe, expect, test } from 'bun:test';
import { ADA, at, BOB, notice, pageThrough, type Suite } from './fixtures';

export const describeNoticeListing: Suite = (get) => {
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
			const seen = await pageThrough(get(), { unread: true }, 4);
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
			expect(await pageThrough(get(), {}, 3)).toEqual([c.id, b.id, a.id]);
		});

		test('a cursor that matches no notice returns no rows', async () => {
			await get().insertNotice(notice(ADA));
			expect(
				await get().listNotices(ADA, { first: 5, after: 'no-such-notice' }),
			).toEqual([]);
		});
	});
};
