import type {
	ListNoticesQuery,
	NoticeStore,
	Recipients,
	Render,
} from './ports';
import type {
	Notice,
	NoticeConnection,
	Recipient,
	RenderedNotice,
} from './types';

export const MAX_PAGE = 100;
const DEFAULT_PAGE = 20;

export interface ListContext {
	readonly store: NoticeStore;
	readonly render: Render;
	readonly recipients: Recipients;
	/** The locale used when the recipient's contact has none. */
	readonly defaultLocale: string;
}

/** A page size within 1..100; a missing or non-finite one is 20. */
export function pageSize(first: number | undefined): number {
	if (first === undefined || !Number.isFinite(first)) return DEFAULT_PAGE;
	return Math.min(Math.max(Math.trunc(first), 1), MAX_PAGE);
}

/** Words the notices for the in-app centre, in the recipient's locale. */
export async function renderNotices(
	context: ListContext,
	recipient: Recipient,
	notices: readonly Notice[],
): Promise<RenderedNotice[]> {
	const contact = await context.recipients.contact(recipient);
	const locale = contact?.locale ?? context.defaultLocale;
	return Promise.all(
		notices.map(async (notice) => {
			const view = await context.render(notice, {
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

/** One page of the in-app centre, newest first, with its counters. */
export async function listNotices(
	context: ListContext,
	recipient: Recipient,
	query: Omit<ListNoticesQuery, 'first'> & { first?: number },
): Promise<NoticeConnection> {
	const { store } = context;
	const first = pageSize(query.first);
	const [rows, unreadCount, stored] = await Promise.all([
		store.listNotices(recipient, { ...query, first }),
		store.countUnread(recipient),
		store.getPreferences(recipient),
	]);
	const page = rows.slice(0, first);
	return {
		items: await renderNotices(context, recipient, page),
		pageInfo: {
			hasNextPage: rows.length > first,
			endCursor: page.at(-1)?.id ?? null,
		},
		unreadCount,
		seenUpTo: stored?.seenUpTo ?? null,
	};
}
