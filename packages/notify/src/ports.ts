import type {
	ChannelId,
	DeliverJob,
	MailDigest,
	Notice,
	PushHold,
	PushSubscriptionRecord,
	QuietHours,
	Recipient,
	StoredPreferences,
} from './types';

export interface ListNoticesQuery {
	readonly first: number;
	/** The id of the last notice of the previous page. */
	readonly after?: string | undefined;
	readonly unread?: boolean | undefined;
}

/**
 * Where notices, preferences and push subscriptions live. An absence is `null`;
 * a failure throws `StoreFailure`. Every read and write is scoped by recipient
 * unless it says otherwise.
 */
export interface NoticeStore {
	insertNotice(notice: Notice): Promise<void>;
	/** By id alone: the delivery job knows no recipient. */
	getNotice(id: string): Promise<Notice | null>;
	/**
	 * In-app notices only, newest first; notices created at the same instant
	 * come later-inserted first, so a cursor never skips or repeats one. Returns
	 * up to `first + 1` rows so the caller sees a next page. An `after` that
	 * matches no notice returns no rows.
	 */
	listNotices(
		recipient: Recipient,
		query: ListNoticesQuery,
	): Promise<readonly Notice[]>;
	/** In-app notices not read. */
	countUnread(recipient: Recipient): Promise<number>;
	/** Marks the given ids (or every unread one) read; returns how many changed. A notice kept out of the centre (`inApp: false`) is never changed. */
	markRead(
		recipient: Recipient,
		ids: readonly string[] | 'all',
		at: Date,
	): Promise<number>;

	getPreferences(recipient: Recipient): Promise<StoredPreferences | null>;
	/** `null` clears an override. */
	setOverrides(
		recipient: Recipient,
		changes: readonly {
			type: string;
			channel: ChannelId;
			value: boolean | null;
		}[],
	): Promise<void>;
	setShowPreviews(recipient: Recipient, value: boolean): Promise<void>;
	/** `null` clears the recipient's quiet hours. */
	setQuietHours(recipient: Recipient, value: QuietHours | null): Promise<void>;
	/**
	 * Claims the recipient's held pushes for `leadId`, atomically: every notice
	 * with the given `hold` (and `type`, when given) that is unread and not yet
	 * claimed gets `pushedWith = leadId`. A notice is claimed by one lead only,
	 * whatever the number of concurrent callers. Returns how many were claimed.
	 */
	claimHeldPush(
		recipient: Recipient,
		query: {
			readonly hold: PushHold;
			readonly type?: string | undefined;
			readonly leadId: string;
		},
	): Promise<number>;
	/** The notices claimed for `leadId`, oldest first. */
	listPushedWith(
		recipient: Recipient,
		leadId: string,
	): Promise<readonly Notice[]>;
	/** `null` clears the recipient's daily mail digest. */
	setMailDigest(recipient: Recipient, value: MailDigest | null): Promise<void>;
	/**
	 * Claims the recipient's digest-held mails for `leadKey`, atomically: every
	 * notice with `mailHold = 'digest'`, created before `before`, not yet claimed
	 * (read or not) gets `mailedWith = leadKey`. A notice is claimed by one
	 * digest only, whatever the number of concurrent callers. Returns how many
	 * were claimed.
	 */
	claimMailDigest(
		recipient: Recipient,
		query: { readonly leadKey: string; readonly before: Date },
	): Promise<number>;
	/**
	 * The recipient's oldest notice with `mailHold = 'group'` not yet claimed
	 * (read or not), or `null`: the one that opened the mail window.
	 */
	findHeldMail(recipient: Recipient): Promise<Notice | null>;
	/**
	 * Claims every notice of the recipient with `mailHold = 'group'` not yet
	 * claimed (read or not): each gets `mailedWith = leadId`. A notice is claimed
	 * once, whatever the number of concurrent callers. Returns how many were
	 * claimed.
	 */
	claimHeldMail(
		recipient: Recipient,
		query: { readonly leadId: string },
	): Promise<number>;
	/** The notices claimed for `leadKey` (a digest key or a window's lead id), oldest first. */
	listMailedWith(
		recipient: Recipient,
		leadKey: string,
	): Promise<readonly Notice[]>;
	/** Moves `seenUpTo` forward only; an older date changes nothing. */
	advanceSeenUpTo(recipient: Recipient, upTo: Date): Promise<void>;

	getSubscription(id: string): Promise<PushSubscriptionRecord | null>;
	findSubscriptionByEndpoint(
		endpoint: string,
	): Promise<PushSubscriptionRecord | null>;
	/** Oldest first. */
	listSubscriptions(
		recipient: Recipient,
	): Promise<readonly PushSubscriptionRecord[]>;
	/**
	 * Stores the subscription and removes any other one on the same endpoint,
	 * whoever owns it, in one atomic step: an endpoint is unique, and the last
	 * subscriber owns it. A store that does it in two steps leaves a window with
	 * two owners (or none). An `id` is unique across endpoints: a store may
	 * refuse, with `StoreFailure`, an `id` already used by another endpoint.
	 */
	upsertSubscription(subscription: PushSubscriptionRecord): Promise<void>;
	/** Returns whether one was removed. */
	deleteSubscription(id: string): Promise<boolean>;
	/** Returns whether one of this recipient's was removed. */
	deleteSubscriptionByEndpoint(
		recipient: Recipient,
		endpoint: string,
	): Promise<boolean>;
	/** An absent id changes nothing and does not throw. */
	markSubscriptionSuccess(id: string, at: Date): Promise<void>;
}

/** Hands a delivery job to a worker. Inline in tests; a queue in production. */
export interface Dispatcher {
	/** A job with `notBefore` must not run before it. */
	enqueue(job: DeliverJob): Promise<void>;
}

export interface PushTarget {
	readonly endpoint: string;
	readonly keys: { readonly p256dh: string; readonly auth: string };
	readonly expirationTime?: number | null;
}

export interface PushSendOptions {
	readonly ttl: number;
	readonly topic: string;
	/** The VAPID key id the subscription was made under: sign with that key. Absent when none was recorded. */
	readonly kid?: string | undefined;
}

export type PushOutcome =
	| { readonly kind: 'sent' }
	| { readonly kind: 'gone' }
	| { readonly kind: 'retryable'; readonly retryAfterMs?: number }
	| { readonly kind: 'refused'; readonly reason: string };

/**
 * The Web Push sender, as the core needs it. `@softistx/push`'s
 * `createWebPushSender(...)` result is assignable as is (a type-level spec
 * holds it). `payload` is JSON text of at most 3993 bytes.
 */
export interface PushSender {
	send(
		target: PushTarget,
		payload: string,
		options: PushSendOptions,
	): Promise<PushOutcome>;
}

/**
 * What an endpoint check answers: `@softistx/push`'s `checkEndpoint(endpoint,
 * { allowedHosts })` result fits, so an app passes `(endpoint) =>
 * checkEndpoint(endpoint, { allowedHosts })`.
 */
export interface EndpointCheck {
	readonly ok: boolean;
	readonly reason?: string | undefined;
}

/** A VAPID key the subscriptions are made under. */
export interface PushKey {
	readonly kid: string;
	readonly publicKey: string;
}

/**
 * The push configuration. `keys` is `null` while no key is configured: push is
 * then unavailable. `current` is read on every call, never copied, so a
 * key-ring that rotates (`@softistx/push`'s `VapidKeyRing`) is seen without a
 * restart.
 */
export interface PushOptions {
	readonly sender: PushSender;
	readonly keys: { readonly current: PushKey } | null;
}

/**
 * The part of a `@softistx/mail` `Mailer` the core uses. Structural, so the
 * package's `Mailer` is assignable and no peer is needed. A send that throws
 * an error named `MailRefused` is final; any other throw is retried.
 */
export interface Mailer {
	send(message: {
		readonly to: string;
		readonly subject: string;
		readonly text: string;
		readonly html: string;
		readonly idempotencyKey?: string;
	}): Promise<unknown>;
}

export interface Contact {
	readonly locale: string;
	/** Only a verified address. */
	readonly email?: string | undefined;
	/** False for an account that cannot be reached at all (disabled, deleted). */
	readonly canReceive: boolean;
}

export interface Recipients {
	contact(recipient: Recipient): Promise<Contact | null>;
}

export interface RenderContext {
	readonly locale: string;
	readonly channel: ChannelId;
	/** False: render the generic form (no content, a link only). */
	readonly preview: boolean;
	/**
	 * Set (2 or more) when the push stands for that many notices: `notice` is
	 * the latest of them, `preview` is `false`, and the app words one generic
	 * line for the group ("3 new notices").
	 */
	readonly count?: number;
	/**
	 * `digest` when the mail is the recipient's daily digest: `notice` is the
	 * latest of `notices`, `count` is how many the day held, and the app words
	 * the subject and the lead line of the whole mail. Absent or `notice`: one
	 * notice.
	 */
	readonly kind?: 'notice' | 'digest';
	/** The notices of a digest, oldest first (the newest 50 at most). Absent for `kind: 'notice'`. */
	readonly notices?: readonly Notice[];
}

export interface Rendering {
	readonly title: string;
	readonly body?: string | undefined;
	readonly href: string;
}

export type Render<T extends string = string> = (
	notice: Notice<T>,
	context: RenderContext,
) => Rendering | Promise<Rendering>;

/** The channels an organisation-level gate can switch off: in-app is never gated. */
export type GatedChannel = 'push' | 'mail';

/** What `allowChannel` is asked. */
export interface ChannelGateInput {
	readonly recipient: Recipient;
	readonly type: string;
	readonly channel: GatedChannel;
	/**
	 * The notice being delivered. `null` when the gate is asked for the
	 * preferences read (`preferences.get`), where no notice exists yet: answer
	 * from the recipient and the type alone.
	 */
	readonly notice: Notice | null;
}

/**
 * Lets the app switch a channel off for a type (an organisation's setting, for
 * example) without touching the user's own choice. Consulted at delivery time
 * for push and mail, never for in-app: the notice stays stored and visible.
 * `false` skips the channel for that notice. A throw or rejection fails closed
 * (the channel is skipped) and is reported as a `channel-gate-failed` warning.
 * It may be asked more than once per notice and channel (plan, then the delivery
 * step), and once per type when a held push carries several notices, so decide
 * from the recipient and the type and cache any I/O.
 */
export type AllowChannel = (
	input: ChannelGateInput,
) => boolean | Promise<boolean>;
