import { describe, expect, test } from 'bun:test';
import { defineRedis, openRedis } from '@softistx/redis';
import { startTestRedis } from '@softistx/redis/testing';
import { ADA } from '../notify.fixtures';
import { createRedisDispatcher } from './dispatcher';
import { jobId } from './ids';
import {
	defineNotifyQueues,
	type NotifyQueues,
	notifyQueueDefinitions,
} from './queues';
import { makeQueued, until, useRedis } from './redis.fixtures';
import type { NotifyDelivery } from './workers';

const fast = defineNotifyQueues({
	attempts: 2,
	backoff: { base: '50ms', max: '100ms' },
});

describe('workers: delivery flow', () => {
	const redis = useRedis();
	const state = (id: string) =>
		redis.queues.push.get(id).then((job) => job?.state);

	test('a throwing onOutcome does not fail the job', async () => {
		const q = await makeQueued(redis.queues, { subscriptions: 1 });
		const notice = await q.notify.notify(ADA, { type: 'comment' });
		q.start({
			onOutcome: () => {
				throw new Error('hook');
			},
		});
		await until(
			async () =>
				(await state(await jobId('push', notice?.id ?? '', q.ids[0] ?? ''))) ===
				'completed',
		);
		expect(
			(
				await redis.queues.push.get(
					await jobId('push', notice?.id ?? '', q.ids[0] ?? ''),
				)
			)?.attempt,
		).toBe(1);
		await q.stopAll();
	});

	test('runs several jobs of a queue at once with concurrency above 1', async () => {
		const q = await makeQueued(redis.queues, { subscriptions: 3 });
		let running = 0;
		let peak = 0;
		const delivery: NotifyDelivery = {
			...q.notify,
			deliverPush: async (noticeId, subscriptionId) => {
				peak = Math.max(peak, ++running);
				await Bun.sleep(150);
				running--;
				return q.notify.deliverPush(noticeId, subscriptionId);
			},
		};
		await q.notify.notify(ADA, { type: 'comment' });
		q.start({ concurrency: { push: 3 } }, delivery);
		await until(() => (q.push?.sent.length ?? 0) === 3);
		expect(peak).toBe(3);
		await q.stopAll();
	});

	test('stop lets a slow in-flight delivery finish within grace', async () => {
		const q = await makeQueued(redis.queues, { subscriptions: 1 });
		let entered = false;
		let finished = false;
		const delivery: NotifyDelivery = {
			...q.notify,
			deliverPush: async (noticeId, subscriptionId) => {
				entered = true;
				await Bun.sleep(400);
				const outcome = await q.notify.deliverPush(noticeId, subscriptionId);
				finished = true;
				return outcome;
			},
		};
		const notice = await q.notify.notify(ADA, { type: 'comment' });
		const worker = q.start({}, delivery);
		await until(() => entered);
		await worker.stop({ grace: '5s' });
		expect(finished).toBe(true);
		expect(
			await state(await jobId('push', notice?.id ?? '', q.ids[0] ?? '')),
		).toBe('completed');
	});

	test('a null plan completes the deliver job and adds no push or mail job', async () => {
		const q = await makeQueued(redis.queues, {
			subscriptions: 1,
			contact: { locale: 'en', canReceive: false },
		});
		const notice = await q.notify.notify(ADA, { type: 'invoice' });
		q.start();
		await until(
			async () =>
				(await redis.queues.deliver.get(`notice-${notice?.id}`))?.state ===
				'completed',
		);
		expect((await redis.queues.push.counts()).waiting).toBe(0);
		expect((await redis.queues.mail.counts()).waiting).toBe(0);
		expect(q.push?.sent).toHaveLength(0);
		await q.stopAll();
	});

	test('a plan with no push and no mail adds no job either', async () => {
		const q = await makeQueued(redis.queues, { subscriptions: 0 });
		const notice = await q.notify.notify(ADA, { type: 'comment' });
		q.start();
		await until(
			async () =>
				(await redis.queues.deliver.get(`notice-${notice?.id}`))?.state ===
				'completed',
		);
		const counts = await redis.queues.push.counts();
		expect(counts.waiting + counts.completed).toBe(0);
		expect((await redis.queues.mail.counts()).completed).toBe(0);
		await q.stopAll();
	});

	test('ids that break the queue rule are hashed and still deliver once', async () => {
		let n = 0;
		const q = await makeQueued(redis.queues, {
			subscriptions: 1,
			notifyOptions: { newId: () => `{${++n}}${'x'.repeat(200)}` },
		});
		const notice = await q.notify.notify(ADA, { type: 'invoice' });
		await q.dispatcher.enqueue({ noticeId: notice?.id ?? '' });
		q.start();
		await until(
			() =>
				(q.push?.sent.length ?? 0) === 1 && (q.mail?.sent.length ?? 0) === 1,
		);
		await Bun.sleep(200);
		const ids = (await redis.queues.deliver.list('completed')).map((j) => j.id);
		expect(ids).toHaveLength(1);
		expect(ids[0]).toMatch(/^notice-[A-Za-z0-9_-]{43}$/);
		expect(q.push?.sent).toHaveLength(1);
		expect(q.mail?.sent).toHaveLength(1);
		await q.stopAll();
	});

	test('openRedis wires the definitions as the guide shows', async () => {
		const server = await startTestRedis();
		try {
			const wired = await openRedis(
				defineRedis({
					uri: server.uri,
					prefix: 'spec',
					queues: notifyQueueDefinitions,
				}),
			);
			const queues: NotifyQueues = wired.queues;
			await createRedisDispatcher(queues).enqueue({ noticeId: 'n1' });
			expect((await queues.deliver.get('notice-n1'))?.state).toBe('waiting');
			await wired.close({ grace: '1s' });
		} finally {
			await server.stop();
		}
	});
});

describe('workers: failures with a short backoff', () => {
	const redis = useRedis(fast);
	const state = (id: string) =>
		redis.queues.push.get(id).then((job) => job?.state);

	test('onFailed fires once the attempts are spent, onRetry before', async () => {
		const q = await makeQueued(redis.queues, {
			subscriptions: 1,
			outcome: () => ({ kind: 'retryable' }),
		});
		const failed: unknown[] = [];
		const retried: unknown[] = [];
		const notice = await q.notify.notify(ADA, { type: 'comment' });
		q.start({
			onFailed: (f) => failed.push(f),
			onRetry: (r) => retried.push(r),
		});
		await until(() => failed.length === 1);
		expect(failed[0]).toMatchObject({
			queue: 'push',
			id: await jobId('push', notice?.id ?? '', q.ids[0] ?? ''),
			attempt: 2,
		});
		expect(retried).toHaveLength(1);
		expect(
			await state(await jobId('push', notice?.id ?? '', q.ids[0] ?? '')),
		).toBe('failed');
		await q.stopAll();
	});

	test('a deliver job replayed after a failure doubles no job', async () => {
		const q = await makeQueued(redis.queues, { subscriptions: 2 });
		let failures = 1;
		const flaky: NotifyQueues = {
			...redis.queues,
			mail: {
				...redis.queues.mail,
				add: (data, options) => {
					if (failures-- > 0) throw new Error('redis hiccup');
					return redis.queues.mail.add(data, options);
				},
			},
		};
		const notice = await q.notify.notify(ADA, { type: 'invoice' });
		q.start({}, q.notify, flaky);
		await until(
			async () =>
				(await redis.queues.deliver.get(`notice-${notice?.id}`))?.state ===
				'completed',
		);
		await until(
			() =>
				(q.push?.sent.length ?? 0) === 2 && (q.mail?.sent.length ?? 0) === 1,
		);
		await Bun.sleep(200);
		expect(q.push?.sent).toHaveLength(2);
		expect(q.mail?.sent).toHaveLength(1);
		expect((await redis.queues.push.counts()).completed).toBe(2);
		expect(
			(await redis.queues.deliver.get(`notice-${notice?.id}`))?.attempt,
		).toBe(2);
		await q.stopAll();
	});
});
