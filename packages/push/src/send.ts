import { encryptPayload, MAX_PAYLOAD_BYTES } from './encrypt';
import { checkEndpoint } from './endpoint';
import { assertVapidKeys } from './keys';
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
	/** Request timeout in milliseconds. Default 10000. */
	timeoutMs?: number;
	/** Test hook: the clock the JWT expiry reads. */
	now?: () => Date;
}

const URGENCIES = new Set(['very-low', 'low', 'normal', 'high']);
const DEFAULT_TTL = 86_400;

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
	await assertVapidKeys(options.vapid);
	const doFetch = options.fetch ?? fetch;
	const timeoutMs = options.timeoutMs ?? 10_000;
	const now = options.now ?? (() => new Date());

	return {
		async send(
			subscription: PushSubscriptionData,
			payload: string | Uint8Array,
			sendOptions: SendOptions = {},
		): Promise<SendOutcome> {
			const endpoint = checkEndpoint(subscription.endpoint);
			if (!endpoint.ok)
				return {
					kind: 'refused',
					reason: 'invalid-endpoint',
					detail: endpoint.reason,
				};
			const problem = optionProblem(sendOptions);
			if (problem)
				return { kind: 'refused', reason: 'invalid-options', detail: problem };
			const bytes =
				typeof payload === 'string'
					? new TextEncoder().encode(payload)
					: payload;
			if (bytes.length > MAX_PAYLOAD_BYTES) {
				return {
					kind: 'refused',
					reason: 'payload-too-large',
					detail: `payload is ${bytes.length} bytes, the limit is ${MAX_PAYLOAD_BYTES}`,
				};
			}
			let body: Uint8Array;
			try {
				body = await encryptPayload(bytes, subscription.keys);
			} catch (error) {
				return {
					kind: 'refused',
					reason: 'invalid-subscription',
					detail: (error as Error).message,
				};
			}
			const headers: Record<string, string> = {
				Authorization: await vapidAuthorization(
					options.vapid,
					endpoint.url.href,
					now(),
				),
				'Content-Encoding': 'aes128gcm',
				'Content-Type': 'application/octet-stream',
				TTL: String(sendOptions.ttl ?? DEFAULT_TTL),
			};
			if (sendOptions.urgency) headers['Urgency'] = sendOptions.urgency;
			if (sendOptions.topic) headers['Topic'] = sendOptions.topic;

			let response: Response;
			try {
				response = await doFetch(endpoint.url.href, {
					method: 'POST',
					headers,
					body: body as BodyInit,
					redirect: 'manual',
					signal: AbortSignal.timeout(timeoutMs),
				});
			} catch (error) {
				return { kind: 'retryable', error: (error as Error).message };
			}
			const outcome = outcomeOf(response, now());
			// Free the connection: the body is never read.
			await response.body?.cancel().catch(() => undefined);
			return outcome;
		},
	};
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
	if (status === 429 || status >= 500) {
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
