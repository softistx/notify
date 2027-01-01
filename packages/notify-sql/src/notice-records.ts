import type { MailHold, Notice, PushHold } from '@softistx/notify';

/** The columns of a notice under the names the row is read by. */
export const NOTICE_COLUMNS = `n.id, n.iss, n.sub, n.type, n.ref, n.data,
	n.in_app as "inApp", n.read_at as "readAt", n.created_at as "createdAt",
	n.push_hold as "pushHold", n.pushed_with as "pushedWith",
	n.mail_hold as "mailHold", n.mailed_with as "mailedWith"`;

export interface NoticeRow {
	readonly id: string;
	readonly iss: string;
	readonly sub: string;
	readonly type: string;
	readonly ref: string | null;
	readonly data: Record<string, unknown>;
	readonly inApp: boolean;
	readonly readAt: Date | null;
	readonly createdAt: Date;
	readonly pushHold: PushHold | null;
	readonly pushedWith: string | null;
	readonly mailHold: MailHold | null;
	readonly mailedWith: string | null;
}

/** A row as a notice: the four hold fields are there only when set. */
export function toNotice(row: NoticeRow): Notice {
	const { pushHold, pushedWith, mailHold, mailedWith, ...notice } = row;
	return {
		...notice,
		...(pushHold === null ? {} : { pushHold }),
		...(pushedWith === null ? {} : { pushedWith }),
		...(mailHold === null ? {} : { mailHold }),
		...(mailedWith === null ? {} : { mailedWith }),
	};
}
