import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import {
	chmod,
	mkdir,
	mkdtemp,
	rm,
	symlink,
	writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadVapidKeyFile } from './keyfile';
import { makeFile } from './keyfile.fixtures';
import { WebPushConfigError } from './keys';

let dir = '';
beforeAll(async () => {
	dir = await mkdtemp(join(tmpdir(), 'push-keyfile-'));
});
afterAll(() => rm(dir, { recursive: true, force: true }));

async function put(
	name: string,
	content: unknown,
	mode = 0o600,
): Promise<string> {
	const path = join(dir, name);
	await writeFile(
		path,
		typeof content === 'string' ? content : JSON.stringify(content),
		{ mode },
	);
	await chmod(path, mode);
	return path;
}

async function problemsOf(path: string): Promise<string[]> {
	try {
		await loadVapidKeyFile(path);
	} catch (error) {
		expect(error).toBeInstanceOf(WebPushConfigError);
		return (error as WebPushConfigError).problems;
	}
	throw new Error('expected a WebPushConfigError');
}

describe('loadVapidKeyFile', () => {
	test('an absent file is null', async () => {
		expect(await loadVapidKeyFile(join(dir, 'absent.json'))).toBeNull();
	});

	test('loads a ring: first key current, older keys kept', async () => {
		const file = await makeFile('new', 'old');
		const ring = await loadVapidKeyFile(await put('ok.json', file));
		expect(ring?.kids).toEqual(['new', 'old']);
		expect(ring?.current).toEqual({
			kid: 'new',
			publicKey: file.keys[0]?.publicKey as string,
		});
		expect(ring?.get('old')?.privateKey).toBe(
			file.keys[1]?.privateKey as string,
		);
		expect(ring?.get('old')?.subject).toBe(file.subject);
		expect(ring?.get('missing')).toBeNull();
	});

	test('rejects malformed JSON', async () => {
		expect(await problemsOf(await put('bad.json', '{nope'))).toEqual([
			'the key file is not valid JSON',
		]);
	});

	test('lists every shape problem', async () => {
		const problems = await problemsOf(
			await put('shape.json', {
				format: 2,
				subject: 'mailto:ops@example.com',
				keys: [{ kid: ' ', publicKey: 1 }],
			}),
		);
		expect(problems).toContain('format must be 1');
		expect(problems).toContain('keys[0].kid must be a non-empty string');
		expect(problems).toContain('keys[0].publicKey must be a non-empty string');
		expect(problems).toContain('keys[0].createdAt must be a non-empty string');
	});

	test('rejects an empty key list', async () => {
		const problems = await problemsOf(
			await put('empty.json', { format: 1, subject: 'mailto:a@b.c', keys: [] }),
		);
		expect(problems).toContain('keys must be a non-empty array');
	});

	test('rejects a duplicate kid', async () => {
		const file = await makeFile('a', 'b');
		(file.keys[1] as { kid: string }).kid = 'a';
		expect(await problemsOf(await put('dup.json', file))).toEqual([
			'keys[1].kid "a" is a duplicate',
		]);
	});

	test('rejects a public key that does not match its private key', async () => {
		const file = await makeFile('a', 'b');
		(file.keys[1] as { publicKey: string }).publicKey = (
			file.keys[0] as { publicKey: string }
		).publicKey;
		const problems = await problemsOf(await put('mismatch.json', file));
		expect(problems).toHaveLength(1);
		expect(problems[0]).toStartWith('keys[1]: publicKey does not match');
	});

	test('a problem never carries a key', async () => {
		const file = await makeFile('a');
		file.subject = 'ftp://nope';
		const problems = await problemsOf(await put('subject.json', file));
		const key = (file.keys[0] as { privateKey: string }).privateKey;
		expect(problems.join()).not.toContain(key);
	});

	test.skipIf(process.platform === 'win32')(
		'rejects a mode wider than 0600',
		async () => {
			const path = await put('wide.json', await makeFile('a'), 0o640);
			const problems = await problemsOf(path);
			expect(problems[0]).toContain('0640');
			expect(problems[0]).toContain('0600');
			await chmod(path, 0o400);
			expect(await loadVapidKeyFile(path)).not.toBeNull();
		},
	);

	test.skipIf(process.platform === 'win32')(
		'follows a symlink to a 0600 file and refuses one to a 0644 file',
		async () => {
			const good = await put('target-good.json', await makeFile('a'));
			const bad = await put('target-bad.json', await makeFile('a'), 0o644);
			await symlink(good, join(dir, 'link-good.json'));
			await symlink(bad, join(dir, 'link-bad.json'));
			expect(
				(await loadVapidKeyFile(join(dir, 'link-good.json')))?.kids,
			).toEqual(['a']);
			expect((await problemsOf(join(dir, 'link-bad.json')))[0]).toContain(
				'0644',
			);
		},
	);

	test('refuses a directory', async () => {
		const path = join(dir, 'a-directory');
		await mkdir(path);
		expect(await problemsOf(path)).toEqual([
			'the key file is not a regular file',
		]);
	});

	test.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
		'reports an open error such as EACCES',
		async () => {
			const path = await put('locked.json', await makeFile('a'), 0o000);
			expect(await problemsOf(path)).toEqual([
				'cannot open the key file: EACCES',
			]);
		},
	);
});
