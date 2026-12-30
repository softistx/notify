import type { Catalogue } from './catalogue';
import { digestKey, nextDigest } from './digest-time';
import { NotifyError } from './errors';
import { planHold } from './hold';
import { MAX_PAGE } from './list';
import type { Dispatcher, NoticeStore, PushOptions } from './ports';
import { isChannelOn } from './preferences';
import { pushInfo } from './push-state';
import type { DeliverJob, Notice, NoticeInput, Recipient } from './types';

/** Tries every job, so one that fails does not drop the others, then throws `enqueue-failed` with those that did. */
async function enqueueAll(
	dispatcher: Dispatcher,
	jobs: readonly DeliverJob[],
): Promise<void> {
	const results = await Promise.allSettled(
		jobs.map(async (job) => dispatcher.enqueue(job)),
	);
	const failedJobs = jobs.filter((_, i) => results[i]?.status === 'rejected');
	if (failedJobs.length === 0) return;
	const errors = results.flatMap((result) =>
		result.status === 'rejected' ? [result.reason] : [],
	);
	throw new NotifyError(
		'enqueue-failed',
		`The notice is stored, but ${failedJobs.length} of its ${jobs.length} delivery jobs could not be enqueued; enqueue error.failedJobs again, do not call notify() again`,
		{
			cause: errors.length === 1 ? errors[0] : new AggregateError(errors),
			failedJobs,
		},
	);
}

export function createNotices(options: {
	catalogue: Catalogue;
	store: NoticeStore;
	dispatcher: Dispatcher;
	push?: PushOptions | undefined;
	/** Whether the service can mail at all (a mailer and a base URL). */
	mail?: boolean;
	clock: () => Date;
	newId: () => string;
}) {
	const { catalogue, store, dispatcher, push, clock, newId } = options;
	const canMail = options.mail ?? false;

	return {
		/** Stores the notice, then hands its delivery to the dispatcher. `null` when the user turned every channel off. Throws `enqueue-failed`, with `failedJobs`, when the notice is stored but a job was not enqueued. */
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
			const definition = catalogue.types[input.type] ?? {};
			const held =
				on('push') && pushInfo(push).available
					? planHold({
							now: clock(),
							stored,
							definition,
						})
					: null;
			// A digest recipient's mail waits for the digest, unless the type is urgent.
			const digest =
				canMail &&
				on('mail') &&
				stored?.mailDigest &&
				!definition.mail?.immediate
					? stored.mailDigest
					: null;
			// Otherwise a type with a mail window holds it until the window closes.
			const window =
				canMail && on('mail') && !digest
					? definition.mail?.groupWithinMs
					: undefined;
			const mailHold = digest
				? 'digest'
				: window !== undefined
					? 'group'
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
				...(mailHold && { mailHold, mailedWith: null }),
			};
			await store.insertNotice(notice);
			const jobs: DeliverJob[] = [];
			if (held) {
				// Mail and in-app are never held: the notice's own job carries mail
				// now, and a second job carries the push when the hold ends.
				if (on('mail') && !mailHold) {
					jobs.push({ noticeId: notice.id, only: 'mail' });
				}
				jobs.push({
					noticeId: notice.id,
					only: 'push',
					notBefore: held.notBefore,
				});
			} else {
				jobs.push({ noticeId: notice.id });
			}
			if (window !== undefined) {
				// Every held notice schedules its own close; only the one the window
				// is due for sends, so a lost job is taken over by the next one.
				jobs.push({
					noticeId: notice.id,
					only: 'mail-window',
					notBefore: notice.createdAt.getTime() + window,
				});
			}
			if (digest) {
				// One job per recipient, day and digest time: the id is idempotent, so
				// the notices of a day schedule the same digest.
				const next = nextDigest(notice.createdAt, digest);
				jobs.push({
					noticeId: notice.id,
					only: 'digest',
					notBefore: next.at,
					digest: {
						iss: recipient.iss,
						sub: recipient.sub,
						key: await digestKey(recipient, next.date, digest),
						at: next.at,
					},
				});
			}
			await enqueueAll(dispatcher, jobs);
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
