import { randomBytes } from 'node:crypto';
import { link, open, rename, unlink } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import type { VapidKeyFile } from '../keyfile-schema';

/**
 * Write the key file through a temp file in the same directory, opened with
 * mode 0600, then publish it: a rename (replace) or a hard link that fails
 * when the target exists (`create`), so a crash never leaves half a file and
 * `generate` never overwrites keys.
 */
export async function writeKeyFile(
	path: string,
	file: VapidKeyFile,
	mode: 'create' | 'replace',
): Promise<void> {
	const temp = join(
		dirname(path),
		`.${basename(path)}.${randomBytes(6).toString('hex')}.tmp`,
	);
	const handle = await open(temp, 'wx', 0o600);
	try {
		await handle.chmod(0o600);
		await handle.writeFile(`${JSON.stringify(file, null, '\t')}\n`);
		await handle.sync();
	} catch (error) {
		await handle.close();
		await unlink(temp).catch(() => undefined);
		throw error;
	}
	await handle.close();
	try {
		if (mode === 'create') await link(temp, path);
		else await rename(temp, path);
	} catch (error) {
		await unlink(temp).catch(() => undefined);
		throw error;
	}
	if (mode === 'create') await unlink(temp);
}
