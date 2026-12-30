import { afterEach, beforeEach, describe, expect, jest, test } from 'bun:test';
import { createInProcessDispatcher } from './in-process';
import type { DeliverJob } from './types';

const start = new Date('2030-01-15T12:00:00Z').getTime();
const DAY = 86_400_000;

function setup() {
	const ran: string[] = [];
	const failed: [unknown, DeliverJob][] = [];
	const dispatcher = createInProcessDispatcher({
		onFailed: (error, job) => failed.push([error, job]),
	});
	dispatcher.handler = async (job) => ran.push(job.noticeId);
	return { dispatcher, ran, failed };
}

const digest = (noticeId: string): DeliverJob => ({
	noticeId,
	only: 'digest',
	notBefore: start + 1000,
	digest: { iss: 'i', sub: 's', key: 'digest-k', at: start + 1000 },
});

describe('createInProcessDispatcher', () => {
	beforeEach(() => {
		jest.useFakeTimers({ now: start });
	});
	afterEach(() => {
		jest.useRealTimers();
	});

	test('runs a due job inside enqueue', async () => {
		const { dispatcher, ran } = setup();
		await dispatcher.enqueue({ noticeId: 'a' });
		await dispatcher.enqueue({ noticeId: 'b', notBefore: start });
		expect(ran).toEqual(['a', 'b']);
	});

	test('runs a held job at its notBefore, not before', async () => {
		const { dispatcher, ran } = setup();
		await dispatcher.enqueue({ noticeId: 'a', notBefore: start + 1000 });
		jest.advanceTimersByTime(999);
		expect(ran).toEqual([]);
		jest.advanceTimersByTime(1);
		expect(ran).toEqual(['a']);
	});

	test('waits past the longest delay a timer takes', async () => {
		const { dispatcher, ran } = setup();
		await dispatcher.enqueue({ noticeId: 'a', notBefore: start + 30 * DAY });
		jest.advanceTimersByTime(29 * DAY);
		expect(ran).toEqual([]);
		jest.advanceTimersByTime(DAY);
		expect(ran).toEqual(['a']);
	});

	test('keeps the first waiting job of a digest key', async () => {
		const { dispatcher, ran } = setup();
		await dispatcher.enqueue(digest('a'));
		await dispatcher.enqueue(digest('b'));
		jest.advanceTimersByTime(1000);
		expect(ran).toEqual(['a']);
	});

	test('reports a failed delivery instead of failing the enqueue', async () => {
		const { dispatcher, failed } = setup();
		const error = new Error('down');
		dispatcher.handler = async () => {
			throw error;
		};
		await dispatcher.enqueue({ noticeId: 'a' });
		expect(failed).toEqual([[error, { noticeId: 'a' }]]);
	});

	test('reports a job enqueued before the handler is set', async () => {
		const { dispatcher, failed } = setup();
		dispatcher.handler = undefined;
		await dispatcher.enqueue({ noticeId: 'a' });
		expect(String(failed[0]?.[0])).toContain('`handler`');
	});

	test('stop drops the waiting jobs and takes no new held one', async () => {
		const { dispatcher, ran } = setup();
		await dispatcher.enqueue({ noticeId: 'a', notBefore: start + 1000 });
		dispatcher.stop();
		await dispatcher.enqueue({ noticeId: 'b', notBefore: start + 1000 });
		jest.advanceTimersByTime(2000);
		expect(ran).toEqual([]);
	});
});
