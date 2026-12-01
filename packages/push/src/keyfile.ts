import { open, stat } from 'node:fs/promises';
import { type VapidKeyFile, validateKeyFile } from './keyfile-schema';
import { WebPushConfigError } from './keys';
import { createVapidKeyRing, type VapidKeyRing } from './ring';

function isMissing(error: unknown): boolean {
	return (error as NodeJS.ErrnoException).code === 'ENOENT';
}

/** The read-and-check step of `loadVapidKeyFile`, kept apart for the CLI. */
export async function readVapidKeyFile(
	path: string,
): Promise<VapidKeyFile | null> {
	let handle: Awaited<ReturnType<typeof open>>;
	try {
		// stat first, following symlinks: a FIFO or a device is refused without
		// opening it, which would block.
		const before = await stat(path);
		if (!before.isFile())
			throw new WebPushConfigError(['the key file is not a regular file']);
		handle = await open(path, 'r');
	} catch (error) {
		if (error instanceof WebPushConfigError) throw error;
		if (isMissing(error)) return null;
		throw new WebPushConfigError([
			`cannot open the key file: ${(error as NodeJS.ErrnoException).code ?? 'error'}`,
		]);
	}
	try {
		const info = await handle.stat();
		if (!info.isFile())
			throw new WebPushConfigError(['the key file is not a regular file']);
		// Group and other bits: the private keys must not be readable by others.
		if (process.platform !== 'win32' && (info.mode & 0o177) !== 0)
			throw new WebPushConfigError([
				`the key file mode is ${(info.mode & 0o777).toString(8).padStart(4, '0')}, ` +
					'it must be 0600 (chmod 600)',
			]);
		let json: unknown;
		try {
			json = JSON.parse(await handle.readFile('utf8'));
		} catch {
			throw new WebPushConfigError(['the key file is not valid JSON']);
		}
		return await validateKeyFile(json);
	} finally {
		await handle.close();
	}
}

/**
 * Load a VAPID key ring from a JSON key file. An absent file is `null`
 * ("push is not configured"); a malformed file, a public key that does not
 * match its private key, an empty or duplicate `kid` or a mode wider than
 * 0600 (not checked on Windows) throws `WebPushConfigError` listing the
 * problems. The first key is current.
 */
export async function loadVapidKeyFile(
	path: string,
): Promise<VapidKeyRing | null> {
	const file = await readVapidKeyFile(path);
	return file ? createVapidKeyRing(file) : null;
}
