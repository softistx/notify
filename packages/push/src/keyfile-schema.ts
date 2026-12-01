import { checkVapidKeys, WebPushConfigError } from './keys';

export interface VapidKeyEntry {
	/** The id subscriptions are tagged with; unique in the file. */
	kid: string;
	/** Base64url uncompressed P-256 public key. */
	publicKey: string;
	/** Base64url raw P-256 private scalar. Never log it. */
	privateKey: string;
	/** ISO 8601 date the key was made. */
	createdAt: string;
}

/** The key file: the first key is current, the older ones stay to sign for their subscriptions. */
export interface VapidKeyFile {
	format: 1;
	/** `mailto:` or `https:` contact of the sender. */
	subject: string;
	keys: VapidKeyEntry[];
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
	typeof value === 'object' && value !== null && !Array.isArray(value);

function entryShape(entry: unknown, at: string): string[] {
	if (!isRecord(entry)) return [`${at} must be an object`];
	const problems: string[] = [];
	for (const field of ['kid', 'publicKey', 'privateKey', 'createdAt']) {
		const value = entry[field];
		if (typeof value !== 'string' || value.trim() === '')
			problems.push(`${at}.${field} must be a non-empty string`);
	}
	if (
		typeof entry['createdAt'] === 'string' &&
		Number.isNaN(Date.parse(entry['createdAt']))
	)
		problems.push(`${at}.createdAt must be an ISO 8601 date`);
	return problems;
}

function duplicateKids(keys: readonly VapidKeyEntry[]): string[] {
	const seen = new Set<string>();
	const problems: string[] = [];
	for (const [index, key] of keys.entries()) {
		if (seen.has(key.kid))
			problems.push(`keys[${index}].kid "${key.kid}" is a duplicate`);
		seen.add(key.kid);
	}
	return problems;
}

function shapeProblems(json: unknown): string[] {
	if (!isRecord(json)) return ['the key file must be a JSON object'];
	const problems: string[] = [];
	if (json['format'] !== 1) problems.push('format must be 1');
	if (typeof json['subject'] !== 'string') problems.push('subject is missing');
	const keys = json['keys'];
	if (!Array.isArray(keys) || keys.length === 0)
		return [...problems, 'keys must be a non-empty array'];
	for (const [index, entry] of keys.entries())
		problems.push(...entryShape(entry, `keys[${index}]`));
	if (problems.length === 0)
		problems.push(...duplicateKids(keys as VapidKeyEntry[]));
	return problems;
}

/**
 * Check a parsed key file and return it typed. Throws a `WebPushConfigError`
 * listing every problem (shape, duplicate ids, a public key that does not
 * match its private key); no message carries a key.
 */
export async function validateKeyFile(json: unknown): Promise<VapidKeyFile> {
	const problems = shapeProblems(json);
	if (problems.length > 0) throw new WebPushConfigError(problems);
	const file = json as VapidKeyFile;
	for (const [index, key] of file.keys.entries()) {
		const found = await checkVapidKeys({ ...key, subject: file.subject });
		problems.push(...found.map((one) => `keys[${index}]: ${one}`));
	}
	if (problems.length > 0) throw new WebPushConfigError(problems);
	return file;
}
