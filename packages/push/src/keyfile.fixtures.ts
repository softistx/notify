import type { VapidKeyEntry, VapidKeyFile } from './keyfile-schema';
import { generateVapidKeys } from './keys';

export const SUBJECT = 'mailto:ops@example.com';

/** A key entry with keys made at run time: no fixture key is ever committed. */
export async function makeEntry(kid: string): Promise<VapidKeyEntry> {
	return {
		kid,
		...(await generateVapidKeys()),
		createdAt: new Date().toISOString(),
	};
}

export async function makeFile(...kids: string[]): Promise<VapidKeyFile> {
	return {
		format: 1,
		subject: SUBJECT,
		keys: await Promise.all(kids.map(makeEntry)),
	};
}
