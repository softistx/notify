# Troubleshooting

## `StoreFailure: <method>: the store could not answer`

Any database error: a lost connection, a closed pool, a timeout, a refused write. `error.cause` is a `DatabaseError` carrying the `sqlState`. Retry the call (the delivery job retries by itself); do not treat it as an absence.

## `StoreFailure` with `relation "notify_notices" does not exist`

The tables were never created in this database or schema. Add the migration file (see the [guide](./guide/wiring.md#create-the-tables)) and run `migrate()`, and check that the store's connection has the same `search_path`.

## `StoreFailure` with `duplicate key value violates unique constraint "notify_push_subscriptions_id"`

A subscription was upserted with the `id` of a subscription on another endpoint. Give a new device a new id.

## `StoreFailure` with `duplicate key value violates unique constraint "notify_notices_pkey"`

A notice id was inserted twice. Notice ids come from the core and are random; an application inserting its own must keep them unique within a partition.

## `TypeError: createNoticeStore: partition must be a non-empty string`

`{ partition }` was given as an empty string or a non-string. Leave the key out for the default, or pass the pool's name.

## `migrate()` refuses the notify file as `out-of-order`

The file is dated before a migration already applied. Rename it with the current date and time.

## A partitioned store sees nothing

Rows carry their partition. What `createNoticeStore(db)` wrote is not visible from `createNoticeStore(db, { partition })`, and the other way round.
