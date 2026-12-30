import type { Catalogue } from './catalogue';
import { createDelivery, type NotifyWarning } from './deliver';
import { listNotices } from './list';
import { createNotices } from './notices';
import type {
	AllowChannel,
	Dispatcher,
	EndpointCheck,
	ListNoticesQuery,
	Mailer,
	NoticeStore,
	PushOptions,
	Recipients,
	Render,
} from './ports';
import {
	createPreferences,
	type PreferencesUpdate,
	type PreferencesView,
} from './preferences';
import { createSubscriptions } from './subscriptions';
import type { Notice, NoticeConnection, NoticeInput, Recipient } from './types';

export interface NotifyOptions<T extends string = string> {
	/** The notice types; `defineNotices` keeps their ids, which type `notify`, `render` and `preferences.update`. */
	readonly catalogue: Catalogue<T>;
	readonly store: NoticeStore;
	readonly dispatcher: Dispatcher;
	/** Words a notice for a locale and a channel; the app owns the text. */
	readonly render: Render<T>;
	readonly recipients: Recipients;
	/** Without it, push is unavailable and `subscribePush` answers `push-unavailable`. */
	readonly push?: PushOptions;
	/** Without it, mail is skipped. Needs `baseUrl`. */
	readonly mail?: Mailer;
	/**
	 * The https origin of the app (`https://app.example`), required with `mail`:
	 * a mail link is `new URL(href, baseUrl)`. `href` is an app path on every
	 * channel. Checked when the service is created.
	 */
	readonly baseUrl?: string;
	/** Locale for a recipient whose contact has none. `'en'` by default. */
	readonly defaultLocale?: string;
	/**
	 * Refuses a push endpoint before it is stored (an SSRF guard).
	 * `@softistx/push`'s `checkEndpoint(endpoint, { allowedHosts })` fits.
	 */
	readonly checkEndpoint?: (endpoint: string) => EndpointCheck;
	/**
	 * The app's channel gate, for an organisation-level switch per type. Asked at
	 * delivery time for push and mail, never for in-app; `false` skips the
	 * channel for that notice, and `preferences.get` reports it in
	 * `disabledBy`. A throw fails closed and raises a `channel-gate-failed`
	 * warning. Without it, nothing is gated.
	 */
	readonly allowChannel?: AllowChannel;
	/** Told what a delivery could not do without failing; none by default. */
	readonly onWarning?: (warning: NotifyWarning) => void;
	readonly clock?: () => Date;
	/** Ids of notices and subscriptions. `crypto.randomUUID` by default. */
	readonly newId?: () => string;
}

/** The https origin `baseUrl` names, without a trailing slash; throws when it is not one. */
function originOf(baseUrl: string): string {
	const refuse = () =>
		new TypeError(
			`notify: baseUrl must be an https origin such as "https://app.example", got "${baseUrl}"`,
		);
	if (!URL.canParse(baseUrl)) throw refuse();
	const url = new URL(baseUrl);
	if (
		url.protocol !== 'https:' ||
		url.username ||
		url.password ||
		url.pathname !== '/' ||
		url.search ||
		url.hash
	) {
		throw refuse();
	}
	return url.origin;
}

function mailBase(options: NotifyOptions<string>): string | undefined {
	if (options.baseUrl !== undefined) return originOf(options.baseUrl);
	if (options.mail) {
		throw new TypeError(
			'notify: `mail` needs `baseUrl`, the https origin of the app',
		);
	}
	return undefined;
}

/** Builds the service from its catalogue and ports. */
export function createNotify<T extends string = string>(
	options: NotifyOptions<T>,
) {
	const clock = options.clock ?? (() => new Date());
	const newId = options.newId ?? (() => crypto.randomUUID());
	const { store, push } = options;
	// The core reads ids as plain strings; the typed ids are the public surface.
	const catalogue = options.catalogue as Catalogue;
	const render = options.render as Render;
	const baseUrl = mailBase(options as NotifyOptions);
	const notices = createNotices({
		catalogue,
		store,
		dispatcher: options.dispatcher,
		push,
		mail: Boolean(options.mail && baseUrl),
		clock,
		newId,
	});
	const listing = {
		store,
		render,
		recipients: options.recipients,
		defaultLocale: options.defaultLocale ?? 'en',
	};
	const subscriptions = createSubscriptions({
		store,
		push,
		checkEndpoint: options.checkEndpoint,
		clock,
		newId,
	});
	const preferences = createPreferences({
		catalogue,
		store,
		push,
		allowChannel: options.allowChannel,
		onWarning: options.onWarning,
	});
	const delivery = createDelivery({
		catalogue,
		store,
		render,
		recipients: options.recipients,
		push,
		mail: options.mail,
		baseUrl,
		allowChannel: options.allowChannel,
		clock,
		onWarning: options.onWarning,
	});
	return {
		/** Stores the notice, then hands its delivery to the dispatcher. `null` when the user turned every channel off. Throws `enqueue-failed`, with `failedJobs`, when the notice is stored but a job was not enqueued. */
		notify: (recipient: Recipient, input: NoticeInput<T>) =>
			notices.notify(recipient, input) as Promise<Notice<T> | null>,
		notices: {
			/** One page of the in-app centre; `first` is 20 by default, at most 100. */
			list: (
				recipient: Recipient,
				query: Omit<ListNoticesQuery, 'first'> & { first?: number },
			) =>
				listNotices(listing, recipient, query) as Promise<NoticeConnection<T>>,
		},
		markRead: notices.markRead,
		markSeen: notices.markSeen,
		preferences: {
			get: (recipient: Recipient) =>
				preferences.get(recipient) as Promise<PreferencesView<T>>,
			update: (recipient: Recipient, change: PreferencesUpdate<T>) =>
				preferences.update(recipient, change) as Promise<PreferencesView<T>>,
		},
		subscribePush: subscriptions.subscribe,
		unsubscribePush: subscriptions.unsubscribe,
		planDelivery: delivery.planDelivery,
		deliver: delivery.deliver,
		deliverPush: delivery.deliverPush,
		deliverMail: delivery.deliverMail,
		deliverDigest: delivery.deliverDigest,
		deliverMailWindow: delivery.deliverMailWindow,
	};
}

export type Notify<T extends string = string> = ReturnType<
	typeof createNotify<T>
>;
