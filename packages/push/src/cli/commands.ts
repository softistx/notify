import { readVapidKeyFile } from '../keyfile';
import type { VapidKeyEntry, VapidKeyFile } from '../keyfile-schema';
import { validateKeyFile } from '../keyfile-schema';
import { generateVapidKeys } from '../keys';
import { writeKeyFile } from './store';

export interface Io {
	out: (line: string) => void;
}

/** A refusal the CLI reports on stderr with a non-zero exit. */
export class CliError extends Error {
	override readonly name = 'CliError';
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

export async function generate(
	path: string,
	subject: string,
	io: Io,
): Promise<void> {
	const entry = await newEntry(new Set());
	const file = await validateKeyFile({
		format: 1,
		subject,
		keys: [entry],
	});
	try {
		await writeKeyFile(path, file, 'create');
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === 'EEXIST')
			throw new CliError(`${path} already exists; use rotate to add a key`);
		throw error;
	}
	io.out(`kid ${entry.kid}`);
	io.out(`publicKey ${entry.publicKey}`);
}

export async function rotate(path: string, io: Io): Promise<void> {
	const file = await existing(path);
	const entry = await newEntry(new Set(file.keys.map((key) => key.kid)));
	await writeKeyFile(path, { ...file, keys: [entry, ...file.keys] }, 'replace');
	io.out(`kid ${entry.kid}`);
	io.out(`publicKey ${entry.publicKey}`);
	io.out(`kept ${file.keys.map((key) => key.kid).join(' ')}`);
}

export async function prune(
	path: string,
	keep: readonly string[],
	io: Io,
): Promise<void> {
	const file = await existing(path);
	const kids = new Set(file.keys.map((key) => key.kid));
	const unknown = keep.filter((kid) => !kids.has(kid));
	if (unknown.length > 0)
		throw new CliError(`no such kid: ${unknown.join(', ')}`);
	const current = file.keys[0]?.kid ?? '';
	if (!keep.includes(current))
		throw new CliError(`the current key ${current} must be kept`);
	const keys = file.keys.filter((key) => keep.includes(key.kid));
	await writeKeyFile(path, { ...file, keys }, 'replace');
	io.out(`kept ${keys.map((key) => key.kid).join(' ')}`);
	io.out(
		`dropped ${file.keys
			.filter((key) => !keep.includes(key.kid))
			.map((key) => key.kid)
			.join(' ')}`,
	);
}

export async function showPublic(path: string, io: Io): Promise<void> {
	const current = (await existing(path)).keys[0];
	if (!current) throw new CliError('the key file holds no key');
	io.out(`kid ${current.kid}`);
	io.out(`publicKey ${current.publicKey}`);
}
