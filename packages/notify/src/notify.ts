import type { Catalogue } from './catalogue';
import { createDelivery } from './deliver';
import { createNotices } from './notices';
import type {
	Dispatcher,
	Mailer,
	NoticeStore,
	PushSender,
	Recipients,
	Render,
} from './ports';
import { createPreferences } from './preferences';
import { createSubscriptions } from './subscriptions';

export interface NotifyOptions {
	readonly catalogue: Catalogue;
	readonly store: NoticeStore;
	readonly dispatcher: Dispatcher;
	/** Words a notice for a locale and a channel; the app owns the text. */
	readonly render: Render;
	readonly recipients: Recipients;
	/** Without it, push is unavailable and `subscribePush` answers `push-unavailable`. */
	readonly push?: PushSender;
	/** Without it, mail is skipped. */
	readonly mail?: Mailer;
	readonly clock?: () => Date;
	/** Ids of notices and subscriptions. `crypto.randomUUID` by default. */
	readonly newId?: () => string;
}

/** Builds the service from its catalogue and ports. */
export function createNotify(options: NotifyOptions) {
	const clock = options.clock ?? (() => new Date());
	const newId = options.newId ?? (() => crypto.randomUUID());
	const { catalogue, store } = options;
	const pushState = {
		available: options.push?.available ?? false,
		publicKey: options.push?.publicKey ?? null,
		kid: options.push?.kid ?? null,
	};
	const notices = createNotices({
		catalogue,
		store,
		dispatcher: options.dispatcher,
		render: options.render,
		recipients: options.recipients,
		clock,
		newId,
	});
	const subscriptions = createSubscriptions({
		store,
		push: pushState,
		clock,
		newId,
	});
	const delivery = createDelivery({
		catalogue,
		store,
		render: options.render,
		recipients: options.recipients,
		push: options.push,
		mail: options.mail,
		clock,
	});
	return {
		notify: notices.notify,
		notices: { list: notices.list },
		markRead: notices.markRead,
		markSeen: notices.markSeen,
		preferences: createPreferences({ catalogue, store, push: pushState }),
		subscribePush: subscriptions.subscribe,
		unsubscribePush: subscriptions.unsubscribe,
		deliver: delivery.deliver,
		deliverPush: delivery.deliverPush,
		deliverMail: delivery.deliverMail,
	};
}

export type Notify = ReturnType<typeof createNotify>;
