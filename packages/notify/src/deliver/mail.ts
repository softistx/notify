import type { Contact, Mailer } from '../ports';
import { isAppPath } from '../preview';
import type { Notice } from '../types';
import {
	type DeliveryContext,
	type DeliveryOutcome,
	isAllowed,
	load,
	renderFor,
	skipped,
} from './context';
import { escapeHtml } from './escape';

/**
 * Mails the notice to the verified address. The link is the rendered `href`
 * (an app path) resolved against `baseUrl`. A `MailRefused` is final; any other
 * failure throws, to be retried.
 */
export async function deliverMail(
	context: DeliveryContext,
	noticeId: string,
): Promise<DeliveryOutcome> {
	const { mail, baseUrl } = context;
	if (!mail || !baseUrl) return skipped('mail-unavailable');
	const loaded = await load(context, noticeId);
	if (!loaded) return skipped('notice-not-found');
	const { notice, contact, preview, on } = loaded;
	if (notice.mailHold === 'group') return skipped('window-held');
	if (notice.mailHold) return skipped('digest-held');
	if (!contact?.canReceive) return skipped('recipient-unreachable');
	if (!on('mail')) return skipped('channel-off');
	if (!(await isAllowed(context, notice, 'mail'))) {
		return skipped('channel-gated');
	}
	if (!contact.email) return skipped('no-verified-email');
	return mailNotice(context, {
		notice,
		contact,
		to: contact.email,
		preview,
		key: `notice-${notice.id}`,
	});
}

/** One notice as one mail, to an address already checked. Also the mail of a window that holds one notice. */
export async function mailNotice(
	context: DeliveryContext,
	options: {
		readonly notice: Notice;
		readonly contact: Contact;
		readonly to: string;
		readonly preview: boolean;
		readonly key: string;
	},
): Promise<DeliveryOutcome> {
	const { mail, baseUrl } = context;
	if (!mail || !baseUrl) return skipped('mail-unavailable');
	const { notice, contact, to, preview, key } = options;
	const view = await renderFor(context, notice, contact, 'mail', preview);
	if (!isAppPath(view.href))
		return { status: 'refused', reason: 'invalid-url' };
	const link = new URL(view.href, baseUrl).href;
	const text = view.body ? `${view.body}\n\n${link}` : link;
	const html = `<p>${view.body ? `${escapeHtml(view.body)}</p><p>` : ''}<a href="${escapeHtml(link)}">${escapeHtml(link)}</a></p>`;
	return send(mail, to, key, { subject: view.title, text, html });
}

export async function send(
	mail: Mailer,
	to: string,
	key: string,
	message: { subject: string; text: string; html: string },
): Promise<DeliveryOutcome> {
	try {
		await mail.send({ to, ...message, idempotencyKey: key });
		return { status: 'sent' };
	} catch (error) {
		// A refused message will never be accepted; anything else is retried.
		if (error instanceof Error && error.name === 'MailRefused') {
			return { status: 'refused', reason: error.message };
		}
		throw error;
	}
}
