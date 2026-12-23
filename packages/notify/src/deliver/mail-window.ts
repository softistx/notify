import type { Notice, Recipient } from '../types';
import {
	type DeliveryContext,
	type DeliveryOutcome,
	load,
	skipped,
} from './context';
import { mailNotice } from './mail';
import { mailSummary, previewOf, stillMailed } from './summary';

/**
 * The notices of the window the notice closes, claimed now or by an earlier
 * attempt of the same job. The window belongs to the oldest held notice: it is
 * due for that notice's own job, or once that notice's type's delay has passed
 * (its job was lost or spent). Empty when there is nothing for this job to send.
 */
async function claimWindow(
	context: DeliveryContext,
	recipient: Recipient,
	noticeId: string,
): Promise<readonly Notice[]> {
	const { store, catalogue, clock } = context;
	// A retry finds what it claimed, and never adds to it.
	const mine = await store.listMailedWith(recipient, noticeId);
	if (mine.length > 0) return mine;
	const opener = await store.findHeldMail(recipient);
	if (!opener) return [];
	const delay = catalogue.types[opener.type]?.mail?.groupWithinMs ?? 0;
	// Its own job is due by the queue's clock, which may run ahead of this one.
	const due =
		opener.id === noticeId ||
		opener.createdAt.getTime() + delay <= clock().getTime();
	if (!due) return [];
	await store.claimHeldMail(recipient, { leadId: noticeId });
	return store.listMailedWith(recipient, noticeId);
}

/**
 * Closes the recipient's mail window: claims every held notice and mails the
 * ones still unread that the recipient's choices and the app's gate let
 * through. One is its normal mail, several are one summary (`kind: 'digest'`),
 * none is no mail. A retryable failure throws; the retry carries the same
 * notices under the same idempotency key.
 */
export async function deliverMailWindow(
	context: DeliveryContext,
	noticeId: string,
): Promise<DeliveryOutcome> {
	const { mail, baseUrl, store, recipients } = context;
	if (!mail || !baseUrl) return skipped('mail-unavailable');
	const notice = await store.getNotice(noticeId);
	if (!notice) return skipped('notice-not-found');
	const recipient: Recipient = { iss: notice.iss, sub: notice.sub };
	const claimed = await claimWindow(context, recipient, noticeId);
	const unread = claimed.filter((candidate) => candidate.readAt === null);
	if (unread.length === 0) return skipped('nothing-to-send');
	const contact = await recipients.contact(recipient);
	if (!contact?.canReceive) return skipped('recipient-unreachable');
	if (!contact.email) return skipped('no-verified-email');
	const stored = await store.getPreferences(recipient);
	const kept = await stillMailed(context, stored, unread);
	const [first, second] = kept;
	if (!first) return skipped('nothing-to-send');
	const key = `window-${noticeId}`;
	if (second) {
		return mailSummary(context, {
			notices: kept,
			contact,
			to: contact.email,
			stored,
			key,
		});
	}
	const only = await load(context, first.id);
	if (!only) return skipped('notice-not-found');
	return mailNotice(context, {
		notice: only.notice,
		contact,
		to: contact.email,
		preview: previewOf(context, stored, only.notice),
		key,
	});
}
