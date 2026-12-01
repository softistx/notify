const MAX_ID = 256;

async function digest(raw: string): Promise<string> {
	const hash = await crypto.subtle.digest(
		'SHA-256',
		new TextEncoder().encode(raw),
	);
	return Buffer.from(hash).toString('base64url').slice(0, 43);
}

/**
 * `<prefix>-<parts>` as the job id, which the queue takes only as 1 to 256
 * characters without braces. A notice or subscription id that breaks it (a
 * long or brace-bearing `newId`) gives `<prefix>-<base64url(SHA-256)>` of the
 * composed raw id: stable, so the idempotency holds.
 */
export async function jobId(
	prefix: string,
	...parts: readonly string[]
): Promise<string> {
	const raw = [prefix, ...parts].join('-');
	if (raw.length <= MAX_ID && !raw.includes('{') && !raw.includes('}')) {
		return raw;
	}
	return `${prefix}-${await digest(raw)}`;
}
