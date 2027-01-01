import type { NoticeStore } from '@softistx/notify';
import { claim } from './claim';
import { NOTICE_COLUMNS, type NoticeRow, toNotice } from './notice-records';
import { type Querier, storable } from './querier';
import { run } from './translate';

type CentreMethods = Pick<
	NoticeStore,
	'insertNotice' | 'getNotice' | 'listNotices' | 'countUnread' | 'markRead'
>;

const CENTRE = 'n.partition = $1 and n.iss = $2 and n.sub = $3 and n.in_app';

/** Recording a notice, and the in-app centre. */
export function noticeMethods(sql: Querier, partition: string): CentreMethods {
	return {
		insertNotice: (notice) =>
			run('insertNotice', async () => {
				await sql.query(
					`insert into notify_notices (partition, id, iss, sub, type, ref,
						data, in_app, read_at, created_at, push_hold, pushed_with,
						mail_hold, mailed_with)
					values ($1, $2, $3, $4, $5, $6, $7::text::json, $8, $9, $10, $11,
						$12, $13, $14)`,
					[
						partition,
						notice.id,
						notice.iss,
						notice.sub,
						notice.type,
						notice.ref,
						JSON.stringify(notice.data),
						notice.inApp,
						notice.readAt,
						notice.createdAt,
						notice.pushHold ?? null,
						notice.pushedWith ?? null,
						notice.mailHold ?? null,
						notice.mailedWith ?? null,
					],
				);
			}),

		getNotice: (id) =>
			run('getNotice', async () => {
				if (!storable(id)) return null;
				const [row] = await sql.query<NoticeRow>(
					`select ${NOTICE_COLUMNS} from notify_notices n
					where n.partition = $1 and n.id = $2`,
					[partition, id],
				);
				return row === undefined ? null : toNotice(row);
			}),

		listNotices: (recipient, { first, after, unread }) =>
			run('listNotices', async () => {
				if (after !== undefined && !storable(after)) return [];
				const params: unknown[] = [partition, recipient.iss, recipient.sub];
				const filters = [CENTRE];
				if (unread) filters.push('n.read_at is null');
				let anchor = '';
				if (after !== undefined) {
					params.push(after);
					// The cursor's notice is looked up whether it was read since or
					// not; one that is not in this centre matches no row.
					anchor = `join (
						select created_at, seq from notify_notices
						where partition = $1 and iss = $2 and sub = $3 and in_app
							and id = $4
					) a on (n.created_at, n.seq) < (a.created_at, a.seq)`;
				}
				params.push(first + 1);
				const rows = await sql.query<NoticeRow>(
					`select ${NOTICE_COLUMNS} from notify_notices n ${anchor}
					where ${filters.join(' and ')}
					order by n.created_at desc, n.seq desc
					limit $${params.length}`,
					params,
				);
				return rows.map(toNotice);
			}),

		countUnread: (recipient) =>
			run('countUnread', async () => {
				const [row] = await sql.query<{ count: number }>(
					`select count(*)::int as count from notify_notices n
					where ${CENTRE} and n.read_at is null`,
					[partition, recipient.iss, recipient.sub],
				);
				return row?.count ?? 0;
			}),

		markRead: (recipient, ids, at) =>
			run('markRead', () => {
				const params: unknown[] = [partition, recipient.iss, recipient.sub, at];
				let chosen = '';
				if (ids !== 'all') {
					params.push(JSON.stringify(ids.filter(storable)));
					chosen = `and id in (
						select json_array_elements_text($5::text::json)
					)`;
				}
				return claim(
					sql,
					'read_at = $4',
					`in_app and read_at is null ${chosen}`,
					params,
				);
			}),
	};
}
