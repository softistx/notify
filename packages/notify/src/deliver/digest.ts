import type { DigestJob, Recipient } from '../types';
import { type DeliveryContext, type DeliveryOutcome, skipped } from './context';
import { mailSummary, stillMailed } from './summary';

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
	const { mail, baseUrl, store, recipients } = context;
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
	return mailSummary(context, {
		notices: await stillMailed(context, stored, claimed),
		contact,
		to: contact.email,
		stored,
		key: digest.key,
	});
}
