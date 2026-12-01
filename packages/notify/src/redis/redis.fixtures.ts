import { afterAll, beforeAll, beforeEach } from 'bun:test';
import { startTestRedis, type TestRedis } from '@softistx/redis/testing';
import { RedisClient } from 'bun';
import type { NotifyOptions } from '../notify';
import { ADA, makeNotify, subscriptionJson } from '../notify.fixtures';
import type { Contact, PushOutcome } from '../ports';
import { createRedisDispatcher } from './dispatcher';
import { bindNotifyQueues, type NotifyQueues } from './queues';
import {
	type NotifyDelivery,
	type NotifyWorkers,
	type NotifyWorkersOptions,
	startNotifyWorkers,
} from './workers';

/** A real Redis for the spec file: `$REDIS_BIN` or a build of 7.4.1 on first use. */
export function useRedis(definitions?: Parameters<typeof bindNotifyQueues>[1]) {
	const state = {} as {
		server: TestRedis;
		client: RedisClient;
		queues: NotifyQueues;
	};
	beforeAll(async () => {
		state.server = await startTestRedis();
		state.client = new RedisClient(state.server.uri);
		state.queues = bindNotifyQueues(state.client, definitions);
	}, 180_000);
	beforeEach(() => state.server.reset());
	afterAll(async () => {
		state.client.close();
		await state.server.stop();
	});
	return state;
}

/** Polls until `check` holds; fails after `ms`. */
export async function until(
	check: () => boolean | Promise<boolean>,
	ms = 8000,
) {
	const end = Date.now() + ms;
	while (Date.now() < end) {
		if (await check()) return;
		await Bun.sleep(25);
	}
	throw new Error('until: timed out');
}

/** A service on the fakes whose dispatcher is the Redis one; workers started on request. */
export async function makeQueued(
	queues: NotifyQueues,
	options: {
		outcome?: () => PushOutcome;
		subscriptions?: number;
		contact?: Contact | null;
		notifyOptions?: Partial<NotifyOptions>;
	} = {},
) {
	const h = makeNotify({
		...(options.contact !== undefined && { contact: options.contact }),
		push: { outcome: () => options.outcome?.() ?? { kind: 'sent' } },
		notifyOptions: {
			dispatcher: createRedisDispatcher(queues),
			...options.notifyOptions,
		},
	});
	const ids: string[] = [];
	for (let n = 1; n <= (options.subscriptions ?? 2); n++) {
		ids.push((await h.notify.subscribePush(ADA, subscriptionJson(n))).id);
	}
	const workers: NotifyWorkers[] = [];
	return {
		...h,
		ids,
		start: (
			workerOptions: NotifyWorkersOptions = {},
			delivery: NotifyDelivery = h.notify,
			bound: NotifyQueues = queues,
		) => {
			const started = startNotifyWorkers(delivery, bound, workerOptions);
			workers.push(started);
			return started;
		},
		stopAll: () => Promise.all(workers.map((w) => w.stop({ grace: '1s' }))),
	};
}
