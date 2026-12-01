import type { Catalogue } from './catalogue';
import { NotifyError } from './errors';
import type { Dispatcher, NoticeStore } from './ports';
import { isChannelOn } from './preferences';
import type { Notice, NoticeInput, Recipient } from './types';

export function createNotices(options: {
	catalogue: Catalogue;
	store: NoticeStore;
	dispatcher: Dispatcher;
	clock: () => Date;
	newId: () => string;
}) {
	const { catalogue, store, dispatcher, clock, newId } = options;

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
