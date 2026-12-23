# @softistx/notify-mongo

The MongoDB store for [`@softistx/notify`](../notify/README.md): the core's `NoticeStore` port over one database, on `@softistx/mongo`.

## Install

```sh
bun add @softistx/notify-mongo @softistx/notify @softistx/mongo mongodb zod
```

`@softistx/notify`, `@softistx/mongo`, `mongodb` (`>=7.0.0 <9`: driver 7 and driver 8) and `zod` (>=4.6.5) are peers: your application decides their versions, and there is one copy of each at run time. Driver 8 needs `@softistx/mongo` 0.36.0 or later, and Node.js 22.24 or later where the code runs on Node. The store defines no error class; a failure is the core's own `StoreFailure`.

## Usage

```ts
import { createNotify } from '@softistx/notify';
import { createNoticeStore, syncNoticeStore } from '@softistx/notify-mongo';

await syncNoticeStore(db); // a deployment step: collections, validators, indexes

const notify = createNotify({
	store: createNoticeStore(db),
	// catalogue, dispatcher, render, recipients, push, mail ...
});
```

## API

| Export | What it is |
| --- | --- |
| `createNoticeStore(db, { partition? })` | The `NoticeStore` over a driver `Db`. Connects to nothing at construction. |
| `syncNoticeStore(db, { partition?, ...SyncOptions })` | Creates the three collections, their validators and their indexes, and reports what it changed. A second run sends nothing. |
| `notifyNotices`, `notifyPreferences`, `notifyPushSubscriptions` | The collection definitions, for `@softistx/mongo`'s `syncAll(db)` in an application that deploys with it. |
| `PartitionOption` | The type of the `{ partition? }` option both functions take. |
| `partitionedNotifyNotices`, `partitionedNotifyPreferences`, `partitionedNotifyPushSubscriptions`, `noticeCollections`, `partitionedNoticeCollections` | The partitioned layout's definitions and the two sets. |

The store passes `describeNoticeStore` from `@softistx/notify/testing`, against a real MongoDB, outages included.

### Collections

| Collection | Holds |
| --- | --- |
| `notifyNotices` | One document per notice. `_id` is the notice id. |
| `notifyPreferences` | One document per recipient, `_id` its key: only the overrides, `showPreviews`, `seenUpTo`, `quietHours` and `mailDigest`. Defaults are never stored. |
| `notifyPushSubscriptions` | One document per device. `_id` is the **endpoint**, `id` the port's id. |

### Indexes

| Collection | Index | Serves |
| --- | --- | --- |
| `notifyNotices` | `recipientNewestFirst`: `{ iss, sub, createdAt: -1, seq: -1 }`, partial on `inApp: true` | `listNotices` (read and unread, the cursor), `countUnread`, `markRead` (the unread filter runs over the same key) |
| `notifyNotices` | `recipientUnread`: the same key, partial on `inApp: true` and `readAt: null` | `countUnread`, `markRead` and the unread listing, which touch only the unread rows |
| `notifyNotices` | `recipientHeld`: `{ iss, sub, pushHold, type }`, partial on `pushHold` being a string | `claimHeldPush`, the release of a held push |
| `notifyNotices` | `recipientCarriedBy`: `{ iss, sub, pushedWith }`, partial on `pushedWith` being a string | `listPushedWith` |
| `notifyNotices` | `recipientMailHeld`: `{ iss, sub, mailHold, createdAt }`, partial on `mailHold` being a string | `claimMailDigest`, `findHeldMail`, `claimHeldMail`: the daily digest and the mail window |
| `notifyNotices` | `recipientMailedBy`: `{ iss, sub, mailedWith }`, partial on `mailedWith` being a string | `listMailedWith` |
| `notifyPushSubscriptions` | `idUnique`: `{ id: 1 }`, unique | `getSubscription`, `deleteSubscription`, `markSubscriptionSuccess` |
| `notifyPushSubscriptions` | `recipientOldest`: `{ iss, sub, createdAt: 1, seq: 1 }` | `listSubscriptions` |

An endpoint is unique because it is the `_id`; no second index is needed.

### Partitions

`createNoticeStore(db, { partition: 'issuer-a' })` keeps several pools in one database. It is opt-in and a different layout: run `syncNoticeStore(db, { partition: 'issuer-a' })` once (any partition name creates the same three `partitioned*` collections). Each document carries its `partition`, a string `_id` is `JSON.stringify([partition, id])`, and every index leads with `partition`. Two partitions never see each other's notices, preferences or subscriptions, and an endpoint is unique inside its partition. The default collections are left alone.

## Traps

- **Same-instant notices come later-inserted first through `seq`**, an `ObjectId` made when the notice is inserted (notice ids are random, so they cannot break a tie). An `ObjectId` is ordered inside one process; two processes inserting in the same second may order two same-instant notices either way. The order is stable once written, so a cursor never skips or repeats one.
- **The cursor is a notice id.** `listNotices` reads the anchor notice to find its place in `(createdAt, seq)`. An `after` that matches no in-app notice of the recipient returns no rows; a notice since marked read still anchors an unread listing.
- **At most 10 subscriptions per recipient is the core's rule**, applied after `upsertSubscription` through `listSubscriptions` (oldest first) and `deleteSubscription`. The store trims nothing itself.
- **Replacing by endpoint is one write** (`findOneAndReplace` with upsert on the endpoint `_id`), so the last subscriber owns it with no window of two owners. A replaced subscription gets a new `seq` and counts as the newest of its tie.
- **A type name is escaped into a field name** (`t:` prefix, `.` as `%2E`) so `comment.created` is safe as an override. Reading unescapes it; a type whose last override was cleared is not returned.
- **A subscription `id` is unique across endpoints.** Reusing the `id` of a subscription on another endpoint is refused with `StoreFailure`; the endpoint is the document's `_id`, the `id` a separate unique index.
- **Run `syncNoticeStore` at deploy time**, never per request: it needs `dbAdmin`. Without it the collections work, but unindexed, and the validators are missing.
- **Run `describeNoticeStore` against a real mongod**, not a mock. See the [guide](docs/guide/wiring.md#testing).

## Documentation

See [docs/](docs/README.md).

## Licence

MIT
