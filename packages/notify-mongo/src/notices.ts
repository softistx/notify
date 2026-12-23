import type { ListNoticesQuery, NoticeStore } from '@softistx/notify';
import { ObjectId } from 'mongodb';
import type { NoticeCollection } from './handles';
import { keyOf, type Partition, where } from './partition';
import { noticeDocument, toNotice } from './records';
import { run } from './translate';

type NoticeMethods = Pick<
	NoticeStore,
	| 'insertNotice'
	| 'getNotice'
	| 'listNotices'
	| 'countUnread'
	| 'markRead'
	| 'claimHeldPush'
	| 'listPushedWith'
	| 'claimMailDigest'
	| 'findHeldMail'
	| 'claimHeldMail'
	| 'listMailedWith'
>;

/**
 * The in-app filter every listing, count and mark shares: the recipient's
 * in-app notices, unread only when asked.
 */
function centreOf(
	partition: Partition,
	recipient: { iss: string; sub: string },
	unread: boolean,
) {
	return {
		iss: recipient.iss,
		sub: recipient.sub,
		inApp: true,
		...(unread ? { readAt: null } : {}),
		...where(partition),
	};
}

export function noticeMethods(
	collection: NoticeCollection,
	partition: Partition,
): NoticeMethods {
	return {
		insertNotice: (notice) =>
			run('insertNotice', async () => {
				await collection.insertOne(
					noticeDocument(partition, notice, new ObjectId()),
				);
			}),

		getNotice: (id) =>
			run('getNotice', async () => {
				const found = await collection.findOne({ _id: keyOf(partition, id) });
				return found === null ? null : toNotice(partition, found);
			}),

		listNotices: (recipient, query: ListNoticesQuery) =>
			run('listNotices', async () => {
				const filter: Record<string, unknown> = centreOf(
					partition,
					recipient,
					query.unread === true,
				);
				if (query.after !== undefined) {
					// The cursor is the last notice's id; its place in the order is
					// (createdAt, seq), read from the notice itself.
					const anchor = await collection.findOne(
						{
							_id: keyOf(partition, query.after),
							...centreOf(partition, recipient, false),
						},
						{ projection: { createdAt: 1, seq: 1 } },
					);
					if (anchor === null) return [];
					filter['$or'] = [
						{ createdAt: { $lt: anchor.createdAt } },
						{ createdAt: anchor.createdAt, seq: { $lt: anchor.seq } },
					];
				}
				const rows = await collection
					.find(filter)
					.sort({ createdAt: -1, seq: -1 })
					.limit(query.first + 1)
					.toArray();
				return rows.map((row) => toNotice(partition, row));
			}),

		countUnread: (recipient) =>
			run('countUnread', () =>
				collection.countDocuments(centreOf(partition, recipient, true)),
			),

		markRead: (recipient, ids, at) =>
			run('markRead', async () => {
				const outcome = await collection.updateMany(
					{
						...centreOf(partition, recipient, true),
						...(ids === 'all'
							? {}
							: { _id: { $in: ids.map((id) => keyOf(partition, id)) } }),
					},
					{ $set: { readAt: at } },
				);
				return outcome.modifiedCount;
			}),

		claimHeldPush: (recipient, { hold, type, leadId }) =>
			run('claimHeldPush', async () => {
				// One conditional write: a notice is claimed by one lead only, and a
				// notice read in the app meanwhile is left out.
				const outcome = await collection.updateMany(
					{
						iss: recipient.iss,
						sub: recipient.sub,
						pushHold: hold,
						pushedWith: null,
						readAt: null,
						...(type === undefined ? {} : { type }),
						...where(partition),
					},
					{ $set: { pushedWith: leadId } },
				);
				return outcome.modifiedCount;
			}),

		listPushedWith: (recipient, leadId) =>
			run('listPushedWith', async () => {
				const rows = await collection
					.find({
						iss: recipient.iss,
						sub: recipient.sub,
						pushedWith: leadId,
						...where(partition),
					})
					.sort({ createdAt: 1, seq: 1 })
					.toArray();
				return rows.map((row) => toNotice(partition, row));
			}),

		claimMailDigest: (recipient, { leadKey, before }) =>
			run('claimMailDigest', async () => {
				// One conditional write: a notice is mailed by one digest only, read
				// or not; one created at or after the digest time waits for the next.
				const outcome = await collection.updateMany(
					{
						iss: recipient.iss,
						sub: recipient.sub,
						mailHold: 'digest',
						mailedWith: null,
						createdAt: { $lt: before },
						...where(partition),
					},
					{ $set: { mailedWith: leadKey } },
				);
				return outcome.modifiedCount;
			}),

		findHeldMail: (recipient) =>
			run('findHeldMail', async () => {
				const [opener] = await collection
					.find({
						iss: recipient.iss,
						sub: recipient.sub,
						mailHold: 'group',
						mailedWith: null,
						...where(partition),
					})
					.sort({ createdAt: 1, seq: 1 })
					.limit(1)
					.toArray();
				return opener === undefined ? null : toNotice(partition, opener);
			}),

		claimHeldMail: (recipient, { leadId }) =>
			run('claimHeldMail', async () => {
				const outcome = await collection.updateMany(
					{
						iss: recipient.iss,
						sub: recipient.sub,
						mailHold: 'group',
						mailedWith: null,
						...where(partition),
					},
					{ $set: { mailedWith: leadId } },
				);
				return outcome.modifiedCount;
			}),

		listMailedWith: (recipient, leadKey) =>
			run('listMailedWith', async () => {
				const rows = await collection
					.find({
						iss: recipient.iss,
						sub: recipient.sub,
						mailedWith: leadKey,
						...where(partition),
					})
					.sort({ createdAt: 1, seq: 1 })
					.toArray();
				return rows.map((row) => toNotice(partition, row));
			}),
	};
}
