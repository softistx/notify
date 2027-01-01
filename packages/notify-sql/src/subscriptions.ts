import type { NoticeStore } from '@softistx/notify';
import { type Database, storable } from './querier';
import {
	endpointKey,
	SUBSCRIPTION_COLUMNS,
	type SubscriptionRow,
	toSubscription,
} from './subscription-records';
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
	sql: Database,
	partition: string,
): SubscriptionMethods {
	const find = async (column: 'id' | 'endpoint_key', value: string) => {
		const [row] = await sql.query<SubscriptionRow>(
			`select ${SUBSCRIPTION_COLUMNS} from notify_push_subscriptions
			where partition = $1 and ${column} = $2`,
			[partition, value],
		);
		return row === undefined ? null : toSubscription(row);
	};

	return {
		getSubscription: (id) =>
			run('getSubscription', async () =>
				storable(id) ? find('id', id) : null,
			),

		findSubscriptionByEndpoint: (endpoint) =>
			run('findSubscriptionByEndpoint', () =>
				find('endpoint_key', endpointKey(endpoint)),
			),

		listSubscriptions: (recipient) =>
			run('listSubscriptions', async () => {
				const rows = await sql.query<SubscriptionRow>(
					`select ${SUBSCRIPTION_COLUMNS} from notify_push_subscriptions
					where partition = $1 and iss = $2 and sub = $3
					order by created_at, seq`,
					[partition, recipient.iss, recipient.sub],
				);
				return rows.map(toSubscription);
			}),

		upsertSubscription: (subscription) =>
			run('upsertSubscription', async () => {
				const key = endpointKey(subscription.endpoint);
				await sql.transaction(async (tx) => {
					// `on conflict` arbitrates the endpoint's index only: two first
					// upserts at once could meet on the id's index and raise or
					// deadlock. The lock makes one endpoint's writers take turns.
					await tx.query(
						'select pg_advisory_xact_lock(hashtextextended($1, 0))',
						[`notify:subscription:${partition}:${key}`],
					);
					// One statement: whoever held the endpoint is replaced, or the row
					// is inserted, with no window of two owners or none.
					await tx.query(
						`insert into notify_push_subscriptions (partition, endpoint_key, id,
						iss, sub, endpoint, p256dh, auth, kid, expiration_time,
						user_agent, created_at, last_success_at)
					values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
					on conflict (partition, endpoint_key) do update set
						id = excluded.id, seq = default, iss = excluded.iss,
						sub = excluded.sub, endpoint = excluded.endpoint,
						p256dh = excluded.p256dh, auth = excluded.auth, kid = excluded.kid,
						expiration_time = excluded.expiration_time,
						user_agent = excluded.user_agent,
						created_at = excluded.created_at,
						last_success_at = excluded.last_success_at`,
						[
							partition,
							key,
							subscription.id,
							subscription.iss,
							subscription.sub,
							subscription.endpoint,
							subscription.keys.p256dh,
							subscription.keys.auth,
							subscription.kid,
							subscription.expirationTime,
							subscription.userAgent ?? null,
							subscription.createdAt,
							subscription.lastSuccessAt,
						],
					);
				});
			}),

		deleteSubscription: (id) =>
			run('deleteSubscription', async () => {
				if (!storable(id)) return false;
				const rows = await sql.query(
					`delete from notify_push_subscriptions
					where partition = $1 and id = $2 returning 1`,
					[partition, id],
				);
				return rows.length > 0;
			}),

		deleteSubscriptionByEndpoint: (recipient, endpoint) =>
			run('deleteSubscriptionByEndpoint', async () => {
				const rows = await sql.query(
					`delete from notify_push_subscriptions
					where partition = $1 and endpoint_key = $2 and iss = $3 and sub = $4
					returning 1`,
					[partition, endpointKey(endpoint), recipient.iss, recipient.sub],
				);
				return rows.length > 0;
			}),

		markSubscriptionSuccess: (id, at) =>
			run('markSubscriptionSuccess', async () => {
				if (!storable(id)) return;
				await sql.query(
					`update notify_push_subscriptions set last_success_at = $3
					where partition = $1 and id = $2`,
					[partition, id, at],
				);
			}),
	};
}
