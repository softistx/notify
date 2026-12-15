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
import type { Notice, PushSubscriptionRecord } from '../types';
import {
	type DeliveryContext,
	type DeliveryOutcome,
	isAllowed,
	load,
	renderFor,
	skipped,
	warn,
} from './context';

/** What the sender answered, applied to the store. A retryable answer throws. */
async function settle(
	context: DeliveryContext,
	noticeId: string,
	subscription: PushSubscriptionRecord,
	outcome: PushOutcome,
): Promise<DeliveryOutcome> {
	const { store, clock } = context;
	switch (outcome.kind) {
		case 'sent':
			// The push is out: a store that fails now must not make the job retry it.
			try {
				await store.markSubscriptionSuccess(subscription.id, clock());
			} catch (error) {
				warn(context, {
					code: 'subscription-success-not-recorded',
					noticeId,
					subscriptionId: subscription.id,
					error,
				});
			}
			return { status: 'sent' };
		case 'gone':
			await store.deleteSubscription(subscription.id);
			return { status: 'gone' };
		case 'refused':
			if (
				outcome.reason === 'unknown-key' ||
				outcome.reason === 'invalid-subscription'
			) {
				// The sender cannot ever reach this subscription: drop it, like a gone one.
				await store.deleteSubscription(subscription.id);
				warn(context, {
					code: 'subscription-removed',
					noticeId,
					subscriptionId: subscription.id,
					reason: outcome.reason,
				});
			} else {
				warn(context, {
					code: 'push-refused',
					noticeId,
					subscriptionId: subscription.id,
					reason: outcome.reason,
				});
			}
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

/** The notices the gate lets out on push; one question per type. */
async function onlyAllowed(
	context: DeliveryContext,
	notices: readonly Notice[],
): Promise<readonly Notice[]> {
	const answers = new Map<string, Promise<boolean>>();
	const kept: Notice[] = [];
	for (const candidate of notices) {
		let answer = answers.get(candidate.type);
		if (!answer) {
			answer = isAllowed(context, candidate, 'push');
			answers.set(candidate.type, answer);
		}
		if (await answer) kept.push(candidate);
	}
	return kept;
}

/**
 * Pushes the notice to one subscription. Skips (with a reason) what cannot go:
 * no keys, an unreachable recipient, the channel off or gated by the app, a subscription that is
 * gone or not the recipient's. An expired subscription is deleted (`gone`). A retryable failure throws `delivery-retryable`.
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
	if (!(await isAllowed(context, notice, 'push'))) {
		return skipped('channel-gated');
	}
	const subscription = await store.getSubscription(subscriptionId);
	if (
		!subscription ||
		subscription.iss !== recipient.iss ||
		subscription.sub !== recipient.sub
	) {
		return skipped('subscription-not-found');
	}
	if (
		subscription.expirationTime !== null &&
		subscription.expirationTime <= context.clock().getTime()
	) {
		await store.deleteSubscription(subscription.id);
		warn(context, {
			code: 'subscription-removed',
			noticeId,
			subscriptionId: subscription.id,
			reason: 'expired',
		});
		return { status: 'gone' };
	}
	// A held push stands for the notices it claimed: one is its normal push, several
	// are one generic push that carries no content.
	let shown: { notice: Notice; preview: boolean } = { notice, preview };
	let count: number | undefined;
	if (notice.pushHold) {
		// A notice the gate refuses is never carried: another lead may have
		// swept it up, and the gate speaks for its type.
		const carried = await onlyAllowed(
			context,
			await store.listPushedWith(recipient, notice.id),
		);
		const latest = carried.at(-1);
		if (!latest) return skipped('nothing-to-push');
		if (carried.length > 1) {
			shown = { notice: latest, preview: false };
			count = carried.length;
		} else if (latest.id !== notice.id) {
			const other = await load(context, latest.id);
			if (!other) return skipped('notice-not-found');
			shown = { notice: other.notice, preview: other.preview };
		}
	}
	const view = await renderFor(
		context,
		shown.notice,
		contact,
		'push',
		shown.preview,
		count,
	);
	if (!isAppPath(view.href))
		return { status: 'refused', reason: 'invalid-url' };
	const identity =
		count === undefined
			? shown.notice
			: { id: notice.id, type: 'group', ref: null };
	const payload = encodePayload({
		title: view.title,
		...(view.body ? { body: view.body } : {}),
		url: view.href,
		tag: tagOf(identity),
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
			topic: await topicOf(identity),
			...(subscription.kid ? { kid: subscription.kid } : {}),
		},
	);
	return settle(context, noticeId, subscription, outcome);
}
