import type { NoticeStore } from '../../ports';
import type { Notice, PushSubscriptionRecord, Recipient } from '../../types';

export const ADA: Recipient = { iss: 'https://id.example', sub: 'ada' };
export const BOB: Recipient = { iss: 'https://id.example', sub: 'bob' };
/** Same `sub` as ADA under another issuer: a different person. */
export const ADA_ELSEWHERE: Recipient = {
	iss: 'https://other.example',
	sub: 'ada',
};
const T0 = new Date('2030-01-01T00:00:00Z');
export const at = (seconds: number) => new Date(T0.getTime() + seconds * 1000);

let counter = 0;
export const notice = (
	recipient: Recipient,
	overrides: Partial<Notice> = {},
): Notice => ({
	id: `n-${++counter}`,
	iss: recipient.iss,
	sub: recipient.sub,
	type: 'comment',
	ref: null,
	data: {},
	inApp: true,
	readAt: null,
	createdAt: at(counter),
	...overrides,
});

export const subscription = (
	recipient: Recipient,
	overrides: Partial<PushSubscriptionRecord> = {},
): PushSubscriptionRecord => ({
	id: `s-${++counter}`,
	iss: recipient.iss,
	sub: recipient.sub,
	endpoint: `https://push.example/${counter}`,
	keys: { p256dh: 'fake-p256dh', auth: 'fake-auth' },
	kid: null,
	expirationTime: null,
	createdAt: at(counter),
	lastSuccessAt: null,
	...overrides,
});

export type Suite = (get: () => NoticeStore) => void;

/** The ids a cursor walk of one-row pages yields, at most `pages` of them. */
export async function pageThrough(
	store: NoticeStore,
	query: { unread?: boolean },
	pages: number,
): Promise<string[]> {
	const seen: string[] = [];
	let after: string | undefined;
	for (let page = 0; page < pages; page += 1) {
		const rows = await store.listNotices(ADA, {
			first: 1,
			...query,
			...(after !== undefined && { after }),
		});
		const row = rows[0];
		if (!row) break;
		seen.push(row.id);
		after = row.id;
	}
	return seen;
}
