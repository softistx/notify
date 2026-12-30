import { describe, expect, test } from 'bun:test';
import { NotifyError } from './errors';
import { ADA, catalogue, makeNotify } from './notify.fixtures';
import type { DeliverJob } from './types';

/** A dispatcher that refuses the jobs `refuse` picks and records the others. */
function flaky(refuse: (job: DeliverJob) => boolean) {
	const added: DeliverJob[] = [];
	const enqueue = async (job: DeliverJob) => {
		if (refuse(job)) throw new Error(`timeout ${job.only ?? 'notice'}`);
		added.push(job);
	};
	return { added, dispatcher: { enqueue } };
}

const digest = { mailDigest: { hour: '08:00', timeZone: 'UTC' } };

async function failing(refuse: (job: DeliverJob) => boolean) {
	const { added, dispatcher } = flaky(refuse);
	const { notify, store } = makeNotify({
		notifyOptions: { catalogue, dispatcher },
	});
	await notify.preferences.update(ADA, digest);
	const error = await notify
		.notify(ADA, { type: 'invoice' })
		.catch((e: unknown) => e);
	return { added, error: error as NotifyError, store };
}

describe('notify when a job cannot be enqueued', () => {
	test('still enqueues the other jobs, and names the failed one', async () => {
		const { added, error, store } = await failing((job) => !job.only);
		expect(added.map((job) => job.only)).toEqual(['digest']);
		expect(error).toBeInstanceOf(NotifyError);
		expect(error.code).toBe('enqueue-failed');
		expect(error.failedJobs).toEqual([{ noticeId: 'id-1' }]);
		expect((error.cause as Error).message).toBe('timeout notice');
		expect(await store.getNotice('id-1')).not.toBeNull();
	});

	test('keeps every error when several jobs fail', async () => {
		const { added, error } = await failing(() => true);
		expect(added).toEqual([]);
		expect(error.failedJobs?.map((job) => job.only)).toEqual([
			undefined,
			'digest',
		]);
		const { errors } = error.cause as AggregateError;
		expect(errors.map((e: Error) => e.message)).toEqual([
			'timeout notice',
			'timeout digest',
		]);
	});
});
