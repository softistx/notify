import type { ListNoticesQuery, NoticeStore } from '../ports';
import type {
	ChannelId,
	MailDigest,
	Notice,
	PushSubscriptionRecord,
	QuietHours,
	Recipient,
	StoredPreferences,
} from '../types';

const keyOf = (recipient: Recipient): string =>
	JSON.stringify([recipient.iss, recipient.sub]);

interface MutablePreferences {
	overrides: Record<string, Partial<Record<ChannelId, boolean>>>;
	showPreviews: boolean | null;
	seenUpTo: Date | null;
	quietHours: QuietHours | null;
	mailDigest: MailDigest | null;
}

const owns = (
	recipient: Recipient,
	row: { iss: string; sub: string },
): boolean => row.iss === recipient.iss && row.sub === recipient.sub;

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

function noticeMethods(notices: Notice[]): NoticeMethods {
	return {
		async insertNotice(notice) {
			notices.push(notice);
		},
		async getNotice(id) {
			return notices.find((notice) => notice.id === id) ?? null;
		},
		async listNotices(recipient, query: ListNoticesQuery) {
			// Newest first; insertion order breaks ties.
			const rows = notices
				.map((notice, index) => ({ notice, index }))
				.filter(
					({ notice }) =>
						owns(recipient, notice) &&
						notice.inApp &&
						(!query.unread || notice.readAt === null),
				)
				.sort(
					(a, b) =>
						b.notice.createdAt.getTime() - a.notice.createdAt.getTime() ||
						b.index - a.index,
				)
				.map(({ notice }) => notice);
			let start = 0;
			if (query.after !== undefined) {
				const at = rows.findIndex((notice) => notice.id === query.after);
				start = at === -1 ? rows.length : at + 1;
			}
			return rows.slice(start, start + query.first + 1);
		},
		async countUnread(recipient) {
			return notices.filter(
				(notice) =>
					owns(recipient, notice) && notice.inApp && notice.readAt === null,
			).length;
		},
		async markRead(recipient, ids, at) {
			let changed = 0;
			notices.forEach((notice, index) => {
				if (
					!owns(recipient, notice) ||
					!notice.inApp ||
					notice.readAt !== null ||
					(ids !== 'all' && !ids.includes(notice.id))
				) {
					return;
				}
				notices[index] = { ...notice, readAt: at };
				changed += 1;
			});
			return changed;
		},
		async claimHeldPush(recipient, { hold, type, leadId }) {
			// One synchronous pass: a notice is claimed by one lead only.
			let claimed = 0;
			notices.forEach((notice, index) => {
				if (
					!owns(recipient, notice) ||
					notice.pushHold !== hold ||
					(type !== undefined && notice.type !== type) ||
					notice.readAt !== null ||
					(notice.pushedWith ?? null) !== null
				) {
					return;
				}
				notices[index] = { ...notice, pushedWith: leadId };
				claimed += 1;
			});
			return claimed;
		},
		async listPushedWith(recipient, leadId) {
			return notices
				.map((notice, index) => ({ notice, index }))
				.filter(
					({ notice }) =>
						owns(recipient, notice) && notice.pushedWith === leadId,
				)
				.sort(
					(a, b) =>
						a.notice.createdAt.getTime() - b.notice.createdAt.getTime() ||
						a.index - b.index,
				)
				.map(({ notice }) => notice);
		},
		async claimMailDigest(recipient, { leadKey, before }) {
			let claimed = 0;
			notices.forEach((notice, index) => {
				if (
					!owns(recipient, notice) ||
					notice.mailHold !== 'digest' ||
					notice.createdAt >= before ||
					(notice.mailedWith ?? null) !== null
				) {
					return;
				}
				notices[index] = { ...notice, mailedWith: leadKey };
				claimed += 1;
			});
			return claimed;
		},
		async findHeldMail(recipient) {
			// Insertion order breaks a tie: `sort` is stable.
			const [opener] = notices
				.filter(
					(notice) =>
						owns(recipient, notice) &&
						notice.mailHold === 'group' &&
						(notice.mailedWith ?? null) === null,
				)
				.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
			return opener ?? null;
		},
		async claimHeldMail(recipient, { leadId }) {
			let claimed = 0;
			notices.forEach((notice, index) => {
				if (
					!owns(recipient, notice) ||
					notice.mailHold !== 'group' ||
					(notice.mailedWith ?? null) !== null
				) {
					return;
				}
				notices[index] = { ...notice, mailedWith: leadId };
				claimed += 1;
			});
			return claimed;
		},
		async listMailedWith(recipient, leadKey) {
			return notices
				.map((notice, index) => ({ notice, index }))
				.filter(
					({ notice }) =>
						owns(recipient, notice) && notice.mailedWith === leadKey,
				)
				.sort(
					(a, b) =>
						a.notice.createdAt.getTime() - b.notice.createdAt.getTime() ||
						a.index - b.index,
				)
				.map(({ notice }) => notice);
		},
	};
}

type PreferenceMethods = Pick<
	NoticeStore,
	| 'getPreferences'
	| 'setOverrides'
	| 'setShowPreviews'
	| 'setQuietHours'
	| 'setMailDigest'
	| 'advanceSeenUpTo'
>;

function preferenceMethods(
	preferences: Map<string, MutablePreferences>,
): PreferenceMethods {
	const prefsOf = (recipient: Recipient): MutablePreferences => {
		const key = keyOf(recipient);
		let value = preferences.get(key);
		if (!value) {
			value = {
				overrides: {},
				showPreviews: null,
				seenUpTo: null,
				quietHours: null,
				mailDigest: null,
			};
			preferences.set(key, value);
		}
		return value;
	};
	return {
		async getPreferences(recipient) {
			const value = preferences.get(keyOf(recipient));
			if (!value) return null;
			const copy: StoredPreferences = {
				overrides: structuredClone(value.overrides),
				showPreviews: value.showPreviews,
				seenUpTo: value.seenUpTo,
				...(value.quietHours === null
					? {}
					: { quietHours: { ...value.quietHours } }),
				...(value.mailDigest === null
					? {}
					: { mailDigest: { ...value.mailDigest } }),
			};
			return copy;
		},
		async setOverrides(recipient, changes) {
			const prefs = prefsOf(recipient);
			for (const { type, channel, value } of changes) {
				const forType = prefs.overrides[type] ?? {};
				prefs.overrides[type] = forType;
				if (value === null) delete forType[channel];
				else forType[channel] = value;
			}
		},
		async setShowPreviews(recipient, value) {
			prefsOf(recipient).showPreviews = value;
		},
		async setQuietHours(recipient, value) {
			prefsOf(recipient).quietHours = value === null ? null : { ...value };
		},
		async setMailDigest(recipient, value) {
			prefsOf(recipient).mailDigest = value === null ? null : { ...value };
		},
		async advanceSeenUpTo(recipient, upTo) {
			const prefs = prefsOf(recipient);
			if (!prefs.seenUpTo || upTo > prefs.seenUpTo) prefs.seenUpTo = upTo;
		},
	};
}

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

function subscriptionMethods(
	subscriptions: PushSubscriptionRecord[],
): SubscriptionMethods {
	return {
		async getSubscription(id) {
			return subscriptions.find((sub) => sub.id === id) ?? null;
		},
		async findSubscriptionByEndpoint(endpoint) {
			return subscriptions.find((sub) => sub.endpoint === endpoint) ?? null;
		},
		async listSubscriptions(recipient) {
			return subscriptions
				.map((sub, index) => ({ sub, index }))
				.filter(({ sub }) => owns(recipient, sub))
				.sort(
					(a, b) =>
						a.sub.createdAt.getTime() - b.sub.createdAt.getTime() ||
						a.index - b.index,
				)
				.map(({ sub }) => sub);
		},
		async upsertSubscription(subscription) {
			// One synchronous step: no window with two owners of an endpoint.
			for (let at = subscriptions.length - 1; at >= 0; at -= 1) {
				if (subscriptions[at]?.endpoint === subscription.endpoint) {
					subscriptions.splice(at, 1);
				}
			}
			subscriptions.push(subscription);
		},
		async deleteSubscription(id) {
			const at = subscriptions.findIndex((sub) => sub.id === id);
			if (at === -1) return false;
			subscriptions.splice(at, 1);
			return true;
		},
		async deleteSubscriptionByEndpoint(recipient, endpoint) {
			const at = subscriptions.findIndex(
				(sub) => sub.endpoint === endpoint && owns(recipient, sub),
			);
			if (at === -1) return false;
			subscriptions.splice(at, 1);
			return true;
		},
		async markSubscriptionSuccess(id, at) {
			const index = subscriptions.findIndex((sub) => sub.id === id);
			const found = subscriptions[index];
			if (found) subscriptions[index] = { ...found, lastSuccessAt: at };
		},
	};
}

/** A `NoticeStore` in memory, for specs. Nothing is shared between instances. */
export function createMemoryStore(): NoticeStore {
	return {
		...noticeMethods([]),
		...preferenceMethods(new Map()),
		...subscriptionMethods([]),
	};
}
