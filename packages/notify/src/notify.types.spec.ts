import { describe, expect, test } from 'bun:test';
import { defineNotices } from './catalogue';
import { createNotify } from './notify';
import { ADA } from './notify.fixtures';
import { createInlineDispatcher, createMemoryStore } from './testing';

const typed = defineNotices({ types: { comment: {}, invoice: {} } });

function make() {
	return createNotify({
		catalogue: typed,
		store: createMemoryStore(),
		dispatcher: createInlineDispatcher(),
		// `notice.type` is 'comment' | 'invoice' here.
		render: (notice) => ({ title: notice.type, href: '/inbox' }),
		recipients: { contact: async () => null },
	});
}

describe('type ids', () => {
	test('a type of the catalogue compiles; an unknown one does not', async () => {
		const notify = make();
		const notice = await notify.notify(ADA, { type: 'comment' });
		const type: 'comment' | 'invoice' | undefined = notice?.type;
		expect(type).toBe('comment');
		// @ts-expect-error 'nope' is not a type of the catalogue
		await notify.notify(ADA, { type: 'nope' }).catch(() => undefined);
	});

	test('preferences.update keys are the catalogue ids', async () => {
		const notify = make();
		await notify.preferences.update(ADA, {
			value: { invoice: { mail: true } },
		});
		const update = notify.preferences.update(ADA, {
			// @ts-expect-error 'nope' is not a type of the catalogue
			value: { nope: { mail: true } },
		});
		await update.catch(() => undefined);
	});

	test('render sees the typed id', () => {
		createNotify({
			catalogue: typed,
			store: createMemoryStore(),
			dispatcher: createInlineDispatcher(),
			render: (notice) => {
				// @ts-expect-error 'nope' cannot be a notice type here
				const impossible: typeof notice.type = 'nope';
				return { title: String(impossible), href: '/' };
			},
			recipients: { contact: async () => null },
		});
	});

	test('a string catalogue keeps every id open', async () => {
		const notify = createNotify({
			catalogue: { types: { any: {} } } as import('./catalogue').Catalogue,
			store: createMemoryStore(),
			dispatcher: createInlineDispatcher(),
			render: () => ({ title: 't', href: '/' }),
			recipients: { contact: async () => null },
		});
		await notify.notify(ADA, { type: 'whatever' }).catch(() => undefined);
	});

	test('notices.list takes an `after` that may be undefined, and no `first`', async () => {
		const notify = make();
		const after = undefined as string | undefined;
		const page = await notify.notices.list(ADA, { after, unread: undefined });
		expect(page.items).toEqual([]);
	});
});
