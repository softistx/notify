/** Stores over a spec file's database, emptied between tests. */

import { afterAll } from 'bun:test';
import type { NoticeStore } from '@softistx/notify';
import { createDb, type Db } from '@softistx/sql';
import { createNoticeStore, type NoticeStoreOptions } from '../src';

const TABLES = [
	'notify_notices',
	'notify_preferences',
	'notify_preference_overrides',
	'notify_push_subscriptions',
];

export interface Stores {
	/** Empties the tables and gives a store over a new pool. */
	fresh(): Promise<NoticeStore>;
	/** The pool of the last store. */
	db(): Db;
}

export function useStores(
	server: { readonly url: string },
	options: NoticeStoreOptions = {},
): Stores {
	let pool: Db | undefined;
	afterAll(async () => {
		await pool?.close();
	});
	const db = (): Db => {
		if (pool === undefined) throw new Error('call fresh() first');
		return pool;
	};
	return {
		db,
		async fresh() {
			await pool?.close();
			pool = createDb({ url: server.url, max: 8 });
			await db().query(`truncate ${TABLES.join(', ')}`);
			return createNoticeStore(db(), options);
		},
	};
}

/** Opens the pool's connections, so that parallel calls really run in parallel. */
export async function warmUp(db: Db): Promise<void> {
	await Promise.all(
		Array.from({ length: 8 }, () => db.query('select pg_sleep(0.05)')),
	);
}
