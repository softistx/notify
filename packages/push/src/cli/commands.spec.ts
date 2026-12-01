import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import {
	lstat,
	mkdtemp,
	readdir,
	readFile,
	realpath,
	rm,
	stat,
	symlink,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadVapidKeyFile } from '../keyfile';
import { CliError, generate, prune, rotate, showPublic } from './commands';

let dir = '';
let n = 0;
beforeAll(async () => {
	dir = await mkdtemp(join(tmpdir(), 'push-cli-'));
});
afterAll(() => rm(dir, { recursive: true, force: true }));

function fresh() {
	const lines: string[] = [];
	return {
		path: join(dir, `keys-${n++}.json`),
		lines,
		io: { out: (line: string) => lines.push(line) },
	};
}

describe('push-keys commands', () => {
	test('generate creates a 0600 file, prints the public key only', async () => {
		const { path, io, lines } = fresh();
		await generate(path, 'mailto:ops@example.com', io);
		const ring = await loadVapidKeyFile(path);
		expect(ring?.kids).toHaveLength(1);
		if (process.platform !== 'win32')
			expect((await stat(path)).mode & 0o777).toBe(0o600);
		const privateKey = JSON.parse(await readFile(path, 'utf8')).keys[0]
			.privateKey as string;
		expect(lines.join('\n')).not.toContain(privateKey);
		expect(lines).toContain(`publicKey ${ring?.current.publicKey}`);
		expect((await readdir(dir)).filter((f) => f.endsWith('.tmp'))).toEqual([]);
	});

	test('generate refuses an existing file and leaves it alone', async () => {
		const { path, io } = fresh();
		await generate(path, 'mailto:ops@example.com', io);
		const before = await readFile(path, 'utf8');
		await expect(generate(path, 'mailto:ops@example.com', io)).rejects.toThrow(
			'already exists',
		);
		expect(await readFile(path, 'utf8')).toBe(before);
		expect((await readdir(dir)).filter((f) => f.endsWith('.tmp'))).toEqual([]);
	});

	test('generate refuses a bad subject without writing', async () => {
		const { path, io } = fresh();
		await expect(generate(path, 'nope', io)).rejects.toThrow('subject');
		expect(await loadVapidKeyFile(path)).toBeNull();
	});

	test('rotate puts a new current key first and keeps the old ones', async () => {
		const { path, io } = fresh();
		await generate(path, 'mailto:ops@example.com', io);
		const first = (await loadVapidKeyFile(path))?.current.kid as string;
		await rotate(path, io);
		await rotate(path, io);
		const ring = await loadVapidKeyFile(path);
		expect(ring?.kids).toHaveLength(3);
		expect(ring?.kids[2]).toBe(first);
		expect(ring?.current.kid).not.toBe(first);
		if (process.platform !== 'win32')
			expect((await stat(path)).mode & 0o777).toBe(0o600);
	});

	test('rotate needs an existing file', async () => {
		const { path, io } = fresh();
		await expect(rotate(path, io)).rejects.toBeInstanceOf(CliError);
	});

	test('prune drops the keys not listed, never the current one', async () => {
		const { path, io } = fresh();
		await generate(path, 'mailto:ops@example.com', io);
		await rotate(path, io);
		await rotate(path, io);
		const kids = (await loadVapidKeyFile(path))?.kids ?? [];
		const [current, middle, oldest] = kids;
		await expect(prune(path, ['nope'], io)).rejects.toThrow('no such kid');
		await expect(prune(path, [middle as string], io)).rejects.toThrow(
			'must be kept',
		);
		await prune(path, [current as string, oldest as string], io);
		expect((await loadVapidKeyFile(path))?.kids).toEqual([
			current as string,
			oldest as string,
		]);
	});

	test('public prints the current kid and public key', async () => {
		const { path, io, lines } = fresh();
		await generate(path, 'mailto:ops@example.com', io);
		const ring = await loadVapidKeyFile(path);
		lines.length = 0;
		await showPublic(path, io);
		expect(lines).toEqual([
			`kid ${ring?.current.kid}`,
			`publicKey ${ring?.current.publicKey}`,
		]);
	});

	test('concurrent rotates never lose a key', async () => {
		const { path, io } = fresh();
		await generate(path, 'mailto:ops@example.com', io);
		const runs = await Promise.allSettled(
			Array.from({ length: 6 }, async () => {
				const out = fresh();
				await rotate(path, out.io);
				return out.lines[0]?.split(' ')[1] as string;
			}),
		);
		const done = runs.flatMap((r) =>
			r.status === 'fulfilled' ? [r.value] : [],
		);
		const refused = runs.flatMap((r) =>
			r.status === 'rejected' ? [r.reason] : [],
		);
		expect(done.length).toBeGreaterThan(0);
		expect(done.length + refused.length).toBe(6);
		for (const reason of refused)
			expect(String(reason.message)).toContain('another push-keys is running');
		const kids = (await loadVapidKeyFile(path))?.kids ?? [];
		for (const kid of done) expect(kids).toContain(kid);
		expect(kids).toHaveLength(1 + done.length);
		expect(await Bun.file(`${path}.lock`).exists()).toBe(false);
	});

	test('a lock left behind refuses the run and names the file', async () => {
		const { path, io } = fresh();
		await generate(path, 'mailto:ops@example.com', io);
		await Bun.write(`${path}.lock`, '');
		const real = await realpath(path);
		await expect(rotate(path, io)).rejects.toThrow(
			`another push-keys is running on ${real}; remove ${real}.lock if no other run is active`,
		);
		expect((await loadVapidKeyFile(path))?.kids).toHaveLength(1);
	});

	test.skipIf(process.platform === 'win32')(
		'rotate and prune write beside the real file of a symlink',
		async () => {
			const real = fresh();
			await generate(real.path, 'mailto:ops@example.com', real.io);
			const link = join(dir, `link-${n++}.json`);
			await symlink(real.path, link);
			await rotate(link, real.io);
			expect((await lstat(link)).isSymbolicLink()).toBe(true);
			const kids = (await loadVapidKeyFile(real.path))?.kids ?? [];
			expect(kids).toHaveLength(2);
			const keep = kids[0] as string;
			await prune(link, [keep], real.io);
			expect((await lstat(link)).isSymbolicLink()).toBe(true);
			expect((await loadVapidKeyFile(real.path))?.kids).toEqual([keep]);
		},
	);

	test('prune says so when it drops nothing', async () => {
		const { path, io, lines } = fresh();
		await generate(path, 'mailto:ops@example.com', io);
		const current = (await loadVapidKeyFile(path))?.current.kid as string;
		lines.length = 0;
		await prune(path, [current], io);
		expect(lines).toEqual([`kept ${current}`, 'nothing dropped']);
	});
});
