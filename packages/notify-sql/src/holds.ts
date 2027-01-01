import type { Notice, NoticeStore, Recipient } from '@softistx/notify';
import { claim } from './claim';
import { NOTICE_COLUMNS, type NoticeRow, toNotice } from './notice-records';
import type { Querier } from './querier';
import { run } from './translate';

type HoldMethods = Pick<
	NoticeStore,
	| 'claimHeldPush'
	| 'listPushedWith'
	| 'claimMailDigest'
	| 'findHeldMail'
	| 'claimHeldMail'
	| 'listMailedWith'
>;

/** The held pushes and mails: claiming them once, and reading what was claimed. */
export function holdMethods(sql: Querier, partition: string): HoldMethods {
	const of = (recipient: Recipient) => [
		partition,
		recipient.iss,
		recipient.sub,
	];

	/** The recipient's notices carried by one lead, oldest first. */
	const carriedBy = async (
		column: 'pushed_with' | 'mailed_with',
		recipient: Recipient,
		lead: string,
	): Promise<Notice[]> => {
		const rows = await sql.query<NoticeRow>(
			`select ${NOTICE_COLUMNS} from notify_notices n
			where n.partition = $1 and n.iss = $2 and n.sub = $3 and n.${column} = $4
			order by n.created_at, n.seq`,
			[...of(recipient), lead],
		);
		return rows.map(toNotice);
	};

	return {
		claimHeldPush: (recipient, { hold, type, leadId }) =>
			run('claimHeldPush', () => {
				const params: unknown[] = [...of(recipient), leadId, hold];
				if (type !== undefined) params.push(type);
				return claim(
					sql,
					'pushed_with = $4',
					`push_hold = $5 and pushed_with is null and read_at is null
						${type === undefined ? '' : 'and type = $6'}`,
					params,
				);
			}),

		listPushedWith: (recipient, leadId) =>
			run('listPushedWith', () => carriedBy('pushed_with', recipient, leadId)),

		claimMailDigest: (recipient, { leadKey, before }) =>
			run('claimMailDigest', () =>
				claim(
					sql,
					'mailed_with = $4',
					`mail_hold = 'digest' and mailed_with is null and created_at < $5`,
					[...of(recipient), leadKey, before],
				),
			),

		findHeldMail: (recipient) =>
			run('findHeldMail', async () => {
				const [row] = await sql.query<NoticeRow>(
					`select ${NOTICE_COLUMNS} from notify_notices n
					where n.partition = $1 and n.iss = $2 and n.sub = $3
						and n.mail_hold = 'group' and n.mailed_with is null
					order by n.created_at, n.seq
					limit 1`,
					of(recipient),
				);
				return row === undefined ? null : toNotice(row);
			}),

		claimHeldMail: (recipient, { leadId }) =>
			run('claimHeldMail', () =>
				claim(
					sql,
					'mailed_with = $4',
					`mail_hold = 'group' and mailed_with is null`,
					[...of(recipient), leadId],
				),
			),

		listMailedWith: (recipient, leadKey) =>
			run('listMailedWith', () => carriedBy('mailed_with', recipient, leadKey)),
	};
}
