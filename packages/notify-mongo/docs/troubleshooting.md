# Troubleshooting

## `StoreFailure: <method>: the store could not answer`

Any driver error: a lost connection, a server selection timeout, a failed write. `error.cause` holds the driver's error. Retry the call (the delivery job retries by itself); do not treat it as an absence.

## `TypeError: createNoticeStore: partition must be a non-empty string`

`{ partition }` was given as an empty string or a non-string. Leave the key out for the default layout, or pass the pool's name.

## `StoreFailure` with `Document failed validation`

The collection's `$jsonSchema` validator refused a document, which means the adapter and the deployed validator disagree (an old `syncNoticeStore` run). Run `syncNoticeStore(db)` again after upgrading the package.

## `StoreFailure` with `BSONVersionError: Unsupported BSON version, bson types must be from bson 8.x.x`

On `mongodb` 8, a BSON value made by a `bson` 7 reached a write, usually an `ObjectId` or another BSON type inside a notice's `data`. Import BSON types from `mongodb`, not from a `bson` installed on its own, and keep one copy of the driver in the tree (`bun why bson` finds the other).

```ts
import { ObjectId } from 'mongodb'; // not from 'bson'
```

## A held push is released late, or the claim is slow

A held push (quiet hours, a grouping window) claims the recipient's notices
through the `recipientHeld` and `recipientCarriedBy` indexes, added with push
holding. A deployment that did not run `syncNoticeStore(db)` again lacks them
and the claim scans the collection. Run it at the deploy.

## A daily digest claim is slow

The digest claims a recipient's notices through the `recipientMailHeld` and
`recipientMailedBy` indexes, added with the daily mail digest. A deployment that
did not run `syncNoticeStore(db)` again lacks them and the claim scans the
collection. Run it at the deploy. Notices written before the upgrade have no
`mailHold` and are never held, so they stay valid.

## Lists are slow, or `listNotices` scans the collection

The indexes are missing: `syncNoticeStore` was never run on this database (or, with a partition, on the partitioned layout). Run it at deploy time; it reports what it created.

## A partitioned store sees nothing

The partitioned layout lives in its own collections. Data written by `createNoticeStore(db)` is not visible from `createNoticeStore(db, { partition })`, and the other way round.

## `Error: a stored _id does not belong to this partition`

A document read through a partitioned store has an `_id` that is not `JSON.stringify([partition, id])` for that partition: the collection holds data written by another partition or by the unpartitioned layout. Partitioned data lives in the `partitioned*` collections only; do not write to them by hand, and check that the `partition` name is the one the data was written with.
