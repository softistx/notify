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
	/**
	 * Why its push was held when it was recorded: `quiet` (the recipient's quiet
	 * hours) or `group` (the type's grouping window). Absent or `null`: the push
	 * was not held.
	 */
	readonly pushHold?: PushHold | null;
	/**
	 * The id of the notice whose push carried this one, once a held push was
	 * claimed. Absent or `null` until then. A held notice is pushed once.
	 */
	readonly pushedWith?: string | null;
	/**
	 * `digest` when its mail waits for the recipient's daily digest, `group` when
	 * it waits for a mail window to close. Absent or `null`: the mail was not
	 * held (sent at once, or no mail).
	 */
	readonly mailHold?: MailHold | null;
	/**
	 * The key of the digest mail, or the id of the notice whose job closed the
	 * mail window, that claimed this notice. Absent or `null` until then. A held
	 * notice is mailed once.
	 */
	readonly mailedWith?: string | null;
}

/** Why a mail waits: the recipient's daily digest, or a type's mail window. */
export type MailHold = 'digest' | 'group';

/**
 * A recipient's daily mail digest: one mail at `hour`, in `timeZone`, listing
 * the notices whose mail was held since the last one.
 */
export interface MailDigest {
	/** `HH:MM`, 24 hours. */
	readonly hour: string;
	/** An IANA time zone (`America/Toronto`). */
	readonly timeZone: string;
}

/** Why a push waits: the recipient's quiet hours or the type's grouping window. */
export type PushHold = 'quiet' | 'group';

/**
 * A daily window in which pushes are held, in the recipient's time zone. It may
 * cross midnight (`21:00` to `07:00`). `start` is inside it, `end` is not.
 */
export interface QuietHours {
	/** `HH:MM`, 24 hours. */
	readonly start: string;
	/** `HH:MM`, 24 hours; not equal to `start`. */
	readonly end: string;
	/** An IANA time zone (`America/Toronto`). */
	readonly timeZone: string;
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
	/** `null` until the user chose: the catalogue's `showPreviews` applies. */
	readonly showPreviews: boolean | null;
	readonly seenUpTo: Date | null;
	/** Absent or `null`: no quiet hours. */
	readonly quietHours?: QuietHours | null;
	/** Absent or `null`: mail goes out at once. */
	readonly mailDigest?: MailDigest | null;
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
	/**
	 * Epoch milliseconds: the dispatcher must not run the job before it. Absent
	 * for an immediate job.
	 */
	readonly notBefore?: number;
	/**
	 * Delivers that channel only; absent, every channel the plan holds. `digest`
	 * runs a recipient's daily digest (`digest` then says which one) and
	 * `noticeId` is the notice that scheduled it. `mail-window` closes the
	 * recipient's mail window if it is due; `noticeId` is the notice that
	 * scheduled it.
	 */
	readonly only?: 'push' | 'mail' | 'digest' | 'mail-window';
	/** The digest an `only: 'digest'` job sends. */
	readonly digest?: DigestJob;
}

/** What a daily digest job carries: its recipient, its idempotency key and its time. */
export interface DigestJob {
	readonly iss: string;
	readonly sub: string;
	/**
	 * `digest-<hash>`: stable for one recipient, one local day and one digest
	 * time, so the job id and the mail's idempotency key repeat on a retry.
	 */
	readonly key: string;
	/** Epoch milliseconds of the digest time: the digest lists notices created before it. */
	readonly at: number;
}
