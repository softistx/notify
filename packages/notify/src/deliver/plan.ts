import { pushInfo } from '../push-state';
import { type DeliveryContext, load } from './context';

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
): Promise<DeliveryPlan | null> {
	const loaded = await load(context, noticeId);
	if (!loaded?.contact?.canReceive) return null;
	const { push, mail, baseUrl, store } = context;
	const { recipient, contact, on } = loaded;
	const subscriptions =
		push && pushInfo(push).available && on('push')
			? await store.listSubscriptions(recipient)
			: [];
	return {
		push: subscriptions.map((subscription) => subscription.id),
		mail: Boolean(mail && baseUrl && on('mail') && contact.email),
	};
}
