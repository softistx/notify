import { describe, expect, test } from 'bun:test';
import { NotifyError } from './errors';
import { ADA, BOB, makeNotify } from './notify.fixtures';

describe('notify', () => {
	test('stores the notice then enqueues its id', async () => {
		const { notify, store, dispatcher } = makeNotify();
		const notice = await notify.notify(ADA, {
			type: 'comment',
			ref: 'doc-1',
			data: { text: 'hi' },
		});
		expect(notice?.ref).toBe('doc-1');
		expect(await store.getNotice(notice?.id ?? '')).toEqual(notice);
		expect(dispatcher.jobs).toEqual([{ noticeId: notice?.id ?? '' }]);
	});

	test('refuses an unknown type', async () => {
		const { notify } = makeNotify();
		const error = await notify
			.notify(ADA, { type: 'nope' })
			.catch((e: unknown) => e);
		expect(error).toBeInstanceOf(NotifyError);
		expect((error as NotifyError).code).toBe('unknown-type');
	});

	test('records nothing when the user turned every channel off', async () => {
		const { notify, dispatcher } = makeNotify();
		await notify.preferences.update(ADA, {
			value: { comment: { inApp: false, push: false, mail: false } },
		});
		expect(await notify.notify(ADA, { type: 'comment' })).toBeNull();
		expect(dispatcher.jobs).toEqual([]);
	});

	test('keeps a notice out of the centre when in-app is off but push is on', async () => {
		const { notify } = makeNotify();
		await notify.preferences.update(ADA, {
			value: { comment: { inApp: false } },
		});
		await notify.notify(ADA, { type: 'comment' });
		expect((await notify.notices.list(ADA, { first: 10 })).items).toEqual([]);
	});
});

describe('notices.list', () => {
	test('renders in-app with the full preview, newest first, with the unread count', async () => {
		const { notify } = makeNotify();
		await notify.notify(ADA, {
			type: 'comment',
			ref: 'a',
			data: { text: 'one' },
		});
		await notify.notify(ADA, {
			type: 'invoice',
			ref: 'b',
			data: { text: 'two' },
		});
		await notify.notify(BOB, { type: 'comment', ref: 'c' });
		const page = await notify.notices.list(ADA, { first: 10 });
		expect(page.items.map((n) => [n.type, n.title, n.body, n.href])).toEqual([
			['invoice', 'New invoice', 'two', '/n/b'],
			['comment', 'New comment', 'one', '/n/a'],
		]);
		expect(page.unreadCount).toBe(2);
		expect(page.seenUpTo).toBeNull();
		expect(page.pageInfo).toEqual({
			hasNextPage: false,
			endCursor: page.items[1]?.id ?? null,
		});
	});

	test('pages with a cursor', async () => {
		const { notify } = makeNotify();
		for (const ref of ['a', 'b', 'c'])
			await notify.notify(ADA, { type: 'comment', ref });
		const first = await notify.notices.list(ADA, { first: 2 });
		expect(first.items.map((n) => n.href)).toEqual(['/n/c', '/n/b']);
		expect(first.pageInfo.hasNextPage).toBe(true);
		const second = await notify.notices.list(ADA, {
			first: 2,
			after: first.pageInfo.endCursor ?? '',
		});
		expect(second.items.map((n) => n.href)).toEqual(['/n/a']);
		expect(second.pageInfo.hasNextPage).toBe(false);
	});
});

describe('read state', () => {
	test('markRead by ids lowers the unread count; "all" clears it', async () => {
		const { notify } = makeNotify();
		const a = await notify.notify(ADA, { type: 'comment', ref: 'a' });
		await notify.notify(ADA, { type: 'comment', ref: 'b' });
		await notify.notify(ADA, { type: 'comment', ref: 'c' });
		expect(await notify.markRead(ADA, [a?.id ?? ''])).toBe(1);
		expect((await notify.notices.list(ADA, { first: 5 })).unreadCount).toBe(2);
		expect(await notify.markRead(ADA, 'all')).toBe(2);
		const page = await notify.notices.list(ADA, { first: 5 });
		expect(page.unreadCount).toBe(0);
		expect(page.items.every((n) => n.readAt !== null)).toBe(true);
	});

	test('markRead with no ids does nothing', async () => {
		const { notify } = makeNotify();
		await notify.notify(ADA, { type: 'comment' });
		expect(await notify.markRead(ADA, [])).toBe(0);
	});

	test('unread filter lists only unread', async () => {
		const { notify } = makeNotify();
		const a = await notify.notify(ADA, { type: 'comment', ref: 'a' });
		await notify.notify(ADA, { type: 'comment', ref: 'b' });
		await notify.markRead(ADA, [a?.id ?? '']);
		const page = await notify.notices.list(ADA, { first: 5, unread: true });
		expect(page.items.map((n) => n.href)).toEqual(['/n/b']);
	});

	test('markSeen moves seenUpTo forward only, and does not read notices', async () => {
		const { notify } = makeNotify();
		await notify.notify(ADA, { type: 'comment' });
		await notify.markSeen(ADA, new Date('2031-01-01T00:00:10Z'));
		await notify.markSeen(ADA, new Date('2031-01-01T00:00:05Z'));
		const page = await notify.notices.list(ADA, { first: 5 });
		expect(page.seenUpTo).toEqual(new Date('2031-01-01T00:00:10Z'));
		expect(page.unreadCount).toBe(1);
	});
});
