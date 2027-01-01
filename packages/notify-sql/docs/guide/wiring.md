# Wiring the store

## Create the tables

The tables are a migration in the form `@softistx/sql/migrate` takes. `migrate()` reads one directory, so re-export the function from a file of your own:

```ts
// migrations/20270101000000_notify.ts
export { createNoticeTables as up } from '@softistx/notify-sql/migrations';
```

```ts
import { migrate } from '@softistx/sql/migrate';

await migrate({ url, dir: 'migrations' }); // a deployment step
```

It runs once, in its own transaction, and is recorded like your other migrations. `@softistx/sql` checksums your one-line file, not the function behind it, so this package never edits a function it shipped: a table change arrives as a new function, named in the release notes, that you add as a new file.

## Hand the store to the core

```ts
const db = createDb(url);
const store = createNoticeStore(db);
const notify = createNotify({ store /* ... */ });
```

`createNoticeStore` sends nothing; the `Db` is the one you already opened. It uses the server's `search_path`, so the tables live wherever your migrations put them.

## Partitions

```ts
const a = createNoticeStore(db, { partition: 'issuer-a' });
const b = createNoticeStore(db, { partition: 'issuer-b' });
```

The tables are shared and every row carries its partition, so there is nothing more to migrate. A partition is a non-empty string; an empty or non-string one throws a `TypeError` at construction.

## What a failure looks like

Every method runs inside one wrapper: an absence is `null` (or `false`, or `[]` where the port says so), and any rejection of the database becomes `StoreFailure`. Nothing answers `null` for an outage.

```ts
import { StoreFailure } from '@softistx/notify';
import { DatabaseError } from '@softistx/sql';

try {
	await store.countUnread(me);
} catch (error) {
	if (error instanceof StoreFailure && error.cause instanceof DatabaseError) {
		console.error(error.cause.sqlState, error.cause.constraint);
	}
}
```

The `cause` of a database refusal is a `DatabaseError` without the server's detail or the driver's own error, which quote row values.

## Testing

A schematic snippet (the helper names are yours to write):

```ts
import { describeNoticeStore } from '@softistx/notify/testing';
import { createTestDatabases } from '@softistx/sql/testing';

const databases = await createTestDatabases({ migrations: 'migrations' });

describe.skipIf(!databases.available)('PostgreSQL', () => {
	const server = databases.useTestDb();
	let db: Db;

	describeNoticeStore('PostgreSQL', async () => {
		db = createDb(server.url);
		await emptyTheFourTables(db);
		return createNoticeStore(db);
	}, { breakStore: () => db.close() });
});
```

The package's own specs do this on a real PostgreSQL 17, named by `NOTIFY_POSTGRES_URL` (a role that may create databases). Without a server they are skipped, and fail in CI.
