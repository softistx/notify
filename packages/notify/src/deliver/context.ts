import type { Catalogue } from '../catalogue';
import type {
	AllowChannel,
	Contact,
	GatedChannel,
	Mailer,
	NoticeStore,
	PushOptions,
	Recipients,
	Render,
} from '../ports';
import { isChannelOn } from '../preferences';
import { showPreviewsOf, showsPreview } from '../preview';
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
export type NotifyWarning =
	| {
			/** The push went out, but the store could not record it. */
			readonly code: 'subscription-success-not-recorded';
			readonly noticeId: string;
			readonly subscriptionId: string;
			readonly error: unknown;
	  }
	| {
			/** The subscription was deleted: the sender found its key or shape unusable, or it expired. */
			readonly code: 'subscription-removed';
			readonly noticeId: string;
			readonly subscriptionId: string;
			readonly reason: 'unknown-key' | 'invalid-subscription' | 'expired';
	  }
	| {
			/** The push service or the sender refused the push for good; the subscription is kept. */
			readonly code: 'push-refused';
			readonly noticeId: string;
			readonly subscriptionId: string;
			readonly reason: string;
	  }
	| {
			/** `allowChannel` threw or rejected: the channel was skipped for this notice (fail closed). */
			readonly code: 'channel-gate-failed';
			readonly noticeId: string | null;
			readonly channel: GatedChannel;
			readonly error: unknown;
	  };

/** What every delivery step needs; plain functions take it as their first argument. */
export interface DeliveryContext {
	readonly catalogue: Catalogue;
	readonly store: NoticeStore;
	readonly render: Render;
	readonly recipients: Recipients;
	readonly push: PushOptions | undefined;
	readonly mail: Mailer | undefined;
	/** The https origin mail links are resolved against. */
	readonly baseUrl: string | undefined;
	readonly allowChannel: AllowChannel | undefined;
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

/** Tells the app's hook; a hook that throws is never the delivery's failure. */
export function warn(context: DeliveryContext, warning: NotifyWarning): void {
	try {
		context.onWarning?.(warning);
	} catch {
		// A hook that throws is not the delivery's failure.
	}
}

/**
 * Whether the app's gate lets the notice out on a channel. No gate, or a
 * channel that is not gated: yes. A gate that throws: no, and a warning.
 */
export async function isAllowed(
	context: DeliveryContext,
	notice: Notice,
	channel: GatedChannel,
): Promise<boolean> {
	if (!context.allowChannel) return true;
	return askGate(context.allowChannel, context.onWarning, {
		recipient: { iss: notice.iss, sub: notice.sub },
		type: notice.type,
		channel,
		notice,
	});
}

/** Asks the gate once; a throw or a rejection answers `false` and warns. Shared with the preferences read. */
export async function askGate(
	allowChannel: AllowChannel,
	onWarning: DeliveryContext['onWarning'],
	input: Parameters<AllowChannel>[0],
): Promise<boolean> {
	try {
		return (await allowChannel(input)) === true;
	} catch (error) {
		try {
			onWarning?.({
				code: 'channel-gate-failed',
				noticeId: input.notice?.id ?? null,
				channel: input.channel,
				error,
			});
		} catch {
			// A hook that throws is not the delivery's failure.
		}
		return false;
	}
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
		showPreviews: showPreviewsOf(catalogue, stored),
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
	count?: number,
) {
	const view = await context.render(notice, {
		locale: contact.locale,
		channel,
		preview,
		...(count !== undefined && { count }),
	});
	return {
		title: view.title,
		body: preview ? view.body : undefined,
		href: view.href,
	};
}
