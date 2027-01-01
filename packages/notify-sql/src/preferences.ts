import type { NoticeStore, Recipient } from '@softistx/notify';
import {
	overrideKey,
	type PreferenceRow,
	toPreferences,
} from './preference-records';
import type { Database } from './querier';
import { run } from './translate';

type PreferenceMethods = Pick<
	NoticeStore,
	| 'getPreferences'
	| 'setOverrides'
	| 'setShowPreviews'
	| 'advanceSeenUpTo'
	| 'setQuietHours'
	| 'setMailDigest'
>;

type Changes = Parameters<NoticeStore['setOverrides']>[1];

/**
 * One change per (type, channel), the last one winning, in a fixed order so
 * two concurrent calls lock the rows the same way.
 */
function latest(changes: Changes) {
	const byKey = new Map(
		changes.map(({ type, channel, value }) => {
			const row = { type: overrideKey(type), channel, value };
			return [JSON.stringify([row.type, channel]), row] as const;
		}),
	);
	return [...byKey.keys()].sort().flatMap((key) => byKey.get(key) ?? []);
}

export function preferenceMethods(
	sql: Database,
	partition: string,
): PreferenceMethods {
	const of = (recipient: Recipient) => [
		partition,
		recipient.iss,
		recipient.sub,
	];

	/**
	 * Writes one column, creating the recipient's row if needed. `assign` sees
	 * the stored row as `p` and the new value as `excluded`.
	 */
	const put = async (
		column: string,
		cast: string,
		assign: string,
		recipient: Recipient,
		value: unknown,
	): Promise<void> => {
		await sql.query(
			`insert into notify_preferences as p (partition, iss, sub, ${column})
			values ($1, $2, $3, $4${cast})
			on conflict (partition, iss, sub) do update set ${column} = ${assign}`,
			[...of(recipient), value],
		);
	};

	return {
		getPreferences: (recipient) =>
			run('getPreferences', async () => {
				const [row] = await sql.query<PreferenceRow>(
					`select p.show_previews as "showPreviews",
						p.seen_up_to as "seenUpTo", p.quiet_hours as "quietHours",
						p.mail_digest as "mailDigest",
						(select json_agg(json_build_object(
								'type', o.type, 'channel', o.channel, 'value', o.value))
							from notify_preference_overrides o
							where o.partition = $1 and o.iss = $2 and o.sub = $3
						) as overrides
					from notify_preferences p
					where p.partition = $1 and p.iss = $2 and p.sub = $3`,
					of(recipient),
				);
				return row === undefined ? null : toPreferences(row);
			}),

		setOverrides: (recipient, changes) =>
			run('setOverrides', () => {
				const rows = JSON.stringify(latest(changes));
				return sql.transaction(async (tx) => {
					// Creates the row or locks it: one writer per recipient at a time.
					await tx.query(
						`insert into notify_preferences (partition, iss, sub)
						values ($1, $2, $3)
						on conflict (partition, iss, sub)
						do update set partition = excluded.partition`,
						of(recipient),
					);
					await tx.query(
						`delete from notify_preference_overrides o
						using json_to_recordset($4::text::json)
							as c(type text, channel text, value boolean)
						where o.partition = $1 and o.iss = $2 and o.sub = $3
							and o.type = c.type and o.channel = c.channel
							and c.value is null`,
						[...of(recipient), rows],
					);
					await tx.query(
						`insert into notify_preference_overrides
							(partition, iss, sub, type, channel, value)
						select $1, $2, $3, c.type, c.channel, c.value
						from json_to_recordset($4::text::json)
							as c(type text, channel text, value boolean)
						where c.value is not null
						on conflict (partition, iss, sub, type, channel)
						do update set value = excluded.value`,
						[...of(recipient), rows],
					);
				});
			}),

		setShowPreviews: (recipient, value) =>
			run('setShowPreviews', () =>
				put('show_previews', '', 'excluded.show_previews', recipient, value),
			),

		setQuietHours: (recipient, quietHours) =>
			run('setQuietHours', () => {
				const value =
					quietHours === null
						? null
						: JSON.stringify({
								start: quietHours.start,
								end: quietHours.end,
								timeZone: quietHours.timeZone,
							});
				return put(
					'quiet_hours',
					'::text::json',
					'excluded.quiet_hours',
					recipient,
					value,
				);
			}),

		setMailDigest: (recipient, mailDigest) =>
			run('setMailDigest', () => {
				const value =
					mailDigest === null
						? null
						: JSON.stringify({
								hour: mailDigest.hour,
								timeZone: mailDigest.timeZone,
							});
				return put(
					'mail_digest',
					'::text::json',
					'excluded.mail_digest',
					recipient,
					value,
				);
			}),

		advanceSeenUpTo: (recipient, upTo) =>
			run('advanceSeenUpTo', () =>
				// `greatest` ignores a null, and moves the date forward only.
				put(
					'seen_up_to',
					'',
					'greatest(p.seen_up_to, excluded.seen_up_to)',
					recipient,
					upTo,
				),
			),
	};
}
