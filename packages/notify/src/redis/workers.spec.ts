import { describe, expect, test } from 'bun:test';
import { ADA } from '../notify.fixtures';
import type { PushOutcome } from '../ports';
import { createRedisDispatcher } from './dispatcher';
import { jobId } from './ids';
import { makeQueued, until, useRedis } from './redis.fixtures';
import type { NotifyJobOutcome } from './workers';

type Queued = Awaited<ReturnType<typeof makeQueued>>;
const sentCount = (q: Queued) => q.push?.sent.length ?? 0;
const pushJob = (q: Queued, noticeId: string | undefined) =>
	jobId('push', noticeId ?? '', q.ids[0] ?? '');

describe('startNotifyWorkers', () => {
	const redis = useRedis();
	const state = (id: string) => redis.queues.push.get(id).then((j) => j?.state);

	test('fans out one push job per subscription and one mail job', async () => {
		const q = await makeQueued(redis.queues);
		const notice = await q.notify.notify(ADA, { type: 'invoice' });
		const noticeId = notice?.id ?? '';
		q.start();
		await until(() => sentCount(q) === 2 && (q.mail?.sent.length ?? 0) === 1);
		for (const id of q.ids) {
			expect(
				await redis.queues.push.get(await jobId('push', noticeId, id)),
			).toBeDefined();
		}
		expect(await redis.queues.mail.get(`mail-${noticeId}`)).toBeDefined();
		expect(q.mail?.sent[0]?.idempotencyKey).toBe(`notice-${noticeId}`);
		expect(q.push?.sent[0]?.options.ttl).toBe(86400);
		await q.stopAll();
	});

	test('a notice enqueued twice is delivered once', async () => {
		const q = await makeQueued(redis.queues, { subscriptions: 1 });
		const notice = await q.notify.notify(ADA, { type: 'comment' });
		await q.dispatcher.enqueue({ noticeId: notice?.id ?? '' });
		q.start();
		await until(() => sentCount(q) === 1);
		await Bun.sleep(300);
		expect(sentCount(q)).toBe(1);
		await q.stopAll();
	});

	test('a retryable push is retried after the provider retryAfterMs', async () => {
		let calls = 0;
		const outcome = (): PushOutcome =>
			++calls === 1
				? { kind: 'retryable', retryAfterMs: 1000 }
				: { kind: 'sent' };
		const q = await makeQueued(redis.queues, { outcome, subscriptions: 1 });
		const notice = await q.notify.notify(ADA, { type: 'comment' });
		const started = Date.now();
		q.start();
		await until(() => calls === 2, 15_000);
		expect(Date.now() - started).toBeGreaterThanOrEqual(900);
		const job = await redis.queues.push.get(await pushJob(q, notice?.id));
		expect(job?.attempt).toBe(2);
		await q.stopAll();
	});

	test('without a retryAfterMs the queue backoff applies to that job alone', async () => {
		const q = await makeQueued(redis.queues, {
			outcome: () => ({ kind: 'retryable' }),
			subscriptions: 1,
		});
		const notice = await q.notify.notify(ADA, { type: 'comment' });
		q.start();
		const id = await pushJob(q, notice?.id);
		await until(async () => (await state(id)) === 'delayed');
		const job = await redis.queues.push.get(id);
		expect(job?.attempt).toBe(1);
		expect(job?.attempts).toBe(5);
		const deliver = await redis.queues.deliver.get(`notice-${notice?.id}`);
		expect(deliver?.state).toBe('completed');
		await q.stopAll();
	});

	test('refused is final: reported, completed, never retried', async () => {
		const q = await makeQueued(redis.queues, {
			outcome: () => ({ kind: 'refused', reason: 'bad-payload' }),
			subscriptions: 1,
		});
		const seen: NotifyJobOutcome[] = [];
		const notice = await q.notify.notify(ADA, { type: 'comment' });
		q.start({ onOutcome: (outcome) => seen.push(outcome) });
		await until(() => seen.length === 1);
		expect(seen[0]?.outcome).toEqual({
			status: 'refused',
			reason: 'bad-payload',
		});
		await until(
			async () => (await state(await pushJob(q, notice?.id))) === 'completed',
		);
		expect(sentCount(q)).toBe(1);
		await q.stopAll();
	});

	test('gone deletes the subscription and completes the job', async () => {
		const q = await makeQueued(redis.queues, {
			outcome: () => ({ kind: 'gone' }),
			subscriptions: 1,
		});
		const notice = await q.notify.notify(ADA, { type: 'comment' });
		q.start();
		await until(
			async () => (await q.store.getSubscription(q.ids[0] ?? '')) === null,
		);
		await until(
			async () => (await state(await pushJob(q, notice?.id))) === 'completed',
		);
		await q.stopAll();
	});

	test('stop resolves, and a notice added afterwards stays waiting', async () => {
		const q = await makeQueued(redis.queues, { subscriptions: 1 });
		const worker = q.start();
		await q.notify.notify(ADA, { type: 'comment' });
		await until(() => sentCount(q) === 1);
		await worker.stop({ grace: '1s' });
		const second = await q.notify.notify(ADA, { type: 'comment' });
		await Bun.sleep(300);
		expect(sentCount(q)).toBe(1);
		const job = await redis.queues.deliver.get(`notice-${second?.id}`);
		expect(job?.state).toBe('waiting');
	});

	test('a digest job calls deliverDigest and reports it on the digest queue', async () => {
		const q = await makeQueued(redis.queues, { subscriptions: 0 });
		const digests: string[] = [];
		const outcomes: NotifyJobOutcome[] = [];
		q.start(
			{ onOutcome: (outcome) => outcomes.push(outcome) },
			{
				...q.notify,
				deliverDigest: async (digest) => {
					digests.push(digest.key);
					return { status: 'sent' };
				},
			},
		);
		await createRedisDispatcher(redis.queues).enqueue({
			noticeId: 'n1',
			only: 'digest',
			digest: { iss: 'i', sub: 's', key: 'digest-abc', at: Date.now() },
		});
		await until(() => outcomes.length === 1);
		expect(digests).toEqual(['digest-abc']);
		expect(outcomes[0]).toMatchObject({ queue: 'digest', noticeId: 'n1' });
		await q.stopAll();
	});

	test('a mail window job calls deliverMailWindow and reports it', async () => {
		const q = await makeQueued(redis.queues, { subscriptions: 0 });
		const closed: string[] = [];
		const outcomes: NotifyJobOutcome[] = [];
		q.start(
			{ onOutcome: (outcome) => outcomes.push(outcome) },
			{
				...q.notify,
				deliverMailWindow: async (noticeId) => {
					closed.push(noticeId);
					return { status: 'sent' };
				},
			},
		);
		await createRedisDispatcher(redis.queues).enqueue({
			noticeId: 'n1',
			only: 'mail-window',
		});
		await until(() => outcomes.length === 1);
		expect(closed).toEqual(['n1']);
		expect(outcomes[0]).toMatchObject({
			queue: 'mail-window',
			noticeId: 'n1',
		});
		await q.stopAll();
	});
});
