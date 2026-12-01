/** The channels a notice can reach a user on. */
export type ChannelId = 'inApp' | 'push' | 'mail';

export const CHANNEL_IDS: readonly ChannelId[] = ['inApp', 'push', 'mail'];

/** Who a notice is for: the issuer and subject of the viewer's identity. */
export interface Recipient {
	readonly iss: string;
	readonly sub: string;
}

/** A stored notice. Structured data, never rendered text: the app renders it. */
export interface Notice<T extends string = string> {
	readonly id: string;
	readonly iss: string;
	readonly sub: string;
	readonly type: T;
	readonly ref: string | null;
	readonly data: Readonly<Record<string, unknown>>;
	/** Whether the in-app centre shows it (the user's `inApp` choice when it was recorded). */
	readonly inApp: boolean;
	readonly readAt: Date | null;
	readonly createdAt: Date;
}

/** What the app hands to `notify`. */
export interface NoticeInput<T extends string = string> {
	readonly type: T;
	readonly ref?: string | null;
	readonly data?: Readonly<Record<string, unknown>>;
}

/** A Web Push subscription as the browser reports it (`PushSubscription.toJSON()`). */
export interface PushSubscriptionJson {
	readonly endpoint?: string | undefined;
	readonly expirationTime?: number | null | undefined;
	readonly keys?: Readonly<Record<string, string>> | undefined;
	readonly userAgent?: string | undefined;
}

/** A stored push subscription. Its keys are never returned or logged. */
export interface PushSubscriptionRecord {
	readonly id: string;
	readonly iss: string;
	readonly sub: string;
	readonly endpoint: string;
	readonly keys: { readonly p256dh: string; readonly auth: string };
	/** The id of the VAPID key the subscription was made under. */
	readonly kid: string | null;
	readonly expirationTime: number | null;
	readonly userAgent?: string | undefined;
	readonly createdAt: Date;
	readonly lastSuccessAt: Date | null;
}

/** The choices a user stored: overrides only, never the defaults. */
export interface StoredPreferences {
	readonly overrides: Readonly<
		Record<string, Readonly<Partial<Record<ChannelId, boolean>>>>
	>;
	readonly showPreviews: boolean;
	readonly seenUpTo: Date | null;
}

/** A notice as the in-app centre shows it. */
export interface RenderedNotice<T extends string = string> {
	readonly id: string;
	readonly type: T;
	readonly title: string;
	readonly body?: string;
	readonly href?: string;
	readonly createdAt: Date;
	readonly readAt: Date | null;
}

export interface NoticeConnection<T extends string = string> {
	readonly items: readonly RenderedNotice<T>[];
	readonly pageInfo: {
		readonly hasNextPage: boolean;
		readonly endCursor: string | null;
	};
	readonly unreadCount: number;
	readonly seenUpTo: Date | null;
}

/** What the delivery job carries. */
export interface DeliverJob {
	readonly noticeId: string;
}
