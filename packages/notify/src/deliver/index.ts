import type { DeliverJob, DigestJob } from '../types';
import {
	type DeliveryContext,
	type DeliveryOutcome,
	type DeliveryReport,
	skipped,
} from './context';
import { deliverDigest } from './digest';
import { deliverMail } from './mail';
import { deliverMailWindow } from './mail-window';
import { planDelivery } from './plan';
import { deliverPush } from './push';

export type {
	DeliveryContext,
	DeliveryOutcome,
	DeliveryReport,
	NotifyWarning,
} from './context';
export type { DeliveryPlan } from './plan';

/**
 * Runs the plan, then each delivery. Every delivery is attempted; a retryable
 * one is rethrown after the others ran.
 *
 * A retry runs the whole plan again: channels that already went out are sent
 * again (a second push, a second mail that the idempotency key may absorb). A
 * queue worker avoids it by planning once and enqueueing `deliverPush` and
 * `deliverMail` as jobs of their own.
 */
async function deliver(
	context: DeliveryContext,
	job: DeliverJob,
): Promise<DeliveryReport> {
	if (job.only === 'digest') {
		if (!job.digest) return { noticeId: job.noticeId, push: [], mail: null };
		const outcome = await deliverDigest(context, job.digest);
		return { noticeId: job.noticeId, push: [], mail: outcome };
	}
	if (job.only === 'mail-window') {
		const outcome = await deliverMailWindow(context, job.noticeId);
		return { noticeId: job.noticeId, push: [], mail: outcome };
	}
	const plan = await planDelivery(context, job.noticeId, { only: job.only });
	if (!plan) return { noticeId: job.noticeId, push: [], mail: null };
	let retry: unknown;
	const attempt = async (run: () => Promise<DeliveryOutcome>) => {
		try {
			return await run();
		} catch (error) {
			retry ??= error;
			return skipped('retryable');
		}
	};
	const pushed: DeliveryOutcome[] = [];
	for (const subscriptionId of plan.push) {
		pushed.push(
			await attempt(() => deliverPush(context, job.noticeId, subscriptionId)),
		);
	}
	const mailed = plan.mail
		? await attempt(() => deliverMail(context, job.noticeId))
		: null;
	if (retry !== undefined) throw retry;
	return { noticeId: job.noticeId, push: pushed, mail: mailed };
}

/** The delivery steps bound to one context. */
export function createDelivery(context: DeliveryContext) {
	return {
		planDelivery: (
			noticeId: string,
			options?: { readonly only?: 'push' | 'mail' | undefined },
		) => planDelivery(context, noticeId, options),
		deliver: (job: DeliverJob) => deliver(context, job),
		deliverPush: (noticeId: string, subscriptionId: string) =>
			deliverPush(context, noticeId, subscriptionId),
		deliverMail: (noticeId: string) => deliverMail(context, noticeId),
		deliverDigest: (digest: DigestJob) => deliverDigest(context, digest),
		deliverMailWindow: (noticeId: string) =>
			deliverMailWindow(context, noticeId),
	};
}

export type Delivery = ReturnType<typeof createDelivery>;
