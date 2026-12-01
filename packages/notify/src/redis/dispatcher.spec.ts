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
});
