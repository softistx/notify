import { encryptPayload, MAX_PAYLOAD_BYTES } from './encrypt';
import { checkEndpoint } from './endpoint';
import {
	assertVapidKeys,
	normalizeVapidKeys,
	WebPushConfigError,
} from './keys';
import type {
	PushSubscriptionData,
	SendOptions,
	SendOutcome,
	VapidConfig,
	WebPushSender,
} from './types';
import { vapidAuthorization } from './vapid';

export interface WebPushSenderOptions {
	vapid: VapidConfig;
	/** Replace `fetch`, e.g. to route through an egress proxy. Redirects must not be followed. */
	fetch?: typeof fetch;
	/** Request timeout in milliseconds: a finite integer above 0. Default 10000. */
	timeoutMs?: number;
	/**
	 * Restrict endpoints to these hosts (exact, or `*.suffix`), e.g.
	 * `['fcm.googleapis.com', '*.push.services.mozilla.com', 'web.push.apple.com',
	 * '*.notify.windows.com']`. Default: any public-looking host.
	 */
	allowedHosts?: readonly string[] | undefined;
	/** Test hook: the clock the JWT expiry reads. */
	now?: () => Date;
}

const URGENCIES = new Set(['very-low', 'low', 'normal', 'high']);
const DEFAULT_TTL = 86_400;
const DEFAULT_TIMEOUT_MS = 10_000;

/** Milliseconds from a `Retry-After` header, in seconds or as an HTTP date. */
export function parseRetryAfter(
	value: string | null,
	now: Date = new Date(),
): number | undefined {
	if (!value) return undefined;
	if (/^\d+$/.test(value.trim())) return Number(value) * 1000;
	const at = Date.parse(value);
	return Number.isNaN(at) ? undefined : Math.max(0, at - now.getTime());
}

function optionProblem(options: SendOptions): string | undefined {
	if (
		options.ttl !== undefined &&
		(!Number.isInteger(options.ttl) || options.ttl < 0)
	)
		return 'ttl must be a non-negative integer';
	if (options.urgency !== undefined && !URGENCIES.has(options.urgency))
		return 'urgency must be very-low, low, normal or high';
	if (
		options.topic !== undefined &&
		!/^[A-Za-z0-9_-]{1,32}$/.test(options.topic)
	)
		return 'topic must be 1 to 32 base64url characters';
	return undefined;
}

/**
 * A sender bound to one VAPID identity. Validates the keys once (throws
 * `WebPushConfigError`), then every `send` resolves to a `SendOutcome`; it
 * never throws for a refusal or a network failure.
 */
export async function createWebPushSender(
	options: WebPushSenderOptions,
): Promise<WebPushSender> {
	const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
	if (!Number.isInteger(timeoutMs) || timeoutMs <= 0)
		throw new WebPushConfigError([
			'timeoutMs must be a finite integer above 0',
		]);
	await assertVapidKeys(options.vapid);
	const vapid = normalizeVapidKeys(options.vapid);
	const doFetch = options.fetch ?? fetch;
	const now = options.now ?? (() => new Date());

	const ctx: SendContext = {
		vapid,
		doFetch,
		now,
		timeoutMs,
		allowedHosts: options.allowedHosts,
	};
	return {
		async send(subscription, payload, sendOptions = {}) {
			const prepared = await prepare(subscription, payload, sendOptions, ctx);
			if ('kind' in prepared) return prepared;
			return post(ctx, prepared.url, prepared.body, prepared.headers);
		},
	};
}

interface SendContext {
	vapid: VapidConfig;
	doFetch: typeof fetch;
	now: () => Date;
	timeoutMs: number;
	allowedHosts: readonly string[] | undefined;
}

interface Prepared {
	url: string;
	body: Uint8Array;
	headers: Record<string, string>;
}

const refuse = (
	reason: Extract<SendOutcome, { kind: 'refused' }>['reason'],
	detail: string,
): SendOutcome => ({ kind: 'refused', reason, detail });

/** Every local check, then the encrypted body and the headers; or a refusal. */
async function prepare(
	subscription: PushSubscriptionData,
	payload: string | Uint8Array,
	sendOptions: SendOptions,
	ctx: SendContext,
): Promise<Prepared | SendOutcome> {
	const endpoint = checkEndpoint(subscription.endpoint, {
		allowedHosts: ctx.allowedHosts,
	});
	if (!endpoint.ok) return refuse('invalid-endpoint', endpoint.reason);
	const problem = optionProblem(sendOptions);
	if (problem) return refuse('invalid-options', problem);
	const bytes =
		typeof payload === 'string' ? new TextEncoder().encode(payload) : payload;
	if (bytes.length > MAX_PAYLOAD_BYTES)
		return refuse(
			'payload-too-large',
			`payload is ${bytes.length} bytes, the limit is ${MAX_PAYLOAD_BYTES}`,
		);
	let body: Uint8Array;
	try {
		body = await encryptPayload(bytes, subscription.keys);
	} catch (error) {
		return refuse('invalid-subscription', (error as Error).message);
	}
	const url = endpoint.url.href;
	const headers: Record<string, string> = {
		authorization: await vapidAuthorization(ctx.vapid, url, ctx.now()),
		'content-encoding': 'aes128gcm',
		'content-type': 'application/octet-stream',
		ttl: String(sendOptions.ttl ?? DEFAULT_TTL),
	};
	if (sendOptions.urgency) headers['urgency'] = sendOptions.urgency;
	if (sendOptions.topic) headers['topic'] = sendOptions.topic;
	return { url, body, headers };
}

/**
 * One POST. A failure is `retryable` with only the error's name: a custom
 * `fetch` may put the endpoint or a token in its message.
 */
async function post(
	ctx: SendContext,
	url: string,
	body: Uint8Array,
	headers: Record<string, string>,
): Promise<SendOutcome> {
	let response: Response;
	try {
		response = await ctx.doFetch(url, {
			method: 'POST',
			headers,
			body: body as BodyInit,
			redirect: 'manual',
			signal: AbortSignal.timeout(ctx.timeoutMs),
		});
	} catch (error) {
		return {
			kind: 'retryable',
			error: error instanceof Error ? error.name : 'Error',
		};
	}
	const outcome = outcomeOf(response, ctx.now());
	// Free the connection: the body is never read.
	await response.body?.cancel().catch(() => undefined);
	return outcome;
}

/** Map a push service response to an outcome. */
export function outcomeOf(
	response: Response,
	now: Date = new Date(),
): SendOutcome {
	const status = response.status;
	if (status >= 200 && status < 300) {
		const location = response.headers.get('location');
		return location
			? { kind: 'sent', status, location }
			: { kind: 'sent', status };
	}
	if (status === 404 || status === 410) return { kind: 'gone', status };
	if (status === 408 || status === 429 || status >= 500) {
		const retryAfterMs = parseRetryAfter(
			response.headers.get('retry-after'),
			now,
		);
		return retryAfterMs === undefined
			? { kind: 'retryable', status }
			: { kind: 'retryable', status, retryAfterMs };
	}
	return { kind: 'refused', reason: 'rejected', status };
}
