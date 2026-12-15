import type { NoticeStore } from '@softistx/notify';
import type { PreferenceCollection } from './handles';
import { keyOf, type Partition, where } from './partition';
import { overrideKey, toPreferences } from './records';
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

export function preferenceMethods(
	collection: PreferenceCollection,
	partition: Partition,
): PreferenceMethods {
	/** The upsert's key and the fields only an insert sets. `$setOnInsert` never names a field the same update writes. */
	const target = (
		recipient: { iss: string; sub: string },
		defaults: { showPreviews?: false },
	) => ({
		filter: {
			_id: keyOf(partition, JSON.stringify([recipient.iss, recipient.sub])),
		},
		onInsert: {
			iss: recipient.iss,
			sub: recipient.sub,
			...defaults,
			...where(partition),
		},
	});

	return {
		getPreferences: (recipient) =>
			run('getPreferences', async () => {
				const found = await collection.findOne({
					_id: keyOf(partition, JSON.stringify([recipient.iss, recipient.sub])),
				});
				return found === null ? null : toPreferences(found);
			}),

		setOverrides: (recipient, changes) =>
			run('setOverrides', async () => {
				// The last change to a (type, channel) wins; two writes to one path
				// in one update would be refused by the server.
				const latest = new Map<string, boolean | null>();
				for (const { type, channel, value } of changes) {
					latest.set(`overrides.${overrideKey(type)}.${channel}`, value);
				}
				const $set: Record<string, boolean> = {};
				const $unset: Record<string, ''> = {};
				for (const [path, value] of latest) {
					if (value === null) $unset[path] = '';
					else $set[path] = value;
				}
				const { filter, onInsert } = target(recipient, { showPreviews: false });
				await collection.updateOne(
					filter,
					{
						$setOnInsert: onInsert,
						...(Object.keys($set).length > 0 ? { $set } : {}),
						...(Object.keys($unset).length > 0 ? { $unset } : {}),
					},
					{ upsert: true },
				);
			}),

		setShowPreviews: (recipient, value) =>
			run('setShowPreviews', async () => {
				const { filter, onInsert } = target(recipient, {});
				await collection.updateOne(
					filter,
					{ $set: { showPreviews: value }, $setOnInsert: onInsert },
					{ upsert: true },
				);
			}),

		setQuietHours: (recipient, quietHours) =>
			run('setQuietHours', async () => {
				const { filter, onInsert } = target(recipient, { showPreviews: false });
				await collection.updateOne(
					filter,
					quietHours === null
						? { $unset: { quietHours: '' }, $setOnInsert: onInsert }
						: {
								$set: {
									quietHours: {
										start: quietHours.start,
										end: quietHours.end,
										timeZone: quietHours.timeZone,
									},
								},
								$setOnInsert: onInsert,
							},
					{ upsert: true },
				);
			}),

		setMailDigest: (recipient, mailDigest) =>
			run('setMailDigest', async () => {
				const { filter, onInsert } = target(recipient, { showPreviews: false });
				await collection.updateOne(
					filter,
					mailDigest === null
						? { $unset: { mailDigest: '' }, $setOnInsert: onInsert }
						: {
								$set: {
									mailDigest: {
										hour: mailDigest.hour,
										timeZone: mailDigest.timeZone,
									},
								},
								$setOnInsert: onInsert,
							},
					{ upsert: true },
				);
			}),

		advanceSeenUpTo: (recipient, upTo) =>
			run('advanceSeenUpTo', async () => {
				// `$max` moves the date forward only, and an unset or null date is
				// smaller than any date.
				const { filter, onInsert } = target(recipient, { showPreviews: false });
				await collection.updateOne(
					filter,
					{ $max: { seenUpTo: upTo }, $setOnInsert: onInsert },
					{ upsert: true },
				);
			}),
	};
}
