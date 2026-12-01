import { NotifyError } from '../errors';
import type { PushOutcome } from '../ports';
import {
	encodePayload,
	isAppPath,
	PUSH_TTL_SECONDS,
	tagOf,
	topicOf,
} from '../preview';
import { pushInfo } from '../push-state';
import type { PushSubscriptionRecord } from '../types';
import {
	type DeliveryContext,
	type DeliveryOutcome,
	load,
	renderFor,
	skipped,
} from './context';

/** What the sender answered, applied to the store. A retryable answer throws. */
async function settle(
	context: DeliveryContext,
	noticeId: string,
	subscription: PushSubscriptionRecord,
	outcome: PushOutcome,
): Promise<DeliveryOutcome> {
	const { store, clock, onWarning } = context;
	switch (outcome.kind) {
		case 'sent':
			// The push is out: a store that fails now must not make the job retry it.
			try {
				await store.markSubscriptionSuccess(subscription.id, clock());
			} catch (error) {
				try {
					onWarning?.({
						code: 'subscription-success-not-recorded',
						noticeId,
						subscriptionId: subscription.id,
						error,
					});
				} catch {
					// A hook that throws is not the delivery's failure either.
				}
			}
			return { status: 'sent' };
		case 'gone':
			await store.deleteSubscription(subscription.id);
			return { status: 'gone' };
		case 'refused':
			return { status: 'refused', reason: outcome.reason };
		case 'retryable':
			throw new NotifyError(
				'delivery-retryable',
				'Push delivery failed, retry',
				{
					...(outcome.retryAfterMs !== undefined && {
						retryAfterMs: outcome.retryAfterMs,
					}),
				},
			);
	}
}

/**
 * Pushes the notice to one subscription. Skips (with a reason) what cannot go:
 * no keys, an unreachable recipient, the channel off, a subscription that is
 * gone or not the recipient's. A retryable failure throws `delivery-retryable`.
 */
export async function deliverPush(
	context: DeliveryContext,
	noticeId: string,
	subscriptionId: string,
): Promise<DeliveryOutcome> {
	const { push, store } = context;
	if (!push || !pushInfo(push).available) return skipped('push-unavailable');
	const loaded = await load(context, noticeId);
	if (!loaded) return skipped('notice-not-found');
	const { notice, recipient, contact, preview, on } = loaded;
	if (!contact?.canReceive) return skipped('recipient-unreachable');
	if (!on('push')) return skipped('channel-off');
	const subscription = await store.getSubscription(subscriptionId);
	if (
		!subscription ||
		subscription.iss !== recipient.iss ||
		subscription.sub !== recipient.sub
	) {
		return skipped('subscription-not-found');
	}
	const view = await renderFor(context, notice, contact, 'push', preview);
	if (!isAppPath(view.href))
		return { status: 'refused', reason: 'invalid-url' };
	const payload = encodePayload({
		title: view.title,
		...(view.body ? { body: view.body } : {}),
		url: view.href,
		tag: tagOf(notice),
	});
	if (payload === null)
		return { status: 'refused', reason: 'payload-too-large' };
	const outcome = await push.sender.send(
		{
			endpoint: subscription.endpoint,
			keys: subscription.keys,
			expirationTime: subscription.expirationTime,
		},
		payload,
		{
			ttl: PUSH_TTL_SECONDS,
			topic: await topicOf(notice),
			...(subscription.kid ? { kid: subscription.kid } : {}),
		},
	);
	return settle(context, noticeId, subscription, outcome);
}
