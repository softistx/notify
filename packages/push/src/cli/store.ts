import { randomBytes } from 'node:crypto';
import type { FileHandle } from 'node:fs/promises';
import { link, open, realpath, rename, unlink } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import type { VapidKeyFile } from '../keyfile-schema';
import { CliError } from './errors';

/** Test seams: the write of the data and the hard link. */
export interface StoreHooks {
	writeData?: (handle: FileHandle, text: string) => Promise<void>;
	link?: typeof link;
}

const NO_HARD_LINK = new Set(['EPERM', 'ENOTSUP', 'EXDEV']);
const code = (error: unknown) => (error as NodeJS.ErrnoException).code;

/** Make the rename or link durable. Best effort: some platforms cannot open a directory. */
async function syncDirectory(dir: string): Promise<void> {
	try {
		const handle = await open(dir, 'r');
		try {
			await handle.sync();
		} finally {
			await handle.close();
		}
	} catch {
		// not supported here
	}
}

async function writeNew(
	path: string,
	flag: 'wx',
	text: string,
	hooks: StoreHooks,
): Promise<void> {
	const handle = await open(path, flag, 0o600);
	try {
		await handle.chmod(0o600);
		await (hooks.writeData ?? ((h, t) => h.writeFile(t)))(handle, text);
		await handle.sync();
	} finally {
		await handle.close();
	}
}

/** `create` without hard links: write the target directly, removing it on failure. */
async function createDirect(
	path: string,
	text: string,
	hooks: StoreHooks,
): Promise<void> {
	try {
		await writeNew(path, 'wx', text, hooks);
	} catch (error) {
		if (code(error) !== 'EEXIST') await unlink(path).catch(() => undefined);
		throw error;
	}
}

/**
 * Write the key file through a temp file in the same directory, opened with
 * mode 0600, then publish it: a rename (`replace`) or a hard link that fails
 * when the target exists (`create`, so `generate` never overwrites keys; where
 * hard links are unavailable, an exclusive direct write). The temp file is
 * always removed.
 */
export async function writeKeyFile(
	path: string,
	file: VapidKeyFile,
	mode: 'create' | 'replace',
	hooks: StoreHooks = {},
): Promise<void> {
	const text = `${JSON.stringify(file, null, '\t')}\n`;
	const dir = dirname(path);
	const temp = join(
		dir,
		`.${basename(path)}.${randomBytes(6).toString('hex')}.tmp`,
	);
	try {
		await writeNew(temp, 'wx', text, hooks);
		if (mode === 'replace') await rename(temp, path);
		else
			try {
				await (hooks.link ?? link)(temp, path);
			} catch (error) {
				if (!NO_HARD_LINK.has(code(error) ?? '')) throw error;
				await createDirect(path, text, hooks);
			}
		await syncDirectory(dir);
	} finally {
		await unlink(temp).catch(() => undefined);
	}
}

/**
 * Run a read-modify-write on a key file under an exclusive `<file>.lock`, on
 * the file a symlink points to, so two runs never lose each other's keys and a
 * symlink stays a symlink. Calls `fn` with the real path.
 */
export async function withKeyFile<T>(
	path: string,
	fn: (realPath: string) => Promise<T>,
): Promise<T> {
	const real = await realpath(path).catch(() => path);
	const lock = `${real}.lock`;
	let handle: FileHandle;
	try {
		handle = await open(lock, 'wx', 0o600);
	} catch (error) {
		if (code(error) === 'EEXIST')
			throw new CliError(
				`another push-keys is running on ${real}; remove ${lock} if no other run is active`,
			);
		throw error;
	}
	await handle.close();
	try {
		return await fn(real);
	} finally {
		await unlink(lock).catch(() => undefined);
	}
}
