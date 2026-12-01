import { type BoundQueue, bindQueue, defineQueue } from '@softistx/redis';
import { z } from 'zod';

const deliverSchema = z.object({ noticeId: z.string().min(1) });
const pushSchema = z.object({
	noticeId: z.string().min(1),
	subscriptionId: z.string().min(1),
});

/**
 * Five runs per job, the wait doubling from 30 s to 30 min. Finished jobs stay
 * a day, as long as a push payload lives (`PUSH_TTL_SECONDS`), so a job id
 * that is added again inside that window is still refused as a duplicate.
 */
const common = {
	attempts: 5,
	backoff: { base: '30s', max: '30m' },
	keepCompleted: { age: '1d', count: 10_000 },
} as const;

/** `notify-deliver`: one job per notice; plans the delivery and fans it out. */
export const notifyDeliverQueue = defineQueue({
	name: 'notify-deliver',
	schema: deliverSchema,
	...common,
});

/** `notify-push`: one job per (notice, subscription). */
export const notifyPushQueue = defineQueue({
	name: 'notify-push',
	schema: pushSchema,
	...common,
});

/** `notify-mail`: one job per notice, when the plan says to mail. */
export const notifyMailQueue = defineQueue({
	name: 'notify-mail',
	schema: deliverSchema,
	...common,
});

/**
 * The three definitions, for `defineRedis({ queues })`, which wants them under
 * their own keys (`notifyDeliverQueue`, …) or as one module.
 */
export const notifyQueueDefinitions = {
	deliver: notifyDeliverQueue,
	push: notifyPushQueue,
	mail: notifyMailQueue,
} as const;

export type NotifyDeliverQueue = BoundQueue<typeof deliverSchema>;
export type NotifyPushQueue = BoundQueue<typeof pushSchema>;
export type NotifyMailQueue = BoundQueue<typeof deliverSchema>;

/** The three bound queues the dispatcher and the workers use. */
export interface NotifyQueues {
	readonly deliver: NotifyDeliverQueue;
	readonly push: NotifyPushQueue;
	readonly mail: NotifyMailQueue;
}

/**
 * Binds the three queues to a client by hand (no deployment prefix). With
 * `defineRedis`, take `redis.queues.<key>` instead.
 */
export function bindNotifyQueues(
	client: Parameters<typeof bindQueue>[0],
): NotifyQueues {
	return {
		deliver: bindQueue(client, notifyDeliverQueue),
		push: bindQueue(client, notifyPushQueue),
		mail: bindQueue(client, notifyMailQueue),
	};
}
