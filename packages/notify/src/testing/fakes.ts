import type {
	Dispatcher,
	Mailer,
	PushKey,
	PushOptions,
	PushOutcome,
	PushSendOptions,
	PushTarget,
} from '../ports';
import type { DeliverJob } from '../types';

/**
 * Runs the handler as soon as a job is enqueued: no queue, for specs. A job
 * with `notBefore` in the future waits in `pending` until `releaseDue()` finds
 * it due on the `clock` (the real one by default; pass your own to move time).
 */
export function createInlineDispatcher(
	options: { clock?: () => Date } = {},
): Dispatcher & {
	/** Set it to the service's `deliver`. */
	handler: ((job: DeliverJob) => Promise<unknown>) | undefined;
	/** Every job enqueued, in order, held ones included; a digest job whose key was already enqueued is dropped, as a queue does. */
	readonly jobs: DeliverJob[];
	/** The jobs still waiting for their `notBefore`. */
	readonly pending: DeliverJob[];
	/** Runs the pending jobs that are due now, oldest first; returns how many ran. */
	releaseDue(): Promise<number>;
} {
	const clock = options.clock ?? (() => new Date());
	const jobs: DeliverJob[] = [];
	const pending: DeliverJob[] = [];
	// A queue keeps the first job of an id: a digest enqueued again is not run again.
	const digests = new Set<string>();
	const isDue = (job: DeliverJob) =>
		job.notBefore === undefined || job.notBefore <= clock().getTime();
	const dispatcher = {
		handler: undefined as ((job: DeliverJob) => Promise<unknown>) | undefined,
		jobs,
		pending,
		async enqueue(job: DeliverJob) {
			if (job.digest) {
				if (digests.has(job.digest.key)) return;
				digests.add(job.digest.key);
			}
			jobs.push(job);
			if (!isDue(job)) {
				pending.push(job);
				return;
			}
			await dispatcher.handler?.(job);
		},
		async releaseDue() {
			const due = pending.filter(isDue);
			for (const job of due) pending.splice(pending.indexOf(job), 1);
			for (const job of due) await dispatcher.handler?.(job);
			return due.length;
		},
	};
	return dispatcher;
}

export interface SentPush {
	readonly target: PushTarget;
	readonly payload: string;
	readonly options: PushSendOptions;
}

/** A `PushOptions` that records what it was asked and answers a scripted outcome. */
export function createFakePushSender(
	options: {
		/** The current key; `null` leaves push unavailable. */
		keys?: PushKey | null;
		/** The outcome for each send; `sent` by default. */
		outcome?: (target: PushTarget) => PushOutcome;
	} = {},
): PushOptions & {
	readonly sent: SentPush[];
	/** Rotates the key (or removes it with `null`), as a key-ring would. */
	setKey(key: PushKey | null): void;
} {
	const sent: SentPush[] = [];
	let key: PushKey | null =
		options.keys === undefined
			? { kid: 'fake-kid', publicKey: 'fake-public-key' }
			: options.keys;
	return {
		sent,
		setKey(next) {
			key = next;
		},
		// Read on every access, as a rotating key-ring is.
		get keys() {
			return key === null ? null : { current: key };
		},
		sender: {
			async send(target, payload, sendOptions) {
				sent.push({ target, payload, options: sendOptions });
				return options.outcome?.(target) ?? { kind: 'sent' };
			},
		},
	};
}

export interface SentMail {
	readonly to: string;
	readonly subject: string;
	readonly text: string;
	readonly html: string;
	readonly idempotencyKey?: string | undefined;
}

/** A `Mailer` that records the messages; `fail` makes the next send throw it. */
export function createFakeMailer(): Mailer & {
	readonly sent: SentMail[];
	fail: Error | undefined;
} {
	const sent: SentMail[] = [];
	const mailer = {
		sent,
		fail: undefined as Error | undefined,
		async send(message: SentMail) {
			if (mailer.fail) throw mailer.fail;
			sent.push(message);
			return { messageId: `fake-${sent.length}` };
		},
	};
	return mailer;
}
