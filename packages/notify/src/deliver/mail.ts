import { isAppPath } from '../preview';
import {
	type DeliveryContext,
	type DeliveryOutcome,
	isAllowed,
	load,
	renderFor,
	skipped,
} from './context';

const escapeHtml = (text: string): string =>
	text
		.replaceAll('&', '&amp;')
		.replaceAll('<', '&lt;')
		.replaceAll('>', '&gt;')
		.replaceAll('"', '&quot;');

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
	if (!contact?.canReceive) return skipped('recipient-unreachable');
	if (!on('mail')) return skipped('channel-off');
	if (!(await isAllowed(context, notice, 'mail'))) {
		return skipped('channel-gated');
	}
	if (!contact.email) return skipped('no-verified-email');
	const view = await renderFor(context, notice, contact, 'mail', preview);
	if (!isAppPath(view.href))
		return { status: 'refused', reason: 'invalid-url' };
	const link = new URL(view.href, baseUrl).href;
	const text = view.body ? `${view.body}\n\n${link}` : link;
	const html = `<p>${view.body ? `${escapeHtml(view.body)}</p><p>` : ''}<a href="${escapeHtml(link)}">${escapeHtml(link)}</a></p>`;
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
