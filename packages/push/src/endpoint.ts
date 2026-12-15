export interface EndpointOptions {
	/**
	 * Host patterns the endpoint must match: an exact name
	 * (`fcm.googleapis.com`) or a suffix wildcard (`*.push.services.mozilla.com`,
	 * which matches any subdomain, never the bare suffix). Empty or absent
	 * means any public-looking host.
	 */
	allowedHosts?: readonly string[] | undefined;
}

export type EndpointCheck =
	| { ok: true; url: URL }
	| { ok: false; reason: string };

const MAX_LENGTH = 2048;
const BLOCKED_SUFFIXES = [
	'.localhost',
	'.local',
	'.internal',
	'.lan',
	'.home',
	'.corp',
	'.intranet',
	'.arpa',
	'.localdomain',
	'.test',
	'.example',
	'.invalid',
	'.onion',
	'.private',
];

/**
 * Check a subscription endpoint before storing or calling it (SSRF guard):
 * https only, no credentials, the default port, a named host with a
 * public-looking name (no IP literal, no `localhost`, no internal suffix).
 *
 * It judges the text. It cannot see what the name resolves to: pair it with
 * an egress rule when the server can reach private networks.
 */
export function checkEndpoint(
	endpoint: string,
	options: EndpointOptions = {},
): EndpointCheck {
	if (
		typeof endpoint !== 'string' ||
		endpoint.length === 0 ||
		endpoint.length > MAX_LENGTH
	) {
		return { ok: false, reason: 'endpoint is empty or too long' };
	}
	let url: URL;
	try {
		url = new URL(endpoint);
	} catch {
		return { ok: false, reason: 'endpoint is not a URL' };
	}
	if (url.protocol !== 'https:')
		return { ok: false, reason: 'endpoint must use https' };
	if (url.username || url.password)
		return { ok: false, reason: 'endpoint must not carry credentials' };
	if (url.port !== '')
		return { ok: false, reason: 'endpoint must use the default https port' };
	// URL has already normalised decimal, hex and octal IPv4 forms to dotted quads.
	const host = url.hostname.replace(/\.$/, '').toLowerCase();
	if (host.startsWith('[') || host.includes(':'))
		return {
			ok: false,
			reason: 'endpoint must name a host, not an IP address',
		};
	const labels = host.split('.');
	if (labels.some((label) => label === ''))
		return { ok: false, reason: 'endpoint host has an empty label' };
	if (labels.length < 2)
		return {
			ok: false,
			reason: 'endpoint host must be a fully qualified name',
		};
	if (/^\d+$/.test(labels.at(-1) ?? ''))
		return {
			ok: false,
			reason: 'endpoint must name a host, not an IP address',
		};
	if (
		host === 'localhost' ||
		BLOCKED_SUFFIXES.some((suffix) => host.endsWith(suffix))
	) {
		return { ok: false, reason: 'endpoint host is local or internal' };
	}
	const allowed = options.allowedHosts;
	if (allowed !== undefined && allowed.length > 0) {
		if (!allowed.some((pattern) => hostMatches(host, pattern)))
			return { ok: false, reason: 'endpoint host is not allowed' };
	}
	return { ok: true, url };
}

function hostMatches(host: string, pattern: string): boolean {
	const wanted = pattern.toLowerCase().replace(/\.$/, '');
	if (wanted.startsWith('*.')) return host.endsWith(wanted.slice(1));
	return host === wanted;
}

/** Boolean form of `checkEndpoint`, for a subscribe mutation's validation. */
export function isSafeEndpoint(
	endpoint: string,
	options?: EndpointOptions,
): boolean {
	return checkEndpoint(endpoint, options).ok;
}
