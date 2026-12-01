import {
	assertVapidKeys,
	normalizeVapidKeys,
	WebPushConfigError,
} from './keys';
import { prepare, type SendContext } from './prepare';
import type { VapidKeyRing } from './ring';
import type { SendOutcome, VapidConfig, WebPushSender } from './types';

interface WebPushCommon {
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

/**
 * The signing identity: either one `vapid` pair, or a `keyRing` whose keys
 * sign per `kid` (see `loadVapidKeyFile`). Exactly one of the two.
 */
export type WebPushSenderOptions = WebPushCommon &
	(
		| { vapid: VapidConfig; keyRing?: never }
		| { keyRing: VapidKeyRing; vapid?: never }
	);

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

/** Validate the identity once; a ring was validated when it was built. */
async function identityOf(
	options: WebPushSenderOptions,
): Promise<SendContext['resolve']> {
	const { vapid, keyRing } = options;
	if (vapid && keyRing)
		throw new WebPushConfigError(['pass vapid or keyRing, not both']);
	if (keyRing) return (kid) => keyRing.get(kid ?? keyRing.current.kid);
	if (!vapid) throw new WebPushConfigError(['pass vapid or keyRing']);
	await assertVapidKeys(vapid);
	const normalized = normalizeVapidKeys(vapid);
	return () => normalized;
}

/**
 * A sender bound to one VAPID identity, or to a key ring. Validates the keys once (throws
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
	const resolve = await identityOf(options);
	const doFetch = options.fetch ?? fetch;
	const now = options.now ?? (() => new Date());

	const ctx: SendContext = {
		resolve,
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
