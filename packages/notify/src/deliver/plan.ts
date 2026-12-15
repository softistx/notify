import { pushInfo } from '../push-state';
import { type DeliveryContext, isAllowed, load } from './context';
import { claimHeld } from './held';

/** What a notice goes to: the subscriptions to push to and whether to mail. */
export interface DeliveryPlan {
	readonly push: readonly string[];
	readonly mail: boolean;
}

/**
 * Decides the channels from the catalogue, the user's choices and the
 * recipient's contact. `null` when the notice is gone, its type is no longer in
 * the catalogue or the recipient cannot be reached at all. A queue worker uses
 * it to fan out one job per subscription (`deliverPush`) and one for mail.
 */
export async function planDelivery(
	context: DeliveryContext,
	noticeId: string,
	options: { readonly only?: 'push' | 'mail' | undefined } = {},
): Promise<DeliveryPlan | null> {
	const loaded = await load(context, noticeId);
	if (!loaded?.contact?.canReceive) return null;
	const { push, mail, baseUrl, store } = context;
	const { notice, recipient, contact, on } = loaded;
	// The gate comes last: it is the app's call, made only for a channel the
	// user and the contact would otherwise reach.
	const subscriptions =
		options.only !== 'mail' &&
		push &&
		pushInfo(push).available &&
		on('push') &&
		(await isAllowed(context, notice, 'push'))
			? await store.listSubscriptions(recipient)
			: [];
	// A held push is claimed once, here, before it fans out: a notice read in
	// the meantime or carried by another push is not pushed again.
	const held =
		subscriptions.length > 0 && notice.pushHold
			? (await claimHeld(context, notice)).length > 0
			: true;
	return {
		push: held ? subscriptions.map((subscription) => subscription.id) : [],
		// A notice whose mail waits for the daily digest is mailed by the digest.
		mail: Boolean(
			options.only !== 'push' &&
				!notice.mailHold &&
				mail &&
				baseUrl &&
				on('mail') &&
				contact.email &&
				(await isAllowed(context, notice, 'mail')),
		),
	};
}
