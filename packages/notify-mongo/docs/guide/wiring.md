# Wiring the store

## Deploy the collections once

```ts
import { syncNoticeStore } from '@softistx/notify-mongo';

const report = await syncNoticeStore(db); // needs dbAdmin; run it at deploy time
```

It creates `notifyNotices`, `notifyPreferences` and `notifyPushSubscriptions` with their `$jsonSchema` validators and indexes, and returns what it changed. A second run changes nothing. An application that deploys with `@softistx/mongo`'s `syncAll(db)` can import the definitions instead:

```ts
import {
	notifyNotices,
	notifyPreferences,
	notifyPushSubscriptions,
} from '@softistx/notify-mongo';
```

Importing them registers the names, so `syncAll(db)` creates them with the application's own collections.

## Hand the store to the core

```ts
const store = createNoticeStore(db);
const notify = createNotify({ store /* ... */ });
```

`createNoticeStore` connects to nothing and sends nothing; the `Db` is the one you already opened.

## Partitions

```ts
await syncNoticeStore(db, { partition: 'issuer-a' });
const a = createNoticeStore(db, { partition: 'issuer-a' });
const b = createNoticeStore(db, { partition: 'issuer-b' });
```

One layout, three more collections (`partitionedNotifyNotices`, `partitionedNotifyPreferences`, `partitionedNotifyPushSubscriptions`), shared by every partition and left alongside the default ones. A partition is a non-empty string; an empty or non-string one throws a `TypeError` at construction.

## What a failure looks like

Every method runs inside one wrapper: an absence is `null` (or `false`, or `[]` where the port says so), and any rejection of the driver becomes `StoreFailure` with the driver error as `cause`. Nothing answers `null` for an outage.

```ts
import { StoreFailure } from '@softistx/notify';

try {
	await store.countUnread(me);
} catch (error) {
	if (error instanceof StoreFailure) console.error(error.cause);
}
```

The class is the core's, imported from the peer you installed, so `instanceof` holds across the two packages.

## Testing

A schematic snippet (the helper names are yours to write):

```ts
import { describeNoticeStore } from '@softistx/notify/testing';

describeNoticeStore('MongoDB', async () => {
	await clearThreeCollections(db);
	return createNoticeStore(db);
}, { breakStore: () => failEveryCommandWithCode91() });
```

The package's own specs start a single-node replica set with `mongodb-memory-server-core` and make the server itself refuse commands with a `failCommand` fail point (code 91), so what is proven is what the adapter does with a real driver error.
