import type { Catalogue } from './catalogue';
import { NotifyError } from './errors';
import type {
	Contact,
	Mailer,
	NoticeStore,
	PushSender,
	Recipients,
	Render,
} from './ports';
import { isChannelOn } from './preferences';
import {
	encodePayload,
	isAppPath,
	PUSH_TTL_SECONDS,
	showsPreview,
	tagOf,
	topicOf,
} from './preview';
import type { ChannelId, DeliverJob, Notice, Recipient } from './types';

/** How one delivery ended. `refused` is final; a retryable failure throws. */
export type DeliveryOutcome =
	| { readonly status: 'sent' }
	| { readonly status: 'gone' }
	| { readonly status: 'refused'; readonly reason: string }
	| { readonly status: 'skipped'; readonly reason: string };

export interface DeliveryReport {
	readonly noticeId: string;
	readonly push: readonly DeliveryOutcome[];
	readonly mail: DeliveryOutcome | null;
}

const skipped = (reason: string): DeliveryOutcome => ({
	status: 'skipped',
	reason,
});

const escapeHtml = (text: string): string =>
	text
		.replaceAll('&', '&amp;')
		.replaceAll('<', '&lt;')
		.replaceAll('>', '&gt;')
		.replaceAll('"', '&quot;');

export function createDelivery(options: {
	catalogue: Catalogue;
	store: NoticeStore;
	render: Render;
	recipients: Recipients;
	push: PushSender | undefined;
	mail: Mailer | undefined;
	clock: () => Date;
}) {
	const { catalogue, store, render, recipients, push, mail, clock } = options;

	async function load(noticeId: string) {
		const notice = await store.getNotice(noticeId);
		if (!notice) return null;
		const recipient: Recipient = { iss: notice.iss, sub: notice.sub };
		const [stored, contact] = await Promise.all([
			store.getPreferences(recipient),
			recipients.contact(recipient),
		]);
		const definition = catalogue.types[notice.type];
		if (!definition) return null;
		const preview = showsPreview({
			showPreviews: stored?.showPreviews ?? false,
			sensitive: definition.sensitive ?? false,
		});
		const on = (channel: ChannelId) =>
			isChannelOn(catalogue, stored, notice.type, channel);
		return { notice, recipient, contact, preview, on };
	}

	async function renderFor(
		notice: Notice,
		contact: Contact,
		channel: ChannelId,
		preview: boolean,
	) {
		const view = await render(notice, {
			locale: contact.locale,
			channel,
			preview,
		});
		// A generic notice never carries content, whatever the app rendered.
		return {
			title: view.title,
			body: preview ? view.body : undefined,
			href: view.href,
		};
	}

	async function deliverPush(
		noticeId: string,
		subscriptionId: string,
	): Promise<DeliveryOutcome> {
		if (!push?.available) return skipped('push-unavailable');
		const context = await load(noticeId);
		if (!context) return skipped('notice-not-found');
		const { notice, recipient, contact, preview, on } = context;
		if (!contact?.canReceive) return skipped('recipient-unreachable');
		if (!on('push')) return skipped('channel-off');
		const subscription = await store.getSubscription(subscriptionId);
		if (
			!subscription ||
			subscription.iss !== recipient.iss ||
			subscription.sub !== recipient.sub
		) {
			return skipped('subscription-not-found');
		}
		const view = await renderFor(notice, contact, 'push', preview);
		if (!isAppPath(view.href))
			return { status: 'refused', reason: 'invalid-url' };
		const payload = encodePayload({
			title: view.title,
			...(view.body ? { body: view.body } : {}),
			url: view.href,
			tag: tagOf(notice),
		});
		if (payload === null)
			return { status: 'refused', reason: 'payload-too-large' };
		const outcome = await push.send(
			{
				endpoint: subscription.endpoint,
				keys: subscription.keys,
				expirationTime: subscription.expirationTime,
			},
			payload,
			{
				ttl: PUSH_TTL_SECONDS,
				topic: await topicOf(notice),
				kid: subscription.kid ?? undefined,
			},
		);
		switch (outcome.kind) {
			case 'sent':
				await store.markSubscriptionSuccess(subscription.id, clock());
				return { status: 'sent' };
			case 'gone':
				await store.deleteSubscription(subscription.id);
				return { status: 'gone' };
			case 'refused':
				return { status: 'refused', reason: outcome.reason };
			case 'retryable':
				throw new NotifyError(
					'delivery-retryable',
					'Push delivery failed, retry',
					{
						...(outcome.retryAfterMs !== undefined && {
							retryAfterMs: outcome.retryAfterMs,
						}),
					},
				);
		}
	}

	async function deliverMail(noticeId: string): Promise<DeliveryOutcome> {
		if (!mail) return skipped('mail-unavailable');
		const context = await load(noticeId);
		if (!context) return skipped('notice-not-found');
		const { notice, contact, preview, on } = context;
		if (!contact?.canReceive) return skipped('recipient-unreachable');
		if (!on('mail')) return skipped('channel-off');
		if (!contact.email) return skipped('no-verified-email');
		const view = await renderFor(notice, contact, 'mail', preview);
		const text = view.body ? `${view.body}\n\n${view.href}` : view.href;
		const html = `<p>${view.body ? `${escapeHtml(view.body)}</p><p>` : ''}<a href="${escapeHtml(view.href)}">${escapeHtml(view.href)}</a></p>`;
		try {
			await mail.send({
				to: contact.email,
				subject: view.title,
				text,
				html,
				idempotencyKey: `notice-${notice.id}`,
			});
			return { status: 'sent' };
		} catch (error) {
			// A refused message will never be accepted; anything else is retried.
			if (error instanceof Error && error.name === 'MailRefused') {
				return { status: 'refused', reason: error.message };
			}
			throw error;
		}
	}

	return {
		deliverPush,
		deliverMail,

		/**
		 * Decides the channels from the catalogue, the user's choices and the
		 * recipient's contact, then delivers each. Every delivery is attempted;
		 * a retryable one is rethrown after the others ran.
		 */
		async deliver(job: DeliverJob): Promise<DeliveryReport> {
			const context = await load(job.noticeId);
			const none: DeliveryReport = {
				noticeId: job.noticeId,
				push: [],
				mail: null,
			};
			if (!context?.contact?.canReceive) return none;
			const { notice, recipient, on } = context;
			let retry: unknown;
			const attempt = async (run: () => Promise<DeliveryOutcome>) => {
				try {
					return await run();
				} catch (error) {
					retry ??= error;
					return skipped('retryable');
				}
			};
			const pushed: DeliveryOutcome[] = [];
			if (push?.available && on('push')) {
				for (const subscription of await store.listSubscriptions(recipient)) {
					pushed.push(
						await attempt(() => deliverPush(notice.id, subscription.id)),
					);
				}
			}
			const mailed =
				mail && on('mail') && context.contact.email
					? await attempt(() => deliverMail(notice.id))
					: null;
			if (retry !== undefined) throw retry;
			return { noticeId: notice.id, push: pushed, mail: mailed };
		},
	};
}

export type Delivery = ReturnType<typeof createDelivery>;
