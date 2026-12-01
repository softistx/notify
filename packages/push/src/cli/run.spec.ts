import { afterAll, beforeAll, describe, expect, spyOn, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CliError } from './commands';
import { main } from './run';

let dir = '';
beforeAll(async () => {
	dir = await mkdtemp(join(tmpdir(), 'push-run-'));
});
afterAll(() => rm(dir, { recursive: true, force: true }));

describe('push-keys main', () => {
	test('--help exits 0, no command exits 1', async () => {
		const log = spyOn(console, 'log').mockImplementation(() => undefined);
		expect(await main(['--help'])).toBe(0);
		expect(await main([])).toBe(1);
		log.mockRestore();
	});

	test('runs generate, rotate, public and prune with --keep kids', async () => {
		const log = spyOn(console, 'log').mockImplementation(() => undefined);
		const file = join(dir, 'keys.json');
		expect(
			await main(['generate', '--file', file, '--subject', 'mailto:a@b.co']),
		).toBe(0);
		expect(await main(['rotate', '--file', file])).toBe(0);
		expect(await main(['public', '--file', file])).toBe(0);
		const current = (log.mock.calls.at(-2) as string[])[0]?.split(' ')[1];
		expect(
			await main(['prune', '--file', file, '--keep', current as string]),
		).toBe(0);
		log.mockRestore();
	});

	test('a missing option or an unknown command throws a CliError', async () => {
		await expect(main(['rotate'])).rejects.toBeInstanceOf(CliError);
		await expect(
			main(['generate', '--file', join(dir, 'x.json')]),
		).rejects.toBeInstanceOf(CliError);
		await expect(
			main(['prune', '--file', join(dir, 'x.json')]),
		).rejects.toBeInstanceOf(CliError);
		await expect(
			main(['rotate', 'extra', '--file', join(dir, 'x.json')]),
		).rejects.toThrow('unexpected argument extra');
		await expect(
			main(['frobnicate', '--file', join(dir, 'x.json')]),
		).rejects.toBeInstanceOf(CliError);
	});
});
