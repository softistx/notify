import { readVapidKeyFile } from '../keyfile';
import type { VapidKeyEntry, VapidKeyFile } from '../keyfile-schema';
import { validateKeyFile } from '../keyfile-schema';
import { generateVapidKeys } from '../keys';
import { CliError } from './errors';
import { withKeyFile, writeKeyFile } from './store';

export { CliError };

export interface Io {
	out: (line: string) => void;
}

/** A fresh key entry: the id is the first 8 characters of the public key's hash, unique in `taken`. */
async function newEntry(taken: ReadonlySet<string>): Promise<VapidKeyEntry> {
	const pair = await generateVapidKeys();
	const digest = await crypto.subtle.digest(
		'SHA-256',
		new TextEncoder().encode(pair.publicKey),
	);
	const hex = [...new Uint8Array(digest)]
		.map((byte) => byte.toString(16).padStart(2, '0'))
		.join('');
	let kid = hex.slice(0, 8);
	for (let more = 8; taken.has(kid); more += 2) kid = hex.slice(0, more + 2);
	return { kid, ...pair, createdAt: new Date().toISOString() };
}

async function existing(path: string): Promise<VapidKeyFile> {
	const file = await readVapidKeyFile(path);
	if (!file) throw new CliError(`${path} does not exist; run generate first`);
	return file;
}

const list = (keys: readonly VapidKeyEntry[]) =>
	keys.map((key) => key.kid).join(' ');

export async function generate(
	path: string,
	subject: string,
	io: Io,
): Promise<void> {
	const entry = await newEntry(new Set());
	const file = await validateKeyFile({ format: 1, subject, keys: [entry] });
	await withKeyFile(path, async (real) => {
		try {
			await writeKeyFile(real, file, 'create');
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code === 'EEXIST')
				throw new CliError(`${path} already exists; use rotate to add a key`);
			throw error;
		}
	});
	io.out(`kid ${entry.kid}`);
	io.out(`publicKey ${entry.publicKey}`);
}

export async function rotate(path: string, io: Io): Promise<void> {
	await withKeyFile(path, async (real) => {
		const file = await existing(real);
		const entry = await newEntry(new Set(file.keys.map((key) => key.kid)));
		await writeKeyFile(
			real,
			{ ...file, keys: [entry, ...file.keys] },
			'replace',
		);
		io.out(`kid ${entry.kid}`);
		io.out(`publicKey ${entry.publicKey}`);
		io.out(`kept ${list(file.keys)}`);
	});
}

export async function prune(
	path: string,
	keep: readonly string[],
	io: Io,
): Promise<void> {
	await withKeyFile(path, async (real) => {
		const file = await existing(real);
		const kids = new Set(file.keys.map((key) => key.kid));
		const unknown = keep.filter((kid) => !kids.has(kid));
		if (unknown.length > 0)
			throw new CliError(`no such kid: ${unknown.join(', ')}`);
		const current = file.keys[0]?.kid ?? '';
		if (!keep.includes(current))
			throw new CliError(`the current key ${current} must be kept`);
		const kept = file.keys.filter((key) => keep.includes(key.kid));
		const dropped = file.keys.filter((key) => !keep.includes(key.kid));
		if (dropped.length > 0)
			await writeKeyFile(real, { ...file, keys: kept }, 'replace');
		io.out(`kept ${list(kept)}`);
		io.out(dropped.length > 0 ? `dropped ${list(dropped)}` : 'nothing dropped');
	});
}

export async function showPublic(path: string, io: Io): Promise<void> {
	const current = (await existing(path)).keys[0];
	if (!current) throw new CliError('the key file holds no key');
	io.out(`kid ${current.kid}`);
	io.out(`publicKey ${current.publicKey}`);
}
