import type { Catalogue } from './catalogue';
import { NotifyError } from './errors';
import { planHold } from './hold';
import { MAX_PAGE } from './list';
import type { Dispatcher, NoticeStore, PushOptions } from './ports';
import { isChannelOn } from './preferences';
import { pushInfo } from './push-state';
import type { Notice, NoticeInput, Recipient } from './types';

export function createNotices(options: {
	catalogue: Catalogue;
	store: NoticeStore;
	dispatcher: Dispatcher;
	push?: PushOptions | undefined;
	clock: () => Date;
	newId: () => string;
}) {
	const { catalogue, store, dispatcher, push, clock, newId } = options;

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
			const held =
				on('push') && pushInfo(push).available
					? planHold({
							now: clock(),
							stored,
							definition: catalogue.types[input.type] ?? {},
						})
					: null;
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
				pushHold: held?.hold ?? null,
				pushedWith: null,
			};
			await store.insertNotice(notice);
			if (held) {
				// Mail and in-app are never held: the notice's own job carries mail
				// now, and a second job carries the push when the hold ends.
				if (on('mail')) {
					await dispatcher.enqueue({ noticeId: notice.id, only: 'mail' });
				}
				await dispatcher.enqueue({
					noticeId: notice.id,
					only: 'push',
					notBefore: held.notBefore,
				});
			} else {
				await dispatcher.enqueue({ noticeId: notice.id });
			}
			return notice;
		},

		/** Returns how many notices changed. */
		async markRead(
			recipient: Recipient,
			ids: readonly string[] | 'all',
		): Promise<number> {
			if (ids !== 'all') {
				if (ids.length > MAX_PAGE) {
					throw new NotifyError(
						'invalid-argument',
						`markRead takes at most ${MAX_PAGE} ids, or 'all'`,
					);
				}
				if (ids.length === 0) return 0;
			}
			return store.markRead(recipient, ids, clock());
		},

		/** The bell was opened: everything up to `upTo` was seen. Moves forward only; a future date counts as now, an invalid one throws `invalid-argument`. */
		async markSeen(recipient: Recipient, upTo: Date): Promise<void> {
			if (!(upTo instanceof Date) || Number.isNaN(upTo.getTime())) {
				throw new NotifyError(
					'invalid-argument',
					'markSeen needs a valid Date',
				);
			}
			// A date in the future would hide every notice to come: clamp it to now.
			const now = clock();
			await store.advanceSeenUpTo(recipient, upTo > now ? now : upTo);
		},
	};
}

export type Notices = ReturnType<typeof createNotices>;
