import type { ListNoticesQuery, NoticeStore } from '../ports';
import type {
	ChannelId,
	Notice,
	PushSubscriptionRecord,
	Recipient,
	StoredPreferences,
} from '../types';

const keyOf = (recipient: Recipient): string =>
	JSON.stringify([recipient.iss, recipient.sub]);

interface MutablePreferences {
	overrides: Record<string, Partial<Record<ChannelId, boolean>>>;
	showPreviews: boolean;
	seenUpTo: Date | null;
}

/** A `NoticeStore` in memory, for specs. Nothing is shared between instances. */
export function createMemoryStore(): NoticeStore {
	const notices: Notice[] = [];
	const preferences = new Map<string, MutablePreferences>();
	const subscriptions: PushSubscriptionRecord[] = [];

	const own = (recipient: Recipient, notice: Notice): boolean =>
		notice.iss === recipient.iss && notice.sub === recipient.sub;
	const prefsOf = (recipient: Recipient): MutablePreferences => {
		const key = keyOf(recipient);
		let value = preferences.get(key);
		if (!value) {
			value = { overrides: {}, showPreviews: false, seenUpTo: null };
			preferences.set(key, value);
		}
		return value;
	};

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
						own(recipient, notice) &&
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
					own(recipient, notice) && notice.inApp && notice.readAt === null,
			).length;
		},
		async markRead(recipient, ids, at) {
			let changed = 0;
			notices.forEach((notice, index) => {
				if (
					!own(recipient, notice) ||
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

		async getPreferences(recipient) {
			const value = preferences.get(keyOf(recipient));
			if (!value) return null;
			const copy: StoredPreferences = {
				overrides: structuredClone(value.overrides),
				showPreviews: value.showPreviews,
				seenUpTo: value.seenUpTo,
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
		async advanceSeenUpTo(recipient, upTo) {
			const prefs = prefsOf(recipient);
			if (!prefs.seenUpTo || upTo > prefs.seenUpTo) prefs.seenUpTo = upTo;
		},

		async getSubscription(id) {
			return subscriptions.find((sub) => sub.id === id) ?? null;
		},
		async findSubscriptionByEndpoint(endpoint) {
			return subscriptions.find((sub) => sub.endpoint === endpoint) ?? null;
		},
		async listSubscriptions(recipient) {
			return subscriptions
				.map((sub, index) => ({ sub, index }))
				.filter(
					({ sub }) => sub.iss === recipient.iss && sub.sub === recipient.sub,
				)
				.sort(
					(a, b) =>
						a.sub.createdAt.getTime() - b.sub.createdAt.getTime() ||
						a.index - b.index,
				)
				.map(({ sub }) => sub);
		},
		async insertSubscription(subscription) {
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
				(sub) =>
					sub.endpoint === endpoint &&
					sub.iss === recipient.iss &&
					sub.sub === recipient.sub,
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
