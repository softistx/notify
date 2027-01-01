import { describe, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { migrate } from '@softistx/sql/migrate';
import { applicationMigrations, testDatabases } from '../test/database';
import { createNoticeTables } from './migrations';

const databases = await testDatabases();

describe('the migration', () => {
	// A shipped function is never edited: applications already ran it, and
	// `migrate()` only checksums their own one-line file. A change to the
	// tables is a new function, with its own pin.
	test('createNoticeTables sends what it shipped with', async () => {
		const sent: string[] = [];
		await createNoticeTables({
			query: async (text) => {
				sent.push(text);
				return [];
			},
		});
		expect(createHash('sha256').update(sent.join(';')).digest('hex')).toBe(
			'21fc751d77ff52764a6681edd97f3ddfc02aec65fca8abdf4cb84b52f3ca7a1f',
		);
	});
});

describe.skipIf(!databases.available)('the migration, on PostgreSQL', () => {
	const server = databases.useTestDb();

	test('is already applied, and applying again changes nothing', async () => {
		const result = await migrate({
			url: server.url,
			dir: await applicationMigrations(),
		});
		expect(result).toEqual({ applied: [], skipped: 1 });
	});
});
