import { encryptPayload, MAX_PAYLOAD_BYTES } from './encrypt';
import { checkEndpoint } from './endpoint';
import type {
	PushSubscriptionData,
	SendOptions,
	SendOutcome,
	VapidConfig,
} from './types';
import { vapidAuthorization } from './vapid';

export interface SendContext {
	/** The signing identity for a key id (the current one when omitted), or null. */
	resolve: (kid?: string) => VapidConfig | null;
	doFetch: typeof fetch;
	now: () => Date;
	timeoutMs: number;
	allowedHosts: readonly string[] | undefined;
}

export interface Prepared {
	url: string;
	body: Uint8Array;
	headers: Record<string, string>;
}

const URGENCIES = new Set(['very-low', 'low', 'normal', 'high']);
const DEFAULT_TTL = 86_400;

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

const refuse = (
	reason: Extract<SendOutcome, { kind: 'refused' }>['reason'],
	detail: string,
): SendOutcome => ({ kind: 'refused', reason, detail });

/** Every local check, then the encrypted body and the headers; or a refusal. */
export async function prepare(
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
	const vapid = ctx.resolve(sendOptions.kid);
	if (!vapid)
		return refuse('unknown-key', `no VAPID key with kid ${sendOptions.kid}`);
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
		authorization: await vapidAuthorization(vapid, url, ctx.now()),
		'content-encoding': 'aes128gcm',
		'content-type': 'application/octet-stream',
		ttl: String(sendOptions.ttl ?? DEFAULT_TTL),
	};
	if (sendOptions.urgency) headers['urgency'] = sendOptions.urgency;
	if (sendOptions.topic) headers['topic'] = sendOptions.topic;
	return { url, body, headers };
}
