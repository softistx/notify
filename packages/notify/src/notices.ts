import type { Catalogue } from './catalogue';
import { NotifyError } from './errors';
import type { Dispatcher, NoticeStore, Recipients, Render } from './ports';
import { isChannelOn } from './preferences';
import type {
	Notice,
	NoticeConnection,
	NoticeInput,
	Recipient,
	RenderedNotice,
} from './types';

const MAX_PAGE = 100;

export function createNotices(options: {
	catalogue: Catalogue;
	store: NoticeStore;
	dispatcher: Dispatcher;
	render: Render;
	recipients: Recipients;
	clock: () => Date;
	newId: () => string;
}) {
	const { catalogue, store, dispatcher, render, recipients, clock, newId } =
		options;

	async function rendered(
		recipient: Recipient,
		notices: readonly Notice[],
	): Promise<RenderedNotice[]> {
		const locale = (await recipients.contact(recipient))?.locale ?? 'en';
		return Promise.all(
			notices.map(async (notice) => {
				const view = await render(notice, {
					locale,
					channel: 'inApp',
					preview: true,
				});
				return {
					id: notice.id,
					type: notice.type,
					title: view.title,
					...(view.body ? { body: view.body } : {}),
					href: view.href,
					createdAt: notice.createdAt,
					readAt: notice.readAt,
				};
			}),
		);
	}

	return {
		/** Stores the notice, then hands its delivery to the dispatcher. `null` when the user turned every channel off. */
		async notify(
			recipient: Recipient,
			input: NoticeInput,
		): Promise<Notice | null> {
			if (!catalogue.types[input.type]) {
				throw new NotifyError('unknown-type', `Unknown type "${input.type}"`);
			}
			const stored = await store.getPreferences(recipient);
			const on = (channel: 'inApp' | 'push' | 'mail') =>
				isChannelOn(catalogue, stored, input.type, channel);
			if (!on('inApp') && !on('push') && !on('mail')) return null;
			const notice: Notice = {
				id: newId(),
				iss: recipient.iss,
				sub: recipient.sub,
				type: input.type,
				ref: input.ref ?? null,
				data: input.data ?? {},
				inApp: on('inApp'),
				readAt: null,
				createdAt: clock(),
			};
			await store.insertNotice(notice);
			await dispatcher.enqueue({ noticeId: notice.id });
			return notice;
		},

		async list(
			recipient: Recipient,
			query: { first: number; after?: string; unread?: boolean },
		): Promise<NoticeConnection> {
			const first = Math.min(Math.max(Math.trunc(query.first), 1), MAX_PAGE);
			const [rows, unreadCount, stored] = await Promise.all([
				store.listNotices(recipient, { ...query, first }),
				store.countUnread(recipient),
				store.getPreferences(recipient),
			]);
			const page = rows.slice(0, first);
			return {
				items: await rendered(recipient, page),
				pageInfo: {
					hasNextPage: rows.length > first,
					endCursor: page.at(-1)?.id ?? null,
				},
				unreadCount,
				seenUpTo: stored?.seenUpTo ?? null,
			};
		},

		/** Returns how many notices changed. */
		markRead(
			recipient: Recipient,
			ids: readonly string[] | 'all',
		): Promise<number> {
			if (ids !== 'all' && ids.length === 0) return Promise.resolve(0);
			return store.markRead(recipient, ids, clock());
		},

		/** The bell was opened: everything up to `upTo` was seen. Moves forward only. */
		markSeen(recipient: Recipient, upTo: Date): Promise<void> {
			return store.advanceSeenUpTo(recipient, upTo);
		},
	};
}

export type Notices = ReturnType<typeof createNotices>;
