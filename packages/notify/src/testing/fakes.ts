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

/** Runs the handler as soon as a job is enqueued: no queue, for specs. */
export function createInlineDispatcher(): Dispatcher & {
	/** Set it to the service's `deliver`. */
	handler: ((job: DeliverJob) => Promise<unknown>) | undefined;
	readonly jobs: DeliverJob[];
} {
	const jobs: DeliverJob[] = [];
	const dispatcher = {
		handler: undefined as ((job: DeliverJob) => Promise<unknown>) | undefined,
		jobs,
		async enqueue(job: DeliverJob) {
			jobs.push(job);
			await dispatcher.handler?.(job);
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
