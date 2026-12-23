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

		test('a held push is claimed once, by one lead, and read back', async () => {
			const store = get();
			const [a, b] = [
				notice(ADA, { pushHold: 'quiet', pushedWith: null }),
				notice(ADA, { pushHold: 'quiet', pushedWith: null }),
			];
			const read = notice(ADA, { pushHold: 'quiet', pushedWith: null });
			const other = notice(BOB, { pushHold: 'quiet', pushedWith: null });
			const grouped = notice(ADA, {
				type: 'mention',
				pushHold: 'group',
				pushedWith: null,
			});
			for (const n of [a, b, read, other, grouped]) await store.insertNotice(n);
			await store.markRead(ADA, [read.id], at(900));
			const first = await store.claimHeldPush(ADA, {
				hold: 'quiet',
				leadId: a.id,
			});
			expect(first).toBe(2);
			expect(
				await store.claimHeldPush(ADA, { hold: 'quiet', leadId: b.id }),
			).toBe(0);
			expect((await store.listPushedWith(ADA, a.id)).map((n) => n.id)).toEqual([
				a.id,
				b.id,
			]);
			expect(await store.listPushedWith(ADA, b.id)).toEqual([]);
			expect(await store.listPushedWith(BOB, a.id)).toEqual([]);
			expect(
				await store.claimHeldPush(BOB, { hold: 'quiet', leadId: other.id }),
			).toBe(1);
		});

		test('a group claim is limited to its type', async () => {
			const store = get();
			const mention = notice(ADA, {
				type: 'mention',
				pushHold: 'group',
				pushedWith: null,
			});
			const comment = notice(ADA, {
				type: 'comment',
				pushHold: 'group',
				pushedWith: null,
			});
			await store.insertNotice(mention);
			await store.insertNotice(comment);
			expect(
				await store.claimHeldPush(ADA, {
					hold: 'group',
					type: 'mention',
					leadId: mention.id,
				}),
			).toBe(1);
			expect(
				(await store.listPushedWith(ADA, mention.id)).map((n) => n.id),
			).toEqual([mention.id]);
			expect(
				await store.claimHeldPush(ADA, { hold: 'quiet', leadId: 'x' }),
			).toBe(0);
		});

		test('claims the digest-held mails once, read or not, before the digest time', async () => {
			const store = get();
			const held = () => notice(ADA, { mailHold: 'digest', mailedWith: null });
			const a = held();
			const b = held();
			const read = held();
			const later = notice(ADA, {
				mailHold: 'digest',
				mailedWith: null,
				createdAt: at(5000),
			});
			const plain = notice(ADA);
			const other = notice(BOB, { mailHold: 'digest', mailedWith: null });
			for (const n of [a, b, read, later, plain, other]) {
				await store.insertNotice(n);
			}
			await store.markRead(ADA, [read.id], at(900));
			const before = at(1000);
			expect(await store.claimMailDigest(ADA, { leadKey: 'k1', before })).toBe(
				3,
			);
			expect(await store.claimMailDigest(ADA, { leadKey: 'k2', before })).toBe(
				0,
			);
			expect((await store.listMailedWith(ADA, 'k1')).map((n) => n.id)).toEqual([
				a.id,
				b.id,
				read.id,
			]);
			expect(await store.listMailedWith(ADA, 'k2')).toEqual([]);
			expect(await store.listMailedWith(BOB, 'k1')).toEqual([]);
			expect(
				await store.claimMailDigest(ADA, { leadKey: 'k3', before: at(9000) }),
			).toBe(1);
			expect((await store.getNotice(later.id))?.mailedWith).toBe('k3');
			expect((await store.getNotice(plain.id))?.mailedWith ?? null).toBeNull();
			expect(
				await store.claimMailDigest(BOB, { leadKey: 'k1', before: at(9000) }),
			).toBe(1);
		});

		test('claims the window-held mails once, read or not, apart from the digest ones', async () => {
			const store = get();
			const held = (over = {}) =>
				notice(ADA, { mailHold: 'group', mailedWith: null, ...over });
			expect(await store.findHeldMail(ADA)).toBeNull();
			const later = held({ createdAt: at(5000) });
			const first = held({ createdAt: at(10) });
			const second = held({ createdAt: at(10) });
			const digest = notice(ADA, { mailHold: 'digest', mailedWith: null });
			const other = notice(BOB, { mailHold: 'group', mailedWith: null });
			for (const n of [later, first, second, digest, notice(ADA), other]) {
				await store.insertNotice(n);
			}
			await store.markRead(ADA, [first.id], at(900));
			// The oldest, read or not; the first inserted of two made at once.
			expect((await store.findHeldMail(ADA))?.id).toBe(first.id);
			expect(await store.claimHeldMail(ADA, { leadId: 'w1' })).toBe(3);
			expect(await store.claimHeldMail(ADA, { leadId: 'w2' })).toBe(0);
			expect((await store.listMailedWith(ADA, 'w1')).map((n) => n.id)).toEqual([
				first.id,
				second.id,
				later.id,
			]);
			expect(await store.findHeldMail(ADA)).toBeNull();
			expect((await store.getNotice(digest.id))?.mailedWith ?? null).toBeNull();
			expect((await store.findHeldMail(BOB))?.id).toBe(other.id);
		});

		test('a cursor that matches no notice returns no rows', async () => {
			await get().insertNotice(notice(ADA));
			expect(
				await get().listNotices(ADA, { first: 5, after: 'no-such-notice' }),
			).toEqual([]);
		});
	});
};
