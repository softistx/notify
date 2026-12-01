import type { Worker, WorkerEvents } from '@softistx/redis';

type QueueName = 'deliver' | 'push' | 'mail';

/** A job that failed for good: its attempts are spent. It stays 7 days; `queue.retry(id)` puts it back. */
export interface NotifyJobFailure {
	readonly queue: QueueName;
	readonly id: string;
	readonly attempt: number;
	readonly error: { readonly name: string; readonly message: string };
}

/** A run that failed and will be retried after `delay` ms. */
export interface NotifyJobRetry extends NotifyJobFailure {
	readonly delay: number;
}

export interface NotifyWorkerHooks {
	/** The loop of a worker could not handle something (a lost connection, say). `console.error` by default. */
	readonly onError?: (error: unknown) => void;
	/** A job failed for good. `console.error` by default: nothing else says a notice was lost. */
	readonly onFailed?: (failure: NotifyJobFailure) => void;
	/** A run failed and will be retried; none by default. */
	readonly onRetry?: (retry: NotifyJobRetry) => void;
}

/** Calls a hook; one that throws is not the delivery's failure. */
export function safely<T>(hook: ((value: T) => void) | undefined, value: T) {
	try {
		hook?.(value);
	} catch {
		// Ignored.
	}
}

/** Routes a worker's `error`, `failed` and `retrying` events to the hooks. */
export function watch(
	worker: Worker,
	queue: QueueName,
	hooks: NotifyWorkerHooks,
): void {
	const onError = hooks.onError ?? ((error) => console.error(error));
	const onFailed =
		hooks.onFailed ??
		((failure) => console.error('notify: job failed for good', failure));
	worker.on('error', (error) => safely(onError, error));
	worker.on('failed', (event: WorkerEvents['failed']) =>
		safely(onFailed, { queue, ...event }),
	);
	worker.on('retrying', (event: WorkerEvents['retrying']) =>
		safely(hooks.onRetry, { queue, ...event }),
	);
}
