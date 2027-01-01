import { describe } from 'bun:test';
import { describeNoticeStore } from '@softistx/notify/testing';
import { testDatabases } from '../test/database';
import { useStores } from '../test/stores';

const databases = await testDatabases();

for (const [name, options] of [
	['PostgreSQL', {}],
	['PostgreSQL, partitioned', { partition: 'a' }],
] as const) {
	describe.skipIf(!databases.available)(name, () => {
		const stores = useStores(databases.useTestDb(), options);

		describeNoticeStore(name, () => stores.fresh(), {
			// The pool closed under the store: every later query fails in the
			// driver, as when the server is gone.
			breakStore: () => stores.db().close(),
		});
	});
}
