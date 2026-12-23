import type { Duration } from '@softistx/redis';
import type { DeliveryOutcome } from '../deliver';
import type { Notify } from '../notify';
import { type NotifyWorkerHooks, safely, watch } from './hooks';
import { jobId } from './ids';
import type { NotifyQueues } from './queues';
import { asRetry } from './retry';

/** The service steps the workers call. */
export type NotifyDelivery = Pick<
	Notify,
	| 'planDelivery'
	| 'deliverPush'
	| 'deliverMail'
	| 'deliverDigest'
	| 'deliverMailWindow'
>;

/** A final outcome the workers saw: told so `refused` and `skipped` are not silent. */
export interface NotifyJobOutcome {
	readonly queue: 'push' | 'mail' | 'digest' | 'mail-window';
	readonly noticeId: string;
	readonly subscriptionId?: string;
	readonly outcome: DeliveryOutcome;
}

export interface NotifyWorkersOptions extends NotifyWorkerHooks {
	/** Jobs run at once per queue and per process; 1 by default. */
	readonly concurrency?: {
		readonly deliver?: number;
		readonly push?: number;
		readonly mail?: number;
	};
	/** Every final outcome of a push or mail job (`sent`, `gone`, `refused`, `skipped`). A hook that throws is ignored. */
	readonly onOutcome?: (outcome: NotifyJobOutcome) => void;
}

export interface NotifyWorkers {
	/**
	 * Stops taking jobs and waits for the running ones, up to `grace` (30 s by
	 * default). A job still running then is retaken by another worker
	 * after its lease lapses.
	 */
	stop(options?: { grace?: Duration }): Promise<void>;
	[Symbol.asyncDispose](): Promise<void>;
}

/** Runs `step`, turning a retryable failure into the queue's retry. */
async function retrying<T>(step: () => Promise<T>): Promise<T> {
	try {
		return await step();
	} catch (error) {
		throw asRetry(error);
	}
}

/**
 * Starts the three workers. `notify-deliver` sends a daily digest and closes a mail window itself, or plans once and adds one
 * `notify-push` job per subscription and a `notify-mail` job when the plan
 * says so; the other two make one delivery each. A retryable failure throws,
 * so the queue retries that job alone; `sent`, `gone`, `refused` and `skipped`
 * complete it. A job whose attempts are spent reaches `onFailed`.
 */
export function startNotifyWorkers(
	notify: NotifyDelivery,
	queues: NotifyQueues,
	options: NotifyWorkersOptions = {},
): NotifyWorkers {
	const { concurrency } = options;
	const workers = [
		queues.deliver.work(
			async ({ data }) => {
				const { noticeId, only } = data;
				if (only === 'digest') {
					if (!data.digest) return;
					const { digest } = data;
					const outcome = await retrying(() => notify.deliverDigest(digest));
					safely(options.onOutcome, { queue: 'digest', noticeId, outcome });
					return;
				}
				if (only === 'mail-window') {
					const outcome = await retrying(() =>
						notify.deliverMailWindow(noticeId),
					);
					safely(options.onOutcome, {
						queue: 'mail-window',
						noticeId,
						outcome,
					});
					return;
				}
				const plan = await retrying(() =>
					notify.planDelivery(noticeId, { only }),
				);
				if (!plan) return;
				if (plan.push.length > 0) {
					await queues.push.addMany(
						await Promise.all(
							plan.push.map(async (subscriptionId) => ({
								data: { noticeId, subscriptionId },
								options: {
									id: await jobId('push', noticeId, subscriptionId),
								},
							})),
						),
					);
				}
				if (plan.mail) {
					await queues.mail.add(
						{ noticeId },
						{ id: await jobId('mail', noticeId) },
					);
				}
			},
			{ concurrency: concurrency?.deliver ?? 1 },
		),
		queues.push.work(
			async ({ data }) => {
				const { noticeId, subscriptionId } = data;
				const outcome = await retrying(() =>
					notify.deliverPush(noticeId, subscriptionId),
				);
				safely(options.onOutcome, {
					queue: 'push',
					noticeId,
					subscriptionId,
					outcome,
				});
			},
			{ concurrency: concurrency?.push ?? 1 },
		),
		queues.mail.work(
			async ({ data }) => {
				const outcome = await retrying(() => notify.deliverMail(data.noticeId));
				safely(options.onOutcome, {
					queue: 'mail',
					noticeId: data.noticeId,
					outcome,
				});
			},
			{ concurrency: concurrency?.mail ?? 1 },
		),
	] as const;
	watch(workers[0], 'deliver', options);
	watch(workers[1], 'push', options);
	watch(workers[2], 'mail', options);
	const stop = async (stopOptions?: { grace?: Duration }) => {
		await Promise.all(workers.map((worker) => worker.close(stopOptions)));
	};
	return { stop, [Symbol.asyncDispose]: () => stop() };
}
