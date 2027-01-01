/**
 * The specs' PostgreSQL: one throwaway database per spec file, built by the
 * documented path (an application's migration file and `migrate()`).
 *
 * `$NOTIFY_POSTGRES_URL` names the server (PostgreSQL 17 or later, a role that
 * may create databases). Unset, `@softistx/sql/testing`'s default is tried,
 * and the specs are skipped when nothing answers; in CI they fail instead.
 */

import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createTestDatabases } from '@softistx/sql/testing';

const ROOT = new URL('..', import.meta.url).pathname;

/**
 * A migrations directory holding what an application writes. The checksum in
 * the file makes a changed table definition build a new template.
 */
export async function applicationMigrations(): Promise<string> {
	const source = await readFile(join(ROOT, 'src/migrations.ts'), 'utf8');
	const checksum = createHash('sha256').update(source).digest('hex');
	const directory = join(ROOT, '.tmp', `migrations-${checksum.slice(0, 16)}`);
	await mkdir(directory, { recursive: true });
	await writeFile(
		join(directory, '20270101000000_notify.ts'),
		`// ${checksum}\nexport { createNoticeTables as up } from '../../src/migrations';\n`,
	);
	return directory;
}

export async function testDatabases() {
	const url = process.env['NOTIFY_POSTGRES_URL'];
	return createTestDatabases({
		...(url === undefined ? {} : { url }),
		migrations: await applicationMigrations(),
	});
}
