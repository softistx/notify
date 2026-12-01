import type { NoticeStore } from '@softistx/notify';
import { ObjectId } from 'mongodb';
import type { SubscriptionCollection } from './handles';
import { keyOf, type Partition, where } from './partition';
import { subscriptionDocument, toSubscription } from './records';
import { run } from './translate';

type SubscriptionMethods = Pick<
	NoticeStore,
	| 'getSubscription'
	| 'findSubscriptionByEndpoint'
	| 'listSubscriptions'
	| 'upsertSubscription'
	| 'deleteSubscription'
	| 'deleteSubscriptionByEndpoint'
	| 'markSubscriptionSuccess'
>;

export function subscriptionMethods(
	collection: SubscriptionCollection,
	partition: Partition,
): SubscriptionMethods {
	return {
		getSubscription: (id) =>
			run('getSubscription', async () => {
				const found = await collection.findOne({ id, ...where(partition) });
				return found === null ? null : toSubscription(found);
			}),

		findSubscriptionByEndpoint: (endpoint) =>
			run('findSubscriptionByEndpoint', async () => {
				const found = await collection.findOne({
					_id: keyOf(partition, endpoint),
				});
				return found === null ? null : toSubscription(found);
			}),

		listSubscriptions: (recipient) =>
			run('listSubscriptions', async () => {
				const rows = await collection
					.find({ iss: recipient.iss, sub: recipient.sub, ...where(partition) })
					.sort({ createdAt: 1, seq: 1 })
					.toArray();
				return rows.map(toSubscription);
			}),

		upsertSubscription: (subscription) =>
			run('upsertSubscription', async () => {
				// The endpoint is the `_id`: one write replaces whoever held it, or
				// inserts, with no window of two owners or none.
				const document = subscriptionDocument(
					partition,
					subscription,
					new ObjectId(),
				);
				await collection.findOneAndReplace({ _id: document._id }, document, {
					upsert: true,
				});
			}),

		deleteSubscription: (id) =>
			run('deleteSubscription', async () => {
				const outcome = await collection.deleteOne({ id, ...where(partition) });
				return outcome.deletedCount > 0;
			}),

		deleteSubscriptionByEndpoint: (recipient, endpoint) =>
			run('deleteSubscriptionByEndpoint', async () => {
				const outcome = await collection.deleteOne({
					_id: keyOf(partition, endpoint),
					iss: recipient.iss,
					sub: recipient.sub,
				});
				return outcome.deletedCount > 0;
			}),

		markSubscriptionSuccess: (id, at) =>
			run('markSubscriptionSuccess', async () => {
				await collection.updateOne(
					{ id, ...where(partition) },
					{ $set: { lastSuccessAt: at } },
				);
			}),
	};
}
