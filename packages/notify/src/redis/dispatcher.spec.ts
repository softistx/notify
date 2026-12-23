import { describe, expect, test } from 'bun:test';
import { ADA } from '../notify.fixtures';
import { createRedisDispatcher } from './dispatcher';
import { makeQueued, useRedis } from './redis.fixtures';

describe('createRedisDispatcher', () => {
	const redis = useRedis();

	test('adds one notify-deliver job per notice, with the id notice-<id>', async () => {
		const q = await makeQueued(redis.queues);
		const notice = await q.notify.notify(ADA, { type: 'comment' });
		const job = await redis.queues.deliver.get(`notice-${notice?.id}`);
		expect(job?.data).toEqual({ noticeId: notice?.id ?? '' });
		expect(job?.attempts).toBe(5);
	});

	test('enqueueing a notice again keeps the first job', async () => {
		const dispatcher = createRedisDispatcher(redis.queues);
		await dispatcher.enqueue({ noticeId: 'n1' });
		await dispatcher.enqueue({ noticeId: 'n1' });
		await dispatcher.enqueue({ noticeId: 'n2' });
		const jobs = await redis.queues.deliver.list('waiting');
		expect(jobs.map((job) => job.id).sort()).toEqual([
			'notice-n1',
			'notice-n2',
		]);
	});

	test('the priority option reaches the job', async () => {
		await createRedisDispatcher(redis.queues, { priority: 7 }).enqueue({
			noticeId: 'n1',
		});
		expect((await redis.queues.deliver.get('notice-n1'))?.priority).toBe(7);
	});

	test('a held push job is delayed until notBefore and has its own id', async () => {
		const dispatcher = createRedisDispatcher(redis.queues);
		const notBefore = Date.now() + 60_000;
		await dispatcher.enqueue({ noticeId: 'n1', only: 'push', notBefore });
		await dispatcher.enqueue({ noticeId: 'n1', only: 'mail' });
		const held = await redis.queues.deliver.get('hold-n1');
		expect(held?.data).toEqual({ noticeId: 'n1', only: 'push' });
		expect(held?.state).toBe('delayed');
		const waiting = await redis.queues.deliver.list('waiting');
		expect(waiting.map((job) => job.id)).toEqual(['notice-n1']);
	});

	test('a mail window job is delayed until notBefore and has its own id', async () => {
		const dispatcher = createRedisDispatcher(redis.queues);
		const notBefore = Date.now() + 60_000;
		await dispatcher.enqueue({
			noticeId: 'n1',
			only: 'mail-window',
			notBefore,
		});
		const held = await redis.queues.deliver.get('window-n1');
		expect(held?.data).toEqual({ noticeId: 'n1', only: 'mail-window' });
		expect(held?.state).toBe('delayed');
	});

	test('a digest job is delayed, carries its payload and has the digest key as id', async () => {
		const dispatcher = createRedisDispatcher(redis.queues);
		const at = Date.now() + 3_600_000;
		const digest = { iss: 'i', sub: 's', key: 'digest-abc', at };
		const job = { noticeId: 'n1', only: 'digest', notBefore: at };
		await dispatcher.enqueue({ ...job, only: 'digest', digest });
		await dispatcher.enqueue({
			...job,
			noticeId: 'n2',
			only: 'digest',
			digest,
		});
		const held = await redis.queues.deliver.get('digest-abc');
		expect(held?.state).toBe('delayed');
		expect(held?.data).toMatchObject({
			noticeId: 'n1',
			only: 'digest',
			digest: { iss: 'i', sub: 's', key: 'digest-abc' },
		});
		expect(await redis.queues.deliver.list('delayed')).toHaveLength(1);
	});
});
