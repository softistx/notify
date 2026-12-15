import type { Mailer } from '../ports';
import { isChannelOn } from '../preferences';
import { isAppPath, showsPreview } from '../preview';
import type { DigestJob, Notice, Recipient } from '../types';
import {
	type DeliveryContext,
	type DeliveryOutcome,
	isAllowed,
	renderFor,
	skipped,
} from './context';
import { escapeHtml } from './escape';

/** The most notices a digest lists: the newest ones; the render context counts them all. */
export const DIGEST_LIST_LIMIT = 50;

interface Item {
	readonly title: string;
	readonly body: string | undefined;
	readonly link: string;
}

/**
 * Sends the recipient's daily digest: claims every notice whose mail was held
 * for the digest and created before its time, keeps the ones the recipient's
 * choices and the app's gate still let through, and mails them as ONE message
 * through the app's renderer (`kind: 'digest'`). Notices are listed read or
 * not: a digest is the day's record, not a reminder of what is unread.
 *
 * The claim is atomic and keyed by `digest.key`, so a notice is mailed by one
 * digest only and a retry finds the same notices and the same idempotency key.
 * Nothing is claimed while the recipient cannot be mailed (their notices wait
 * for the next digest). Zero notices left: no mail.
 */
export async function deliverDigest(
	context: DeliveryContext,
	digest: DigestJob,
): Promise<DeliveryOutcome> {
	const { mail, baseUrl, store, recipients, catalogue } = context;
	if (!mail || !baseUrl) return skipped('mail-unavailable');
	const recipient: Recipient = { iss: digest.iss, sub: digest.sub };
	const contact = await recipients.contact(recipient);
	if (!contact?.canReceive) return skipped('recipient-unreachable');
	if (!contact.email) return skipped('no-verified-email');
	await store.claimMailDigest(recipient, {
		leadKey: digest.key,
		// never earlier than now: a notice made in a repeated DST hour is not left behind
		before: new Date(Math.max(digest.at, context.clock().getTime())),
	});
	const claimed = await store.listMailedWith(recipient, digest.key);
	const stored = await store.getPreferences(recipient);
	const kept: Notice[] = [];
	for (const notice of claimed) {
		if (
			catalogue.types[notice.type] &&
			isChannelOn(catalogue, stored, notice.type, 'mail') &&
			(await isAllowed(context, notice, 'mail'))
		) {
			kept.push(notice);
		}
	}
	const latest = kept.at(-1);
	if (!latest) return skipped('nothing-to-send');
	const listed = kept.slice(-DIGEST_LIST_LIMIT);
	const previewOf = (notice: Notice) =>
		showsPreview({
			showPreviews: stored?.showPreviews ?? false,
			sensitive: catalogue.types[notice.type]?.sensitive ?? false,
		});
	const items: Item[] = [];
	for (const notice of listed) {
		const view = await renderFor(
			context,
			notice,
			contact,
			'mail',
			previewOf(notice),
		);
		if (isAppPath(view.href)) {
			items.push({
				title: view.title,
				body: view.body,
				link: new URL(view.href, baseUrl).href,
			});
		}
	}
	const head = await context.render(latest, {
		locale: contact.locale,
		channel: 'mail',
		preview: listed.every(previewOf),
		kind: 'digest',
		notices: listed,
		count: kept.length,
	});
	if (!isAppPath(head.href))
		return { status: 'refused', reason: 'invalid-url' };
	const message = compose(
		head,
		items,
		new URL(head.href, baseUrl).href,
		listed.every(previewOf),
	);
	return send(mail, contact.email, digest.key, message);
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

async function send(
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
