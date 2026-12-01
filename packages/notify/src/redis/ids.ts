const MAX_ID = 256;

async function digest(raw: string): Promise<string> {
	const hash = await crypto.subtle.digest(
		'SHA-256',
		new TextEncoder().encode(raw),
	);
	return Buffer.from(hash).toString('base64url').slice(0, 43);
}

/**
 * The job id the queue takes only as 1 to 256 characters without braces.
 * - One part: `<prefix>-<part>`, or `<prefix>-<base64url(SHA-256)>` of it when
 *   the part is long or holds braces.
 * - Several parts (a push is a notice and a subscription): always
 *   `<prefix>-<base64url(SHA-256)>` of the parts joined by NUL, so two
 *   different pairs never give one id (`a-b` + `c` against `a` + `b-c`), and
 *   the id is stable, so the idempotency holds.
 */
export async function jobId(
	prefix: string,
	...parts: readonly string[]
): Promise<string> {
	if (parts.length > 1)
		return `${prefix}-${await digest(parts.join('\u0000'))}`;
	const raw = [prefix, ...parts].join('-');
	if (raw.length <= MAX_ID && !raw.includes('{') && !raw.includes('}')) {
		return raw;
	}
	return `${prefix}-${await digest(raw)}`;
}
