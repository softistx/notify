import type { Dispatcher } from '../ports';
import { jobId } from './ids';
import type { NotifyQueues } from './queues';

export interface RedisDispatcherOptions {
	/** Queue priority of the delivery job, 0 to 1000; a lower one runs first. 0 by default. */
	readonly priority?: number;
}

/**
 * Hands a notice to the `notify-deliver` queue as job `notice-<id>`: adding the
 * same notice again keeps the first job, so an enqueue is idempotent.
 */
export function createRedisDispatcher(
	queues: Pick<NotifyQueues, 'deliver'>,
	options: RedisDispatcherOptions = {},
): Dispatcher {
	return {
		async enqueue(job) {
			await queues.deliver.add(
				{ noticeId: job.noticeId },
				{
					id: await jobId('notice', job.noticeId),
					...(options.priority !== undefined && {
						priority: options.priority,
					}),
				},
			);
		},
	};
}
