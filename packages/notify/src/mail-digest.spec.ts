import { describe, expect, test } from 'bun:test';
import { defineNotices } from './catalogue';
import { createNotify } from './notify';
import { ADA, BOB, fakeKeys } from './notify.fixtures';
import type { AllowChannel, Contact, Render, RenderContext } from './ports';
import {
	createFakeMailer,
	createFakePushSender,
	createInlineDispatcher,
	createMemoryStore,
} from './testing';

const catalogue = defineNotices({
	types: {
		homework: { defaults: { mail: true } },
		news: { defaults: { mail: true } },
		alert: { defaults: { mail: true }, mail: { immediate: true } },
		secret: { defaults: { mail: true }, sensitive: true },
		quiet: {},
	},
});

const DIGEST = { hour: '07:00', timeZone: 'America/Toronto' };
/** 2030-01 at the given Toronto wall time (EST, UTC-5). */
const at = (time: string, day = 15) =>
	new Date(`2030-01-${String(day).padStart(2, '0')}T${time}:00-05:00`);

const words: Render = (notice, context) => ({
	title:
		context.kind === 'digest'
			? `Daily digest (${context.count})`
			: `New ${notice.type}`,
	body:
		context.kind === 'digest' ? 'Your day' : String(notice.data['text'] ?? ''),
	href: context.kind === 'digest' ? '/inbox' : `/n/${notice.id}`,
});

function harness(
	options: {
		contact?: Contact;
		allowChannel?: AllowChannel;
		mail?: boolean;
		render?: Render;
	} = {},
) {
	let now = at('09:00');
	let sequence = 0;
	const clock = () => now;
	const store = createMemoryStore();
	const dispatcher = createInlineDispatcher({ clock });
	const mail = createFakeMailer();
	const push = createFakePushSender();
	let contact: Contact = options.contact ?? {
		locale: 'en',
		email: 'ada@example.com',
		canReceive: true,
	};
	const notify = createNotify({
		catalogue,
		store,
		dispatcher,
		render: options.render ?? words,
		recipients: {
			contact: async () => contact,
		},
		push,
		...(options.mail !== false && {
			mail,
			baseUrl: 'https://app.example',
		}),
		...(options.allowChannel && { allowChannel: options.allowChannel }),
		clock,
		newId: () => `n${++sequence}`,
	});
	dispatcher.handler = (job) => notify.deliver(job);
	return {
		notify,
		store,
		dispatcher,
		mail,
		push,
		setContact: (next: Contact) => {
			contact = next;
		},
		setNow: (to: Date) => {
			now = to;
		},
		advance: async (to: Date) => {
			now = to;
			return dispatcher.releaseDue();
		},
	};
}

async function withDigest(options: Parameters<typeof harness>[0] = {}) {
	const h = harness(options);
	await h.notify.preferences.update(ADA, { mailDigest: DIGEST });
	return h;
}

describe('preferences: mailDigest', () => {
	test('is null until set, read back, replaced and cleared', async () => {
		const h = harness();
		expect((await h.notify.preferences.get(ADA)).mailDigest).toBeNull();
		const view = await h.notify.preferences.update(ADA, {
			mailDigest: { hour: '07:00', timeZone: 'America/Toronto' },
		});
		expect(view.mailDigest).toEqual(DIGEST);
		await h.notify.preferences.update(ADA, { showPreviews: true });
		expect((await h.notify.preferences.get(ADA)).mailDigest).toEqual(DIGEST);
		expect(
			(await h.notify.preferences.update(ADA, { mailDigest: null })).mailDigest,
		).toBeNull();
		expect((await h.notify.preferences.get(BOB)).mailDigest).toBeNull();
	});

	test('refuses a bad hour or zone and changes nothing', async () => {
		const h = harness();
		for (const mailDigest of [
			{ hour: '7am', timeZone: 'UTC' },
			{ hour: '07:00', timeZone: 'Nowhere/Land' },
		]) {
			await expect(
				h.notify.preferences.update(ADA, {
					showPreviews: true,
					mailDigest,
				}),
			).rejects.toMatchObject({ code: 'invalid-argument' });
		}
		expect((await h.notify.preferences.get(ADA)).showPreviews).toBe(false);
	});
});

describe('the daily mail digest', () => {
	test('holds the day’s mails and sends ONE at the digest time', async () => {
		const h = await withDigest();
		const first = await h.notify.notify(ADA, {
			type: 'homework',
			data: { text: 'Maths' },
		});
		await h.notify.notify(ADA, { type: 'news', data: { text: 'Trip' } });
		expect(first?.mailHold).toBe('digest');
		expect(h.mail.sent).toEqual([]);
		// One digest job for the day, scheduled at 07:00 the next morning.
		const digests = h.dispatcher.jobs.filter((job) => job.only === 'digest');
		expect(digests).toHaveLength(1);
		expect(digests[0]?.notBefore).toBe(at('07:00', 16).getTime());
		expect(await h.advance(at('06:59', 16))).toBe(0);
		expect(await h.advance(at('07:00', 16))).toBe(1);
		expect(h.mail.sent).toHaveLength(1);
		const [mail] = h.mail.sent;
		expect(mail?.to).toBe('ada@example.com');
		expect(mail?.subject).toBe('Daily digest (2)');
		expect(mail?.idempotencyKey).toBe(digests[0]?.digest?.key);
		expect(mail?.text).toContain('New homework');
		expect(mail?.text).toContain('New news');
		expect(mail?.text).toContain('https://app.example/n/n1');
		expect(mail?.html).toContain('<ul>');
		// In-app is untouched by the digest.
		expect((await h.notify.notices.list(ADA, {})).items).toHaveLength(2);
	});

	test('a notice is never mailed twice: the next day lists only what is new', async () => {
		const h = await withDigest();
		await h.notify.notify(ADA, { type: 'homework' });
		await h.advance(at('07:00', 16));
		expect(h.mail.sent).toHaveLength(1);
		h.setNow(at('10:00', 16));
		await h.notify.notify(ADA, { type: 'news' });
		await h.advance(at('07:00', 17));
		expect(h.mail.sent).toHaveLength(2);
		expect(h.mail.sent[1]?.subject).toBe('Daily digest (1)');
		expect(h.mail.sent[1]?.text).not.toContain('New homework');
		expect(h.mail.sent[1]?.idempotencyKey).not.toBe(
			h.mail.sent[0]?.idempotencyKey,
		);
	});

	test('a notice created after the digest time waits for the next one', async () => {
		const h = await withDigest();
		await h.notify.notify(ADA, { type: 'homework' });
		h.setNow(at('07:30', 16));
		await h.notify.notify(ADA, { type: 'news' });
		await h.advance(at('07:30', 16));
		expect(h.mail.sent).toHaveLength(1);
		expect(h.mail.sent[0]?.text).not.toContain('New news');
		await h.advance(at('07:00', 17));
		expect(h.mail.sent).toHaveLength(2);
		expect(h.mail.sent[1]?.text).toContain('New news');
	});

	test('an immediate type is mailed at once and left out of the digest', async () => {
		const h = await withDigest();
		const urgent = await h.notify.notify(ADA, { type: 'alert' });
		expect(urgent?.mailHold ?? null).toBeNull();
		expect(h.mail.sent).toHaveLength(1);
		expect(h.mail.sent[0]?.idempotencyKey).toBe('notice-n1');
		await h.notify.notify(ADA, { type: 'homework' });
		await h.advance(at('07:00', 16));
		expect(h.mail.sent).toHaveLength(2);
		expect(h.mail.sent[1]?.text).not.toContain('New alert');
	});

	test('without a digest, mail goes out at once as before', async () => {
		const h = harness();
		await h.notify.notify(ADA, { type: 'homework' });
		expect(h.mail.sent).toHaveLength(1);
		expect(h.dispatcher.jobs.some((job) => job.only === 'digest')).toBe(false);
	});

	test('a type whose mail is off is not held, and sends nothing', async () => {
		const h = await withDigest();
		const notice = await h.notify.notify(ADA, { type: 'quiet' });
		expect(notice?.mailHold ?? null).toBeNull();
		expect(h.dispatcher.jobs.some((job) => job.only === 'digest')).toBe(false);
	});

	test('without a mailer nothing is held', async () => {
		const h = await withDigest({ mail: false });
		const notice = await h.notify.notify(ADA, { type: 'homework' });
		expect(notice?.mailHold ?? null).toBeNull();
		expect(h.dispatcher.jobs.some((job) => job.only === 'digest')).toBe(false);
	});

	test('push is not held by the digest', async () => {
		const h = await withDigest();
		await h.notify.subscribePush(ADA, {
			endpoint: 'https://push.example/device-1',
			expirationTime: null,
			keys: fakeKeys(1),
		});
		await h.notify.notify(ADA, { type: 'homework', data: { text: 'x' } });
		expect(h.push.sent).toHaveLength(1);
		expect(h.mail.sent).toEqual([]);
	});

	test('the digest rechecks the mail choice at its time', async () => {
		const h = await withDigest();
		await h.notify.notify(ADA, { type: 'homework' });
		await h.notify.notify(ADA, { type: 'news' });
		await h.notify.preferences.update(ADA, {
			value: { homework: { mail: false } },
		});
		await h.advance(at('07:00', 16));
		expect(h.mail.sent).toHaveLength(1);
		expect(h.mail.sent[0]?.subject).toBe('Daily digest (1)');
		expect(h.mail.sent[0]?.text).not.toContain('New homework');
	});

	test('the digest asks the gate per notice and sends nothing when all are gated', async () => {
		const asked: string[] = [];
		const h = await withDigest({
			allowChannel: ({ type, channel }) => {
				asked.push(`${type}:${channel}`);
				return type !== 'homework';
			},
		});
		await h.notify.notify(ADA, { type: 'homework' });
		await h.advance(at('07:00', 16));
		expect(h.mail.sent).toEqual([]);
		expect(asked).toContain('homework:mail');
		// The gated notice is not mailed later either.
		await h.advance(at('07:00', 17));
		expect(h.mail.sent).toEqual([]);
	});

	test('a recipient who cannot be mailed keeps the notices for the next digest', async () => {
		const h = await withDigest();
		h.setContact({ locale: 'en', canReceive: true });
		await h.notify.notify(ADA, { type: 'homework' });
		await h.advance(at('07:00', 16));
		expect(h.mail.sent).toEqual([]);
		expect((await h.store.getNotice('n1'))?.mailedWith ?? null).toBeNull();
		// A verified address later: the next digest carries the notice.
		h.setContact({ locale: 'en', email: 'ada@example.com', canReceive: true });
		h.setNow(at('10:00', 16));
		await h.notify.notify(ADA, { type: 'news' });
		await h.advance(at('07:00', 17));
		expect(h.mail.sent).toHaveLength(1);
		expect(h.mail.sent[0]?.subject).toBe('Daily digest (2)');
	});

	test('a failed send is retried with the same notices and the same key', async () => {
		const h = await withDigest();
		await h.notify.notify(ADA, { type: 'homework' });
		h.mail.fail = new Error('smtp down');
		await expect(h.advance(at('07:00', 16))).rejects.toThrow('smtp down');
		h.mail.fail = undefined;
		const job = h.dispatcher.jobs.find((entry) => entry.only === 'digest');
		await h.notify.deliver(job ?? { noticeId: 'n1' });
		expect(h.mail.sent).toHaveLength(1);
		expect(h.mail.sent[0]?.text).toContain('New homework');
		expect(h.mail.sent[0]?.idempotencyKey).toBe(job?.digest?.key);
	});

	test('a refused digest is final, not retried', async () => {
		const h = await withDigest();
		await h.notify.notify(ADA, { type: 'homework' });
		const refusal = new Error('bad address');
		refusal.name = 'MailRefused';
		h.mail.fail = refusal;
		await h.advance(at('07:00', 16));
		expect(h.mail.sent).toEqual([]);
	});

	test('the renderer gets the digest context, and a sensitive notice stays generic', async () => {
		const seen: RenderContext[] = [];
		const h = await withDigest({
			render: (notice, context) => {
				seen.push(context);
				return {
					title: context.preview ? `Full ${notice.type}` : 'You have mail',
					body: context.preview ? 'secret text' : 'hidden',
					href: '/inbox',
				};
			},
		});
		await h.notify.preferences.update(ADA, { showPreviews: true });
		await h.notify.notify(ADA, { type: 'homework' });
		await h.notify.notify(ADA, { type: 'secret' });
		await h.advance(at('07:00', 16));
		const digest = seen.find((context) => context.kind === 'digest');
		expect(digest?.count).toBe(2);
		expect(digest?.channel).toBe('mail');
		expect(digest?.notices?.map((notice) => notice.type)).toEqual([
			'homework',
			'secret',
		]);
		// One sensitive notice makes the lead line generic.
		expect(digest?.preview).toBe(false);
		const mail = h.mail.sent[0];
		expect(mail?.text).toContain('Full homework');
		expect(mail?.text).toContain('You have mail');
		expect(mail?.text).not.toContain('hidden');
	});

	test('a notice read in the app before the digest is still listed', async () => {
		const h = await withDigest();
		await h.notify.notify(ADA, { type: 'homework' });
		await h.notify.markRead(ADA, 'all');
		await h.advance(at('07:00', 16));
		expect(h.mail.sent).toHaveLength(1);
	});

	test('recipients are digested apart', async () => {
		const h = await withDigest();
		await h.notify.preferences.update(BOB, { mailDigest: DIGEST });
		await h.notify.notify(ADA, { type: 'homework' });
		await h.notify.notify(BOB, { type: 'homework' });
		await h.advance(at('07:00', 16));
		expect(h.mail.sent).toHaveLength(2);
		expect(h.mail.sent[0]?.idempotencyKey).not.toBe(
			h.mail.sent[1]?.idempotencyKey,
		);
	});
});
