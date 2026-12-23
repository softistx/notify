import type { Contact } from '../ports';
import { isChannelOn } from '../preferences';
import { isAppPath, showPreviewsOf, showsPreview } from '../preview';
import type { Notice, StoredPreferences } from '../types';
import {
	type DeliveryContext,
	type DeliveryOutcome,
	isAllowed,
	renderFor,
	skipped,
} from './context';
import { escapeHtml } from './escape';
import { send } from './mail';

/** The most notices a summary mail lists: the newest ones; the render context counts them all. */
export const SUMMARY_LIST_LIMIT = 50;

interface Item {
	readonly title: string;
	readonly body: string | undefined;
	readonly link: string;
}

/** The notices the catalogue, the recipient's choices and the app's gate still let out by mail. */
export async function stillMailed(
	context: DeliveryContext,
	stored: StoredPreferences | null,
	notices: readonly Notice[],
): Promise<Notice[]> {
	const { catalogue } = context;
	const kept: Notice[] = [];
	for (const notice of notices) {
		if (
			catalogue.types[notice.type] &&
			isChannelOn(catalogue, stored, notice.type, 'mail') &&
			(await isAllowed(context, notice, 'mail'))
		) {
			kept.push(notice);
		}
	}
	return kept;
}

export function previewOf(
	context: DeliveryContext,
	stored: StoredPreferences | null,
	notice: Notice,
): boolean {
	return showsPreview({
		showPreviews: showPreviewsOf(context.catalogue, stored),
		sensitive: context.catalogue.types[notice.type]?.sensitive ?? false,
	});
}

/**
 * Mails several notices (oldest first) as ONE message through the app's
 * renderer (`kind: 'digest'`): the daily digest and a closed mail window.
 */
export async function mailSummary(
	context: DeliveryContext,
	options: {
		readonly notices: readonly Notice[];
		readonly contact: Contact;
		readonly to: string;
		readonly stored: StoredPreferences | null;
		readonly key: string;
	},
): Promise<DeliveryOutcome> {
	const { mail, baseUrl } = context;
	if (!mail || !baseUrl) return skipped('mail-unavailable');
	const { notices, contact, to, stored, key } = options;
	const latest = notices.at(-1);
	if (!latest) return skipped('nothing-to-send');
	const listed = notices.slice(-SUMMARY_LIST_LIMIT);
	const items: Item[] = [];
	for (const notice of listed) {
		const view = await renderFor(
			context,
			notice,
			contact,
			'mail',
			previewOf(context, stored, notice),
		);
		if (isAppPath(view.href)) {
			items.push({
				title: view.title,
				body: view.body,
				link: new URL(view.href, baseUrl).href,
			});
		}
	}
	const preview = listed.every((notice) => previewOf(context, stored, notice));
	const head = await context.render(latest, {
		locale: contact.locale,
		channel: 'mail',
		preview,
		kind: 'digest',
		notices: listed,
		count: notices.length,
	});
	if (!isAppPath(head.href))
		return { status: 'refused', reason: 'invalid-url' };
	const message = compose(
		head,
		items,
		new URL(head.href, baseUrl).href,
		preview,
	);
	return send(mail, to, key, message);
}

function compose(
	head: { title: string; body?: string | undefined },
	items: readonly Item[],
	link: string,
	preview: boolean,
) {
	const lead = preview ? head.body : undefined;
	const lines = items.map(
		(item) =>
			`- ${item.title}${item.body ? `: ${item.body}` : ''}\n  ${item.link}`,
	);
	const text = [lead, lines.join('\n'), link]
		.filter((part): part is string => Boolean(part))
		.join('\n\n');
	const rows = items.map(
		(item) =>
			`<li><a href="${escapeHtml(item.link)}">${escapeHtml(item.title)}</a>${item.body ? ` ${escapeHtml(item.body)}` : ''}</li>`,
	);
	const html = `${lead ? `<p>${escapeHtml(lead)}</p>` : ''}<ul>${rows.join('')}</ul><p><a href="${escapeHtml(link)}">${escapeHtml(link)}</a></p>`;
	return { subject: head.title, text, html };
}
