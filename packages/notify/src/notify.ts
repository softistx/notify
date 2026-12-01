import type { Catalogue } from './catalogue';
import { createDelivery, type NotifyWarning } from './deliver';
import { listNotices } from './list';
import { createNotices } from './notices';
import type {
	Dispatcher,
	EndpointCheck,
	Mailer,
	NoticeStore,
	PushSender,
	Recipients,
	Render,
} from './ports';
import { createPreferences } from './preferences';
import { createSubscriptions } from './subscriptions';
import type { Recipient } from './types';

export interface NotifyOptions {
	readonly catalogue: Catalogue;
	readonly store: NoticeStore;
	readonly dispatcher: Dispatcher;
	/** Words a notice for a locale and a channel; the app owns the text. */
	readonly render: Render;
	readonly recipients: Recipients;
	/** Without it, push is unavailable and `subscribePush` answers `push-unavailable`. */
	readonly push?: PushSender;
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

function mailBase(options: NotifyOptions): string | undefined {
	if (options.baseUrl !== undefined) return originOf(options.baseUrl);
	if (options.mail) {
		throw new TypeError(
			'notify: `mail` needs `baseUrl`, the https origin of the app',
		);
	}
	return undefined;
}

/** Builds the service from its catalogue and ports. */
export function createNotify(options: NotifyOptions) {
	const clock = options.clock ?? (() => new Date());
	const newId = options.newId ?? (() => crypto.randomUUID());
	const { catalogue, store, push } = options;
	const baseUrl = mailBase(options);
	const notices = createNotices({
		catalogue,
		store,
		dispatcher: options.dispatcher,
		clock,
		newId,
	});
	const listing = {
		store,
		render: options.render,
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
	const delivery = createDelivery({
		catalogue,
		store,
		render: options.render,
		recipients: options.recipients,
		push,
		mail: options.mail,
		baseUrl,
		clock,
		onWarning: options.onWarning,
	});
	return {
		notify: notices.notify,
		notices: {
			list: (
				recipient: Recipient,
				query: { first: number; after?: string; unread?: boolean },
			) => listNotices(listing, recipient, query),
		},
		markRead: notices.markRead,
		markSeen: notices.markSeen,
		preferences: createPreferences({ catalogue, store, push }),
		subscribePush: subscriptions.subscribe,
		unsubscribePush: subscriptions.unsubscribe,
		planDelivery: delivery.planDelivery,
		deliver: delivery.deliver,
		deliverPush: delivery.deliverPush,
		deliverMail: delivery.deliverMail,
	};
}

export type Notify = ReturnType<typeof createNotify>;
