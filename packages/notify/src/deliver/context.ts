import type { Catalogue } from '../catalogue';
import type {
	Contact,
	Mailer,
	NoticeStore,
	PushSender,
	Recipients,
	Render,
} from '../ports';
import { isChannelOn } from '../preferences';
import { showsPreview } from '../preview';
import type { ChannelId, Notice, Recipient } from '../types';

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

/** What the delivery could not do and did not throw for. */
export interface NotifyWarning {
	/** The push went out, but the store could not record it. */
	readonly code: 'subscription-success-not-recorded';
	readonly noticeId: string;
	readonly subscriptionId: string;
	readonly error: unknown;
}

/** What every delivery step needs; plain functions take it as their first argument. */
export interface DeliveryContext {
	readonly catalogue: Catalogue;
	readonly store: NoticeStore;
	readonly render: Render;
	readonly recipients: Recipients;
	readonly push: PushSender | undefined;
	readonly mail: Mailer | undefined;
	/** The https origin mail links are resolved against. */
	readonly baseUrl: string | undefined;
	readonly clock: () => Date;
	readonly onWarning: ((warning: NotifyWarning) => void) | undefined;
}

export interface LoadedNotice {
	readonly notice: Notice;
	readonly recipient: Recipient;
	readonly contact: Contact | null;
	readonly preview: boolean;
	readonly on: (channel: ChannelId) => boolean;
}

export const skipped = (reason: string): DeliveryOutcome => ({
	status: 'skipped',
	reason,
});

/** The notice, its recipient's choices and contact, read once for a delivery step. */
export async function load(
	context: DeliveryContext,
	noticeId: string,
): Promise<LoadedNotice | null> {
	const { catalogue, store, recipients } = context;
	const notice = await store.getNotice(noticeId);
	if (!notice) return null;
	const definition = catalogue.types[notice.type];
	if (!definition) return null;
	const recipient: Recipient = { iss: notice.iss, sub: notice.sub };
	const [stored, contact] = await Promise.all([
		store.getPreferences(recipient),
		recipients.contact(recipient),
	]);
	const preview = showsPreview({
		showPreviews: stored?.showPreviews ?? false,
		sensitive: definition.sensitive ?? false,
	});
	const on = (channel: ChannelId) =>
		isChannelOn(catalogue, stored, notice.type, channel);
	return { notice, recipient, contact, preview, on };
}

/** The app's words for a channel. A generic notice never carries content, whatever the app rendered. */
export async function renderFor(
	context: DeliveryContext,
	notice: Notice,
	contact: Contact,
	channel: ChannelId,
	preview: boolean,
) {
	const view = await context.render(notice, {
		locale: contact.locale,
		channel,
		preview,
	});
	return {
		title: view.title,
		body: preview ? view.body : undefined,
		href: view.href,
	};
}
