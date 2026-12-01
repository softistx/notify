import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import {
	mkdtemp,
	readdir,
	readFile,
	rm,
	stat,
	writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { makeFile } from '../keyfile.fixtures';
import { writeKeyFile } from './store';

let dir = '';
let n = 0;
beforeAll(async () => {
	dir = await mkdtemp(join(tmpdir(), 'push-store-'));
});
afterAll(() => rm(dir, { recursive: true, force: true }));

const temps = async () =>
	(await readdir(dir)).filter((name) => name.endsWith('.tmp'));
const failing = async () => {
	throw new Error('disk full');
};

describe('writeKeyFile', () => {
	test('a failed write removes the temp file and keeps the original', async () => {
		const path = join(dir, `keep-${n++}.json`);
		await writeFile(path, 'original', { mode: 0o600 });
		await expect(
			writeKeyFile(path, await makeFile('a'), 'replace', {
				writeData: failing,
			}),
		).rejects.toThrow('disk full');
		expect(await readFile(path, 'utf8')).toBe('original');
		expect(await temps()).toEqual([]);
	});

	test('a failed create leaves nothing behind', async () => {
		const path = join(dir, `none-${n++}.json`);
		await expect(
			writeKeyFile(path, await makeFile('a'), 'create', { writeData: failing }),
		).rejects.toThrow('disk full');
		expect(await Bun.file(path).exists()).toBe(false);
		expect(await temps()).toEqual([]);
	});

	test('create falls back to an exclusive direct write when hard links fail', async () => {
		const path = join(dir, `fallback-${n++}.json`);
		const noLink = (async () => {
			throw Object.assign(new Error('no links'), { code: 'EXDEV' });
		}) as never;
		await writeKeyFile(path, await makeFile('a'), 'create', { link: noLink });
		expect(JSON.parse(await readFile(path, 'utf8')).keys).toHaveLength(1);
		if (process.platform !== 'win32')
			expect((await stat(path)).mode & 0o777).toBe(0o600);
		expect(await temps()).toEqual([]);
		await expect(
			writeKeyFile(path, await makeFile('b'), 'create', { link: noLink }),
		).rejects.toMatchObject({ code: 'EEXIST' });
		expect(JSON.parse(await readFile(path, 'utf8')).keys[0].kid).toBe('a');
	});

	test('create refuses an existing file through the hard link', async () => {
		const path = join(dir, `exists-${n++}.json`);
		await writeFile(path, 'x', { mode: 0o600 });
		await expect(
			writeKeyFile(path, await makeFile('a'), 'create'),
		).rejects.toMatchObject({ code: 'EEXIST' });
		expect(await readFile(path, 'utf8')).toBe('x');
		expect(await temps()).toEqual([]);
	});
});
