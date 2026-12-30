import type { Dispatcher } from './ports';
import type { DeliverJob } from './types';

/** The longest delay `setTimeout` takes; a longer one would fire at once. */
const MAX_TIMEOUT_MS = 2_147_483_647;

export interface InProcessDispatcherOptions {
	/** Told of each job whose delivery threw. The job is not run again. */
	readonly onFailed: (error: unknown, job: DeliverJob) => void;
}

export interface InProcessDispatcher extends Dispatcher {
	/** Set it to the service's `deliver` before the first notice. */
	handler: ((job: DeliverJob) => Promise<unknown>) | undefined;
	/** Drops the jobs still waiting for their `notBefore`. */
	stop(): void;
}

/**
 * Delivers in the process that notifies, for an app that runs without Redis.
 * A due job runs inside `enqueue`; one with a later `notBefore` waits on a
 * timer, which never keeps the process alive. Nothing is retried, and the
 * waiting jobs are lost when the process stops.
 */
export function createInProcessDispatcher(
	options: InProcessDispatcherOptions,
): InProcessDispatcher {
	const timers = new Set<ReturnType<typeof setTimeout>>();
	// The digests waiting: a queue keeps the first job of a key, so does this.
	const digests = new Set<string>();
	let stopped = false;

	async function run(job: DeliverJob) {
		try {
			if (!dispatcher.handler) {
				throw new Error('Set the in-process dispatcher `handler` first');
			}
			await dispatcher.handler(job);
		} catch (error) {
			options.onFailed(error, job);
		}
	}

	function wait(job: DeliverJob, until: number) {
		const timer = setTimeout(
			() => {
				timers.delete(timer);
				if (until > Date.now()) return wait(job, until);
				if (job.digest) digests.delete(job.digest.key);
				void run(job);
			},
			Math.min(Math.max(until - Date.now(), 0), MAX_TIMEOUT_MS),
		);
		timer.unref();
		timers.add(timer);
	}

	const dispatcher: InProcessDispatcher = {
		handler: undefined,
		async enqueue(job) {
			if (job.notBefore === undefined || job.notBefore <= Date.now()) {
				return run(job);
			}
			if (stopped) return;
			if (job.digest) {
				if (digests.has(job.digest.key)) return;
				digests.add(job.digest.key);
			}
			wait(job, job.notBefore);
		},
		stop() {
			stopped = true;
			for (const timer of timers) clearTimeout(timer);
			timers.clear();
			digests.clear();
		},
	};
	return dispatcher;
}
