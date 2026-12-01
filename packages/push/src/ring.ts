import { type VapidKeyFile, validateKeyFile } from './keyfile-schema';
import { normalizeVapidKeys, WebPushConfigError } from './keys';
import type { VapidConfig } from './types';

/** The keys a sender may sign with: one current, older ones kept for their subscriptions. */
export interface VapidKeyRing {
	readonly subject: string;
	/** The key new subscriptions are made under: hand its `publicKey` to browsers. */
	readonly current: { readonly kid: string; readonly publicKey: string };
	/** The signing identity of a key id, or `null` when the ring holds none. */
	get(kid: string): VapidConfig | null;
	/** Every key id, the current one first. */
	readonly kids: readonly string[];
}

/** A ring over an already validated key file (internal). */
export function createVapidKeyRing(file: VapidKeyFile): VapidKeyRing {
	const byKid = new Map<string, VapidConfig>();
	for (const key of file.keys)
		byKid.set(
			key.kid,
			normalizeVapidKeys({
				publicKey: key.publicKey,
				privateKey: key.privateKey,
				subject: file.subject,
			}),
		);
	const first = file.keys[0];
	if (!first) throw new Error('a validated key file holds at least one key');
	const kids = Object.freeze(file.keys.map((key) => key.kid));
	return {
		subject: file.subject,
		current: {
			kid: first.kid,
			publicKey: (byKid.get(first.kid) as VapidConfig).publicKey,
		},
		get: (kid) => byKid.get(kid) ?? null,
		kids,
	};
}

/**
 * A ring from key file JSON that came from elsewhere (a secret manager, an
 * environment variable): the parsed object, or its text. Throws
 * `WebPushConfigError` with every problem.
 */
export async function parseVapidKeyRing(json: unknown): Promise<VapidKeyRing> {
	let value = json;
	if (typeof json === 'string') {
		try {
			value = JSON.parse(json);
		} catch {
			throw new WebPushConfigError(['the key file is not valid JSON']);
		}
	}
	return createVapidKeyRing(await validateKeyFile(value));
}
