/**
 * The package's tables, as functions an application's own migration calls
 * (`@softistx/sql/migrate`):
 *
 * ```ts
 * // migrations/20270101000000_notify.ts
 * export { createNoticeTables as up } from '@softistx/notify-sql/migrations';
 * ```
 *
 * **Append-only.** A function a release shipped is never edited: a later
 * change is a new function, which the application adds as a new migration.
 */

import type { Querier } from './querier';

const NOTICES = [
	`create table notify_notices (
		partition text not null,
		id text not null,
		seq bigint generated always as identity,
		iss text not null,
		sub text not null,
		type text not null,
		ref text,
		data json not null,
		in_app boolean not null,
		read_at timestamptz,
		created_at timestamptz not null,
		push_hold text,
		pushed_with text,
		mail_hold text,
		mailed_with text,
		constraint notify_notices_pkey primary key (partition, id)
	)`,
	// The centre, newest first, and its cursor.
	`create index notify_notices_centre on notify_notices
		(partition, iss, sub, created_at desc, seq desc) where in_app`,
	// The unread count, the unread page and "mark all read".
	`create index notify_notices_unread on notify_notices
		(partition, iss, sub, created_at desc, seq desc)
		where in_app and read_at is null`,
	`create index notify_notices_held_push on notify_notices
		(partition, iss, sub, push_hold)
		where push_hold is not null and pushed_with is null and read_at is null`,
	`create index notify_notices_pushed_with on notify_notices
		(partition, iss, sub, pushed_with, created_at, seq)
		where pushed_with is not null`,
	`create index notify_notices_held_mail on notify_notices
		(partition, iss, sub, mail_hold, created_at, seq)
		where mail_hold is not null and mailed_with is null`,
	`create index notify_notices_mailed_with on notify_notices
		(partition, iss, sub, mailed_with, created_at, seq)
		where mailed_with is not null`,
];

const PREFERENCES = [
	`create table notify_preferences (
		partition text not null,
		iss text not null,
		sub text not null,
		show_previews boolean,
		seen_up_to timestamptz,
		quiet_hours json,
		mail_digest json,
		constraint notify_preferences_pkey primary key (partition, iss, sub)
	)`,
	`create table notify_preference_overrides (
		partition text not null,
		iss text not null,
		sub text not null,
		type text not null,
		channel text not null,
		value boolean not null,
		constraint notify_preference_overrides_pkey
			primary key (partition, iss, sub, type, channel)
	)`,
];

const SUBSCRIPTIONS = [
	// One owner per endpoint. The upsert also takes a lock per endpoint, since its
	// conflict target does not cover the id's index.
	`create table notify_push_subscriptions (
		partition text not null,
		endpoint_key text not null,
		id text not null,
		seq bigint generated always as identity,
		iss text not null,
		sub text not null,
		endpoint text not null,
		p256dh text not null,
		auth text not null,
		kid text,
		expiration_time double precision,
		user_agent text,
		created_at timestamptz not null,
		last_success_at timestamptz,
		constraint notify_push_subscriptions_pkey
			primary key (partition, endpoint_key),
		constraint notify_push_subscriptions_id unique (partition, id)
	)`,
	`create index notify_push_subscriptions_recipient on notify_push_subscriptions
		(partition, iss, sub, created_at, seq)`,
];

/** The first migration: the four `notify_*` tables and their indexes. */
export async function createNoticeTables(tx: Querier): Promise<void> {
	for (const statement of [...NOTICES, ...PREFERENCES, ...SUBSCRIPTIONS]) {
		await tx.query(statement);
	}
}
