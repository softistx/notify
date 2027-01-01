# @softistx/notify-sql

The PostgreSQL store for [`@softistx/notify`](../notify/README.md): the core's `NoticeStore` port over four tables, on `@softistx/sql`.

## Install

```sh
bun add @softistx/notify-sql @softistx/notify @softistx/sql zod
```

`@softistx/notify`, `@softistx/sql` (`>=1.1.1 <2`) and `zod` (>=4.6.5) are peers: your application decides their versions, and there is one copy of each at run time. The store needs Bun (`@softistx/sql` runs on `Bun.SQL`) and PostgreSQL 17, the version it is tested against. It defines no error class; a failure is the core's own `StoreFailure`.

## Usage

Add one file to the migrations directory you already give `migrate()`:

```ts
// migrations/20270101000000_notify.ts
export { createNoticeTables as up } from '@softistx/notify-sql/migrations';
```

Then hand the store your database:

```ts
import { createNotify } from '@softistx/notify';
import { createNoticeStore } from '@softistx/notify-sql';
import { createDb } from '@softistx/sql';

const db = createDb(process.env.DATABASE_URL ?? '');

const notify = createNotify({
	store: createNoticeStore(db),
	// catalogue, dispatcher, render, recipients, push, mail ...
});
```

Date the file with the moment you add it: `migrate()` refuses a file older than one already applied.

## API

| Export | What it is |
| --- | --- |
| `createNoticeStore(db, { partition? })` | The `NoticeStore` over a `@softistx/sql` `Db`. Sends nothing at construction. |
| `createNoticeTables(tx)` (`./migrations`) | The first migration: the four tables and their indexes. |
| `PartitionOption`, `NoticeStoreOptions` | The types of the `{ partition? }` option. |

The store passes `describeNoticeStore` from `@softistx/notify/testing` against a real PostgreSQL, plain and partitioned.

## Tables

| Table | Holds |
| --- | --- |
| `notify_notices` | One row per notice, keyed by `(partition, id)`. `data` is `json`, kept as written. |
| `notify_preferences` | One row per recipient: `show_previews`, `seen_up_to`, `quiet_hours`, `mail_digest`. |
| `notify_preference_overrides` | One row per `(type, channel)` the recipient chose. Defaults are never stored. |
| `notify_push_subscriptions` | One row per device, keyed by `(partition, endpoint_key)`, the SHA-256 of the endpoint. |

Column names are `snake_case`, as PostgreSQL folds unquoted identifiers; the port's types stay `camelCase`.

A change to the tables ships as a new function in `./migrations`, never as an edit of one you already ran. Add it as a new file when a release says so.

## Indexes

| Index | Serves |
| --- | --- |
| `notify_notices_centre` | `listNotices` and its cursor, newest first |
| `notify_notices_unread` | `countUnread`, `markRead`, the unread listing |
| `notify_notices_held_push`, `notify_notices_pushed_with` | `claimHeldPush`, `listPushedWith` |
| `notify_notices_held_mail`, `notify_notices_mailed_with` | `claimMailDigest`, `findHeldMail`, `claimHeldMail`, `listMailedWith` |
| `notify_push_subscriptions_recipient` | `listSubscriptions` |
| `notify_push_subscriptions_id` (unique) | `getSubscription`, `deleteSubscription`, `markSubscriptionSuccess` |

## Partitions

`createNoticeStore(db, { partition: 'issuer-a' })` keeps several pools in one database. The tables are the same: every row carries its `partition` (`''` without the option) and every key and index leads with it. Two partitions never see each other's notices, preferences or subscriptions, and an id or an endpoint is unique inside its partition. No separate migration is needed.

## Traps

- **A claim is one statement that locks its rows** (`for update`, in insertion order), so concurrent callers share nothing and never deadlock one another. It needs the default `read committed` isolation.
- **Same-instant notices come later-inserted first**, by a `bigint` identity column taken at insertion.
- **The cursor is a notice id.** An `after` that matches no in-app notice of the recipient returns no rows; a notice since marked read still anchors an unread listing.
- **At most 10 subscriptions per recipient is the core's rule.** The store trims nothing itself.
- **A subscription `id` is unique across endpoints.** Reusing it on another endpoint is refused with `StoreFailure`.
- **PostgreSQL text cannot hold U+0000.** An id holding it matches nothing. A notice's `data` and an override's type may hold it; any other field holding it is refused with `StoreFailure`.
- **The error's `cause` is reduced.** It keeps the `sqlState`, constraint, table and columns, and drops the server's detail and the driver's error, which quote row values such as an address or an endpoint.
- **Do not pass a transaction.** The store takes the `Db`, and opens its own transactions.

## Documentation

See [docs/](docs/README.md).

## Licence

MIT
