import { describe, expect, test } from 'bun:test';
import { NotifyError } from './errors';
import {
	ADA,
	catalogue,
	makeNotify,
	subscriptionJson,
} from './notify.fixtures';

const noticeOf = async (
	harness: ReturnType<typeof makeNotify>,
	type: string,
	ref = 'doc-1',
) => {
	const notice = await harness.notify.notify(ADA, {
		type,
		ref,
		data: { text: 'secret text' },
	});
	if (!notice) throw new Error('no notice');
	return notice;
};

describe('deliver: push', () => {
	test('pushes to each subscription with the right payload, ttl and topic', async () => {
		const h = makeNotify();
		await h.notify.subscribePush(ADA, subscriptionJson(1));
		await h.notify.subscribePush(ADA, subscriptionJson(2));
		await h.notify.preferences.update(ADA, { showPreviews: true });
		const notice = await noticeOf(h, 'comment');
		const report = await h.notify.deliver({ noticeId: notice.id });
		expect(report.push.map((o) => o.status)).toEqual(['sent', 'sent']);
		expect(h.push?.sent.length).toBe(2);
		const [first] = h.push?.sent ?? [];
		expect(JSON.parse(first?.payload ?? '')).toEqual({
			title: 'New comment',
			body: 'secret text',
			url: '/n/doc-1',
			tag: 'comment:doc-1',
		});
		expect(first?.options.ttl).toBe(86400);
		expect(first?.options.topic).toMatch(/^[A-Za-z0-9_-]{32}$/);
	});

	test('previews off: a generic notice with no body, even if the app rendered one', async () => {
		const h = makeNotify();
		await h.notify.subscribePush(ADA, subscriptionJson(1));
		const notice = await noticeOf(h, 'comment');
		await h.notify.deliver({ noticeId: notice.id });
		const payload = JSON.parse(h.push?.sent[0]?.payload ?? '');
		expect(payload).toEqual({
			title: 'You have a notification',
			url: '/inbox',
			tag: 'comment:doc-1',
		});
	});

	test('a sensitive type stays generic even with previews on', async () => {
		const h = makeNotify();
		await h.notify.subscribePush(ADA, subscriptionJson(1));
		await h.notify.preferences.update(ADA, { showPreviews: true });
		const notice = await noticeOf(h, 'invoice');
		await h.notify.deliver({ noticeId: notice.id });
		expect(JSON.parse(h.push?.sent[0]?.payload ?? '').body).toBeUndefined();
	});

	test('the catalogue shows previews to a recipient who never chose, never for a sensitive type', async () => {
		const h = makeNotify({
			notifyOptions: { catalogue: { ...catalogue, showPreviews: true } },
		});
		await h.notify.subscribePush(ADA, subscriptionJson(1));
		// Another preference stored is no choice about previews.
		await h.notify.preferences.update(ADA, {
			value: { comment: { mail: true } },
		});
		for (const type of ['comment', 'invoice']) {
			await h.notify.deliver({ noticeId: (await noticeOf(h, type)).id });
		}
		await h.notify.preferences.update(ADA, { showPreviews: false });
		await h.notify.deliver({ noticeId: (await noticeOf(h, 'comment')).id });
		expect(h.push?.sent.map((push) => JSON.parse(push.payload).body)).toEqual([
			'secret text',
			undefined,
			undefined,
		]);
	});

	test('skips push when the channel is off, the recipient unreachable or push unavailable', async () => {
		const off = makeNotify();
		await off.notify.subscribePush(ADA, subscriptionJson(1));
		await off.notify.preferences.update(ADA, {
			value: { comment: { push: false } },
		});
		await off.notify.deliver({ noticeId: (await noticeOf(off, 'comment')).id });
		expect(off.push?.sent).toEqual([]);

		const gone = makeNotify({ contact: { locale: 'en', canReceive: false } });
		const none = makeNotify({ contact: null });
		for (const h of [gone, none]) {
			await h.store.upsertSubscription({
				id: 's',
				iss: ADA.iss,
				sub: ADA.sub,
				endpoint: 'https://push.example/x',
				keys: { p256dh: 'a', auth: 'b' },
				kid: null,
				expirationTime: null,
				createdAt: new Date(),
				lastSuccessAt: null,
			});
			const notice = await h.notify.notify(ADA, { type: 'comment' });
			const report = await h.notify.deliver({ noticeId: notice?.id ?? '' });
			expect(report.push).toEqual([]);
			expect(h.push?.sent).toEqual([]);
		}
	});
});

describe('deliver: push outcomes', () => {
	test('sent records the last success; gone deletes the subscription', async () => {
		const h = makeNotify({
			push: {
				outcome: (t) =>
					t.endpoint.endsWith('-2') ? { kind: 'gone' } : { kind: 'sent' },
			},
		});
		await h.notify.subscribePush(ADA, subscriptionJson(1));
		await h.notify.subscribePush(ADA, subscriptionJson(2));
		const report = await h.notify.deliver({
			noticeId: (await noticeOf(h, 'comment')).id,
		});
		expect(report.push.map((o) => o.status)).toEqual(['sent', 'gone']);
		const left = await h.store.listSubscriptions(ADA);
		expect(left.map((s) => s.endpoint)).toEqual([subscriptionJson(1).endpoint]);
		expect(left[0]?.lastSuccessAt).not.toBeNull();
	});

	test('refused completes without throwing', async () => {
		const h = makeNotify({
			push: { outcome: () => ({ kind: 'refused', reason: 'rejected' }) },
		});
		await h.notify.subscribePush(ADA, subscriptionJson(1));
		const report = await h.notify.deliver({
			noticeId: (await noticeOf(h, 'comment')).id,
		});
		expect(report.push).toEqual([{ status: 'refused', reason: 'rejected' }]);
		expect((await h.store.listSubscriptions(ADA)).length).toBe(1);
	});

	test('retryable throws after the other subscriptions were tried', async () => {
		const h = makeNotify({
			push: {
				outcome: (t) =>
					t.endpoint.endsWith('-1')
						? { kind: 'retryable', retryAfterMs: 5000 }
						: { kind: 'sent' },
			},
		});
		await h.notify.subscribePush(ADA, subscriptionJson(1));
		await h.notify.subscribePush(ADA, subscriptionJson(2));
		const notice = await noticeOf(h, 'comment');
		const error = await h.notify
			.deliver({ noticeId: notice.id })
			.catch((e: unknown) => e);
		expect(error).toBeInstanceOf(NotifyError);
		expect((error as NotifyError).code).toBe('delivery-retryable');
		expect((error as NotifyError).retryAfterMs).toBe(5000);
		expect(h.push?.sent.length).toBe(2);
	});

	test('a payload too large even without its body is refused', async () => {
		const h = makeNotify({
			render: () => ({ title: 'x'.repeat(4000), href: '/a' }),
		});
		await h.notify.subscribePush(ADA, subscriptionJson(1));
		const report = await h.notify.deliver({
			noticeId: (await noticeOf(h, 'comment')).id,
		});
		expect(report.push).toEqual([
			{ status: 'refused', reason: 'payload-too-large' },
		]);
		expect(h.push?.sent).toEqual([]);
	});

	test('a long body is cut to fit', async () => {
		const h = makeNotify({
			render: () => ({ title: 't', body: 'é'.repeat(5000), href: '/a' }),
		});
		await h.notify.subscribePush(ADA, subscriptionJson(1));
		await h.notify.preferences.update(ADA, { showPreviews: true });
		await h.notify.deliver({ noticeId: (await noticeOf(h, 'comment')).id });
		const payload = h.push?.sent[0]?.payload ?? '';
		expect(new TextEncoder().encode(payload).length).toBeLessThanOrEqual(3993);
		expect(JSON.parse(payload).body.endsWith('…')).toBe(true);
	});

	test('refuses an off-origin url', async () => {
		const h = makeNotify({
			render: () => ({ title: 't', href: 'https://evil.example/x' }),
		});
		await h.notify.subscribePush(ADA, subscriptionJson(1));
		const report = await h.notify.deliver({
			noticeId: (await noticeOf(h, 'comment')).id,
		});
		expect(report.push).toEqual([{ status: 'refused', reason: 'invalid-url' }]);
	});
});

describe('deliver: mail', () => {
	test('mails a verified address when the type or the user turned mail on', async () => {
		const h = makeNotify();
		const report = await h.notify.deliver({
			noticeId: (await noticeOf(h, 'invoice')).id,
		});
		expect(report.mail).toEqual({ status: 'sent' });
		expect(h.mail?.sent.length).toBe(1);
		const [message] = h.mail?.sent ?? [];
		expect(message?.to).toBe('ada@example.com');
		expect(message?.idempotencyKey).toMatch(/^notice-/);
		expect(message?.subject).toBe('You have a notification');
		expect(message?.text).not.toContain('secret text');
	});

	test('does not mail by default, with no verified email, or without a mailer', async () => {
		const byDefault = makeNotify();
		await byDefault.notify.deliver({
			noticeId: (await noticeOf(byDefault, 'comment')).id,
		});
		expect(byDefault.mail?.sent).toEqual([]);

		const unverified = makeNotify({
			contact: { locale: 'en', canReceive: true },
		});
		const report = await unverified.notify.deliver({
			noticeId: (await noticeOf(unverified, 'invoice')).id,
		});
		expect(report.mail).toBeNull();
		expect(unverified.mail?.sent).toEqual([]);

		const noMailer = makeNotify({ mail: false });
		expect(
			(
				await noMailer.notify.deliver({
					noticeId: (await noticeOf(noMailer, 'invoice')).id,
				})
			).mail,
		).toBeNull();
	});
});

describe('deliver: mail content', () => {
	test('locked mail goes out whatever the user chose', async () => {
		const h = makeNotify();
		await h.notify.deliver({ noticeId: (await noticeOf(h, 'security')).id });
		expect(h.mail?.sent.length).toBe(1);
	});

	test('escapes the body in html and shows it with a preview', async () => {
		const h = makeNotify({
			render: () => ({
				title: 't',
				body: '<b>&',
				href: '/x?a=1&b=2',
			}),
		});
		await h.notify.preferences.update(ADA, {
			showPreviews: true,
			value: { comment: { mail: true } },
		});
		await h.notify.deliver({ noticeId: (await noticeOf(h, 'comment')).id });
		expect(h.mail?.sent[0]?.html).toContain('&lt;b&gt;&amp;');
		expect(h.mail?.sent[0]?.text).toContain('<b>&');
		expect(h.mail?.sent[0]?.text).toContain('https://app.example/x?a=1&b=2');
		expect(h.mail?.sent[0]?.html).toContain(
			'href="https://app.example/x?a=1&amp;b=2"',
		);
	});

	test('refuses an href that is not an app path, as push does', async () => {
		const h = makeNotify({
			render: () => ({ title: 't', href: 'https://evil.example/x' }),
		});
		const report = await h.notify.deliver({
			noticeId: (await noticeOf(h, 'invoice')).id,
		});
		expect(report.mail).toEqual({ status: 'refused', reason: 'invalid-url' });
		expect(h.mail?.sent).toEqual([]);
	});

	test('a refused message completes; any other failure throws', async () => {
		const h = makeNotify();
		const notice = await noticeOf(h, 'invoice');
		const refused = new Error('bad address');
		refused.name = 'MailRefused';
		if (h.mail) h.mail.fail = refused;
		expect((await h.notify.deliver({ noticeId: notice.id })).mail).toEqual({
			status: 'refused',
			reason: 'bad address',
		});
		if (h.mail) h.mail.fail = new Error('timeout');
		await expect(h.notify.deliver({ noticeId: notice.id })).rejects.toThrow(
			'timeout',
		);
	});
});

describe('deliver: seams', () => {
	test('an unknown notice is skipped, not an error', async () => {
		const h = makeNotify();
		expect(await h.notify.deliverMail('missing')).toEqual({
			status: 'skipped',
			reason: 'notice-not-found',
		});
		expect(await h.notify.deliverPush('missing', 's')).toEqual({
			status: 'skipped',
			reason: 'notice-not-found',
		});
		expect(await h.notify.deliver({ noticeId: 'missing' })).toEqual({
			noticeId: 'missing',
			push: [],
			mail: null,
		});
	});

	test("deliverPush skips a subscription that is not the recipient's", async () => {
		const h = makeNotify();
		const notice = await noticeOf(h, 'comment');
		expect(await h.notify.deliverPush(notice.id, 'missing')).toEqual({
			status: 'skipped',
			reason: 'subscription-not-found',
		});
	});

	test('the inline dispatcher runs delivery on notify', async () => {
		const h = makeNotify();
		h.dispatcher.handler = h.notify.deliver;
		await h.notify.subscribePush(ADA, subscriptionJson(1));
		await h.notify.notify(ADA, { type: 'comment', ref: 'x' });
		expect(h.push?.sent.length).toBe(1);
	});
});
