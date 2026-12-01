import { describe, expect, test } from 'bun:test';
import type { NotifyError } from './errors';
import { createNotify } from './notify';
import {
	ADA,
	catalogue,
	makeNotify,
	render,
	subscriptionJson,
} from './notify.fixtures';
import {
	createFakeMailer,
	createInlineDispatcher,
	createMemoryStore,
} from './testing';

const base = {
	catalogue,
	store: createMemoryStore(),
	dispatcher: createInlineDispatcher(),
	render,
	recipients: { contact: async () => null },
};

describe('baseUrl', () => {
	test('is required with a mailer', () => {
		expect(() => createNotify({ ...base, mail: createFakeMailer() })).toThrow(
			'baseUrl',
		);
	});

	test('must be an https origin', () => {
		for (const baseUrl of [
			'http://app.example',
			'app.example',
			'https://app.example/path',
			'https://app.example/?a=1',
			'https://user:pw@app.example',
			'',
		]) {
			expect(() =>
				createNotify({ ...base, mail: createFakeMailer(), baseUrl }),
			).toThrow('baseUrl');
		}
	});

	test('takes an origin with or without its trailing slash', () => {
		for (const baseUrl of ['https://app.example', 'https://app.example/']) {
			expect(() =>
				createNotify({ ...base, mail: createFakeMailer(), baseUrl }),
			).not.toThrow();
		}
	});

	test('a mail link is the app path under the origin', async () => {
		const h = makeNotify({
			notifyOptions: { baseUrl: 'https://app.example/' },
		});
		const notice = await h.notify.notify(ADA, { type: 'invoice', ref: 'i1' });
		await h.notify.deliver({ noticeId: notice?.id ?? '' });
		expect(h.mail?.sent[0]?.text).toBe('https://app.example/inbox');
	});
});

describe('defaultLocale', () => {
	test('is en, or the one given, when the contact has none', async () => {
		const seen: string[] = [];
		const words = (locale: string) => {
			seen.push(locale);
			return { title: 't', href: '/a' };
		};
		const plain = makeNotify({
			contact: null,
			render: (_n, c) => words(c.locale),
		});
		await plain.notify.notify(ADA, { type: 'comment' });
		await plain.notify.notices.list(ADA, { first: 5 });
		const french = makeNotify({
			contact: null,
			render: (_n, c) => words(c.locale),
			notifyOptions: { defaultLocale: 'fr' },
		});
		await french.notify.notify(ADA, { type: 'comment' });
		await french.notify.notices.list(ADA, { first: 5 });
		expect(seen).toEqual(['en', 'fr']);
	});
});

describe('checkEndpoint', () => {
	test('a refused endpoint is not stored', async () => {
		const h = makeNotify({
			notifyOptions: {
				checkEndpoint: (endpoint) =>
					endpoint.includes('device-2')
						? { ok: false, reason: 'host not allowed' }
						: { ok: true },
			},
		});
		await h.notify.subscribePush(ADA, subscriptionJson(1));
		const error = await h.notify
			.subscribePush(ADA, subscriptionJson(2))
			.catch((e: unknown) => e);
		expect((error as NotifyError).code).toBe('invalid-subscription');
		expect((error as NotifyError).message).toContain('host not allowed');
		expect(await h.store.listSubscriptions(ADA)).toHaveLength(1);
	});
});

describe('a rotating key', () => {
	test('is read on every call, never copied', async () => {
		const h = makeNotify({
			push: { keys: { kid: 'k1', publicKey: 'pk1' } },
		});
		await h.notify.subscribePush(ADA, subscriptionJson(1));
		h.push?.setKey({ kid: 'k2', publicKey: 'pk2' });
		await h.notify.subscribePush(ADA, subscriptionJson(2));
		expect((await h.store.listSubscriptions(ADA)).map((s) => s.kid)).toEqual([
			'k1',
			'k2',
		]);
		expect((await h.notify.preferences.get(ADA)).push).toEqual({
			available: true,
			publicKey: 'pk2',
			keyId: 'k2',
		});
		h.push?.setKey(null);
		expect((await h.notify.preferences.get(ADA)).push.available).toBe(false);
		const error = await h.notify
			.subscribePush(ADA, subscriptionJson(3))
			.catch((e: unknown) => e);
		expect((error as NotifyError).code).toBe('push-unavailable');
	});
});

describe('list size', () => {
	test('a non-finite page size falls back to 20, others are clamped to 1..100', async () => {
		const h = makeNotify();
		for (let n = 0; n < 25; n += 1)
			await h.notify.notify(ADA, { type: 'comment' });
		const size = async (first: number) =>
			(await h.notify.notices.list(ADA, { first })).items.length;
		expect(await size(Number.NaN)).toBe(20);
		expect(await size(Number.POSITIVE_INFINITY)).toBe(20);
		expect(await size(0)).toBe(1);
		expect(await size(500)).toBe(25);
	});
});

describe('the kid sent with a push', () => {
	test('is the key the subscription was made under, across a rotation', async () => {
		const h = makeNotify({ push: { keys: { kid: 'k1', publicKey: 'pk1' } } });
		await h.notify.subscribePush(ADA, subscriptionJson(1));
		h.push?.setKey({ kid: 'k2', publicKey: 'pk2' });
		await h.notify.subscribePush(ADA, subscriptionJson(2));
		const notice = await h.notify.notify(ADA, { type: 'comment' });
		await h.notify.deliver({ noticeId: notice?.id ?? '' });
		const kids = (h.push?.sent ?? []).map((s) => [
			s.target.endpoint,
			s.options.kid,
		]);
		expect(kids).toEqual([
			[subscriptionJson(1).endpoint, 'k1'],
			[subscriptionJson(2).endpoint, 'k2'],
		]);
	});
});
