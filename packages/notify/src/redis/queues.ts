import {
	type BoundQueue,
	bindQueue,
	type Duration,
	defineQueue,
} from '@softistx/redis';
import { z } from 'zod';

const noticeSchema = z.object({ noticeId: z.string().min(1) });
const deliverSchema = noticeSchema.extend({
	only: z.enum(['push', 'mail', 'digest', 'mail-window']).optional(),
	digest: z
		.object({
			iss: z.string().min(1),
			sub: z.string().min(1),
			key: z.string().min(1),
			at: z.number(),
		})
		.optional(),
});
const pushSchema = z.object({
	noticeId: z.string().min(1),
	subscriptionId: z.string().min(1),
});

export interface NotifyQueueOptions {
	/** Runs of one job before it fails for good. 5 by default. */
	readonly attempts?: number;
	/** The wait before a retry doubles from `base` up to `max`. 30 s and 30 min by default. */
	readonly backoff?: { readonly base: Duration; readonly max: Duration };
}

/**
 * The three definitions. Five runs per job, the wait doubling from 30 s to
 * 30 min. Finished jobs stay a day or up to a million per queue, whichever
 * trims first, so a job id added again inside that window is refused as a
 * duplicate. Failed jobs stay 7 days (the queue's default).
 */
export function defineNotifyQueues(options: NotifyQueueOptions = {}) {
	const common = {
		attempts: options.attempts ?? 5,
		backoff: options.backoff ?? { base: '30s', max: '30m' },
		keepCompleted: { age: '1d', count: 1_000_000 },
	} as const;
	return {
		/** `notify-deliver`: one job per notice (two when its push is held: mail now, push later), plus one per recipient and day for a daily mail digest (`digest-<hash>`); plans the delivery and fans it out, or sends the digest. */
		deliver: defineQueue({
			name: 'notify-deliver',
			schema: deliverSchema,
			...common,
		}),
		/** `notify-push`: one job per (notice, subscription). */
		push: defineQueue({ name: 'notify-push', schema: pushSchema, ...common }),
		/** `notify-mail`: one job per notice, when the plan says to mail. */
		mail: defineQueue({
			name: 'notify-mail',
			schema: noticeSchema,
			...common,
		}),
	} as const;
}

/** The definitions with their defaults, for `defineRedis({ queues: notifyQueueDefinitions })`. */
export const notifyQueueDefinitions = defineNotifyQueues();
export const notifyDeliverQueue = notifyQueueDefinitions.deliver;
export const notifyPushQueue = notifyQueueDefinitions.push;
export const notifyMailQueue = notifyQueueDefinitions.mail;

export type NotifyDeliverQueue = BoundQueue<typeof deliverSchema>;
export type NotifyPushQueue = BoundQueue<typeof pushSchema>;
export type NotifyMailQueue = BoundQueue<typeof noticeSchema>;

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
	definitions: typeof notifyQueueDefinitions = notifyQueueDefinitions,
): NotifyQueues {
	return {
		deliver: bindQueue(client, definitions.deliver),
		push: bindQueue(client, definitions.push),
		mail: bindQueue(client, definitions.mail),
	};
}
