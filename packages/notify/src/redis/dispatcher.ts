import type { Dispatcher } from '../ports';
import { jobId } from './ids';
import type { NotifyQueues } from './queues';

export interface RedisDispatcherOptions {
	/** Queue priority of the delivery job, 0 to 1000; a lower one runs first. 0 by default. */
	readonly priority?: number;
}

/**
 * Hands a notice to the `notify-deliver` queue as job `notice-<id>`: adding the
 * same notice again keeps the first job, so an enqueue is idempotent. A push-only
 * job (`only: 'push'`) is `hold-<id>`, a daily digest is `digest-<hash>` (one per
 * recipient, day and digest time), and one with `notBefore` is a delayed job
 * that runs at that time.
 */
export function createRedisDispatcher(
	queues: Pick<NotifyQueues, 'deliver'>,
	options: RedisDispatcherOptions = {},
): Dispatcher {
	return {
		async enqueue(job) {
			await queues.deliver.add(
				{
					noticeId: job.noticeId,
					...(job.only !== undefined && { only: job.only }),
					...(job.digest !== undefined && { digest: { ...job.digest } }),
				},
				{
					id: job.digest
						? job.digest.key
						: await jobId(
								job.only === 'push' ? 'hold' : 'notice',
								job.noticeId,
							),
					...(job.notBefore !== undefined && { at: new Date(job.notBefore) }),
					...(options.priority !== undefined && {
						priority: options.priority,
					}),
				},
			);
		},
	};
}
