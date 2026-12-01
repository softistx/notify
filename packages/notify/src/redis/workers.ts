import type { Duration, Worker } from '@softistx/redis';
import type { DeliveryOutcome } from '../deliver';
import type { Notify } from '../notify';
import type { NotifyQueues } from './queues';
import { asRetry } from './retry';

/** The service steps the workers call. */
export type NotifyDelivery = Pick<
	Notify,
	'planDelivery' | 'deliverPush' | 'deliverMail'
>;

/** A final outcome the workers saw: told so `refused` and `skipped` are not silent. */
export interface NotifyJobOutcome {
	readonly queue: 'push' | 'mail';
	readonly noticeId: string;
	readonly subscriptionId?: string;
	readonly outcome: DeliveryOutcome;
}

export interface NotifyWorkersOptions {
	/** Jobs run at once per queue; 1 by default. */
	readonly concurrency?: {
		readonly deliver?: number;
		readonly push?: number;
		readonly mail?: number;
	};
	/** Every `refused`, `gone` and `skipped` outcome (a `sent` one too). A hook that throws is ignored. */
	readonly onOutcome?: (outcome: NotifyJobOutcome) => void;
	/** A worker's own failure (a lost connection, a failed run's report). */
	readonly onError?: (error: unknown) => void;
}

export interface NotifyWorkers {
	/**
	 * Stops taking jobs and waits for the running ones, up to `grace` (30 s by
	 * default); the rest is aborted and retaken by another worker.
	 */
	stop(options?: { grace?: Duration }): Promise<void>;
	[Symbol.asyncDispose](): Promise<void>;
}

function report(
	options: NotifyWorkersOptions,
	outcome: NotifyJobOutcome,
): void {
	try {
		options.onOutcome?.(outcome);
	} catch {
		// A hook that throws is not the delivery's failure.
	}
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
 * Starts the three workers. `notify-deliver` plans once and adds one
 * `notify-push` job per subscription and a `notify-mail` job when the plan
 * says so; the other two make one delivery each. A retryable failure throws,
 * so the queue retries that job alone; `sent`, `gone`, `refused` and `skipped`
 * complete it.
 */
export function startNotifyWorkers(
	notify: NotifyDelivery,
	queues: NotifyQueues,
	options: NotifyWorkersOptions = {},
): NotifyWorkers {
	const { concurrency } = options;
	const workers: Worker[] = [
		queues.deliver.work(
			async ({ data }) => {
				const plan = await retrying(() => notify.planDelivery(data.noticeId));
				if (!plan) return;
				const { noticeId } = data;
				if (plan.push.length > 0) {
					await queues.push.addMany(
						plan.push.map((subscriptionId) => ({
							data: { noticeId, subscriptionId },
							options: { id: `push-${noticeId}-${subscriptionId}` },
						})),
					);
				}
				if (plan.mail) {
					await queues.mail.add({ noticeId }, { id: `mail-${noticeId}` });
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
				report(options, { queue: 'push', noticeId, subscriptionId, outcome });
			},
			{ concurrency: concurrency?.push ?? 1 },
		),
		queues.mail.work(
			async ({ data }) => {
				const outcome = await retrying(() => notify.deliverMail(data.noticeId));
				report(options, { queue: 'mail', noticeId: data.noticeId, outcome });
			},
			{ concurrency: concurrency?.mail ?? 1 },
		),
	];
	if (options.onError) {
		for (const worker of workers) worker.on('error', options.onError);
	}
	const stop = async (stopOptions?: { grace?: Duration }) => {
		await Promise.all(workers.map((worker) => worker.close(stopOptions)));
	};
	return { stop, [Symbol.asyncDispose]: () => stop() };
}
