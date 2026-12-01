import { defineNotices } from './catalogue';
import { createNotify, type NotifyOptions } from './notify';
import type { Contact, Render } from './ports';
import {
	createFakeMailer,
	createFakePushSender,
	createInlineDispatcher,
	createMemoryStore,
} from './testing';
import type { Recipient } from './types';

export const ADA: Recipient = { iss: 'https://id.example', sub: 'ada' };
export const BOB: Recipient = { iss: 'https://id.example', sub: 'bob' };

export const catalogue = defineNotices({
	types: {
		comment: {},
		invoice: { sensitive: true, defaults: { mail: true } },
		security: { locked: ['inApp', 'mail'], sensitive: true },
	},
});

/** The app's words: the full text with a preview, a generic line without. */
export const render: Render = (notice, { preview }) =>
	preview
		? {
				title: `New ${notice.type}`,
				body: String(notice.data['text'] ?? ''),
				href: `/n/${notice.ref ?? notice.id}`,
			}
		: { title: 'You have a notification', body: 'hidden', href: '/inbox' };

export const subscriptionJson = (n: number) => ({
	endpoint: `https://push.example/device-${n}`,
	expirationTime: null,
	keys: { p256dh: `p256dh-${n}`, auth: `auth-${n}` },
});

/** A service on the in-memory fakes, a clock that ticks one second per call. */
export function makeNotify(
	options: {
		contact?: Contact | null;
		push?: Partial<Parameters<typeof createFakePushSender>[0]> | false;
		mail?: boolean;
		render?: Render;
		/** Extra options for `createNotify`, last so they win. */
		notifyOptions?: Partial<NotifyOptions>;
	} = {},
) {
	const store = createMemoryStore();
	const dispatcher = createInlineDispatcher();
	const push =
		options.push === false ? undefined : createFakePushSender(options.push);
	const mail = options.mail === false ? undefined : createFakeMailer();
	let tick = 0;
	let sequence = 0;
	const contact: Contact | null =
		options.contact === undefined
			? { locale: 'en', email: 'ada@example.com', canReceive: true }
			: options.contact;
	const notifyOptions: NotifyOptions = {
		catalogue,
		store,
		dispatcher,
		render: options.render ?? render,
		recipients: { contact: async () => contact },
		...(push && { push }),
		...(mail && { mail, baseUrl: 'https://app.example' }),
		...(options.notifyOptions ?? {}),
		clock: () => new Date(Date.UTC(2030, 0, 1, 0, 0, tick++)),
		newId: options.notifyOptions?.newId ?? (() => `id-${++sequence}`),
	};
	const notify = createNotify(notifyOptions);
	return { notify, store, dispatcher, push, mail };
}
