import { describe, expect, test } from 'bun:test';
import { StoreFailure } from '@softistx/notify';
import { DatabaseError } from '@softistx/sql';
import { testDatabases } from '../test/database';
import { ADA, notice, subscription } from '../test/fixtures';
import { useStores } from '../test/stores';

const databases = await testDatabases();

/** The error a call rejects with. */
async function refusal(call: Promise<unknown>): Promise<StoreFailure> {
	const error = await call.then(
		() => undefined,
		(thrown: unknown) => thrown,
	);
	if (!(error instanceof StoreFailure)) throw new Error('no StoreFailure');
	return error;
}

describe.skipIf(!databases.available)('PostgreSQL, refusals', () => {
	const stores = useStores(databases.useTestDb());

	test('an id of another endpoint is refused, naming no endpoint or key', async () => {
		const store = await stores.fresh();
		await store.upsertSubscription(subscription(ADA));
		const failure = await refusal(
			store.upsertSubscription(
				subscription(ADA, { endpoint: 'https://push.example/secret' }),
			),
		);
		expect(failure.cause).toBeInstanceOf(DatabaseError);
		const shown = Bun.inspect(failure, { depth: 8 });
		expect(shown).toContain('notify_push_subscriptions_id');
		expect(shown).not.toContain('push.example');
		expect(shown).not.toContain('auth-value');
		expect(shown).not.toContain('Key (');
	});

	test('a row the server refuses leaves none of its values in the error', async () => {
		const store = await stores.fresh();
		const failure = await refusal(
			store.insertNotice(
				notice(ADA, {
					data: { mail: 'reader@mail.example' },
					createdAt: undefined as unknown as Date,
				}),
			),
		);
		expect(Bun.inspect(failure, { depth: 8 })).not.toContain(
			'reader@mail.example',
		);
	});

	test('a missing table is a StoreFailure, never null or empty', async () => {
		const store = await stores.fresh();
		await stores.db().query('alter table notify_notices rename to elsewhere');
		await refusal(store.getNotice('n-1'));
		await refusal(store.countUnread(ADA));
		await refusal(store.markRead(ADA, 'all', new Date()));
		await stores.db().query('alter table elsewhere rename to notify_notices');
	});
});
