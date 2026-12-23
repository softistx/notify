import { describe, expect, test } from 'bun:test';
import { defineNotices } from './catalogue';
import { createNotify } from './notify';
import { ADA, BOB } from './notify.fixtures';
import type { AllowChannel, Contact, Render } from './ports';
import {
	createFakeMailer,
	createInlineDispatcher,
	createMemoryStore,
} from './testing';

const catalogue = defineNotices({
	types: {
		slow: { defaults: { mail: true }, mail: { groupWithinMs: 600_000 } },
		fast: { defaults: { mail: true }, mail: { groupWithinMs: 60_000 } },
		secret: {
			defaults: { mail: true },
			mail: { groupWithinMs: 600_000 },
			sensitive: true,
		},
		alert: { defaults: { mail: true }, mail: { immediate: true } },
		plain: { defaults: { mail: true } },
	},
});

const start = new Date('2030-01-15T09:00:00Z');
const after = (ms: number) => new Date(start.getTime() + ms);

const words: Render = (notice, context) => ({
	title:
		context.kind === 'digest'
			? `Summary (${context.count})`
			: `New ${notice.type}`,
	body:
		context.kind === 'digest' ? 'Grouped' : String(notice.data['text'] ?? ''),
	href: context.kind === 'digest' ? '/inbox' : `/n/${notice.id}`,
});

function harness(
	options: { allowChannel?: AllowChannel; mail?: boolean } = {},
) {
	let now = start;
	let sequence = 0;
	const clock = () => now;
	const store = createMemoryStore();
	const dispatcher = createInlineDispatcher({ clock });
	const mail = createFakeMailer();
	const contact: Contact = {
		locale: 'en',
		email: 'ada@example.com',
		canReceive: true,
	};
	const notify = createNotify({
		catalogue,
		store,
		dispatcher,
		render: words,
		recipients: { contact: async () => contact },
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
		mail,
		setNow: (to: Date) => {
			now = to;
		},
		advance: async (ms: number) => {
			now = after(ms);
			return dispatcher.releaseDue();
		},
	};
}

type Harness = ReturnType<typeof harness>;
const subjects = (h: Harness) => h.mail.sent.map((sent) => sent.subject);
const keys = (h: Harness) => h.mail.sent.map((sent) => sent.idempotencyKey);

describe('mail.groupWithinMs', () => {
	test('sends ONE summary when the first notice’s window closes', async () => {
		const h = harness();
		await h.notify.notify(ADA, { type: 'slow', data: { text: 'a' } });
		h.setNow(after(1_000));
		// A shorter window joining later does not shorten the open one.
		await h.notify.notify(ADA, { type: 'fast', data: { text: 'b' } });
		await h.advance(61_000);
		expect(h.mail.sent).toHaveLength(0);
		await h.advance(600_000);
		expect(subjects(h)).toEqual(['Summary (2)']);
		expect(keys(h)).toEqual(['window-n1']);
		await h.advance(3_600_000);
		expect(h.mail.sent).toHaveLength(1);
	});

	test('opens a new window after one closed', async () => {
		const h = harness();
		await h.notify.notify(ADA, { type: 'fast', data: { text: 'a' } });
		await h.advance(60_000);
		await h.notify.notify(ADA, { type: 'fast', data: { text: 'b' } });
		await h.advance(90_000);
		expect(h.mail.sent).toHaveLength(1);
		await h.advance(120_000);
		expect(keys(h)).toEqual(['window-n1', 'window-n2']);
	});

	test('one unread notice left goes out as its normal mail', async () => {
		const h = harness();
		const first = await h.notify.notify(ADA, {
			type: 'slow',
			data: { text: 'a' },
		});
		await h.notify.notify(ADA, { type: 'slow', data: { text: 'b' } });
		await h.notify.markRead(ADA, [first?.id ?? '']);
		await h.advance(600_000);
		expect(subjects(h)).toEqual(['New slow']);
		expect(keys(h)).toEqual(['window-n1']);
	});

	test('sends nothing when every notice was read', async () => {
		const h = harness();
		await h.notify.notify(ADA, { type: 'slow', data: { text: 'a' } });
		await h.notify.notify(ADA, { type: 'slow', data: { text: 'b' } });
		await h.notify.markRead(ADA, ['n1', 'n2']);
		await h.advance(600_000);
		expect(h.mail.sent).toHaveLength(0);
	});

	test('windows are per recipient', async () => {
		const h = harness();
		await h.notify.notify(ADA, { type: 'fast', data: { text: 'a' } });
		await h.notify.notify(BOB, { type: 'fast', data: { text: 'b' } });
		await h.advance(60_000);
		expect(subjects(h)).toEqual(['New fast', 'New fast']);
	});

	test('a daily digest keeps its digest, the window does not apply', async () => {
		const h = harness();
		await h.notify.preferences.update(ADA, {
			mailDigest: { hour: '12:00', timeZone: 'UTC' },
		});
		await h.notify.notify(ADA, { type: 'fast', data: { text: 'a' } });
		await h.advance(60_000);
		expect(h.mail.sent).toHaveLength(0);
		expect(await h.store.findHeldMail(ADA)).toBeNull();
		await h.advance(3 * 3_600_000);
		expect(h.mail.sent).toHaveLength(1);
		expect(keys(h)[0]).toStartWith('digest-');
	});

	test('immediate and ungrouped types are not held', async () => {
		const h = harness();
		await h.notify.notify(ADA, { type: 'alert', data: { text: 'a' } });
		await h.notify.notify(ADA, { type: 'plain', data: { text: 'b' } });
		await h.advance(0);
		expect(subjects(h)).toEqual(['New alert', 'New plain']);
	});

	test('rechecks the mail choice when the window closes', async () => {
		const h = harness();
		await h.notify.notify(ADA, { type: 'slow', data: { text: 'a' } });
		await h.notify.notify(ADA, { type: 'fast', data: { text: 'b' } });
		await h.notify.preferences.update(ADA, {
			value: { slow: { mail: false } },
		});
		await h.advance(600_000);
		expect(subjects(h)).toEqual(['New fast']);
	});

	test('asks the gate when the window closes', async () => {
		let open = true;
		const h = harness({ allowChannel: () => open });
		await h.notify.notify(ADA, { type: 'slow', data: { text: 'a' } });
		open = false;
		await h.advance(600_000);
		expect(h.mail.sent).toHaveLength(0);
	});

	test('a sensitive notice alone stays generic', async () => {
		const h = harness();
		await h.notify.notify(ADA, {
			type: 'secret',
			data: { text: 'hidden words' },
		});
		await h.advance(600_000);
		expect(h.mail.sent).toHaveLength(1);
		expect(JSON.stringify(h.mail.sent[0])).not.toContain('hidden words');
	});

	test('a failed send is retried with the same notices and the same key', async () => {
		const h = harness();
		await h.notify.notify(ADA, { type: 'fast', data: { text: 'a' } });
		await h.notify.notify(ADA, { type: 'fast', data: { text: 'b' } });
		h.mail.fail = new Error('smtp down');
		h.setNow(after(60_000));
		const job = { noticeId: 'n1', only: 'mail-window' as const };
		await expect(h.notify.deliver(job)).rejects.toThrow();
		h.mail.fail = undefined;
		// Held after the claim: it belongs to the next window.
		await h.notify.notify(ADA, { type: 'fast', data: { text: 'c' } });
		await h.notify.deliver(job);
		expect(subjects(h)).toEqual(['Summary (2)']);
		expect(keys(h)).toEqual(['window-n1']);
		expect((await h.store.findHeldMail(ADA))?.id).toBe('n3');
	});

	test('a later job sends nothing once the window was claimed', async () => {
		const h = harness();
		await h.notify.notify(ADA, { type: 'fast', data: { text: 'a' } });
		await h.notify.notify(ADA, { type: 'fast', data: { text: 'b' } });
		await h.advance(60_000);
		await h.notify.deliver({ noticeId: 'n2', only: 'mail-window' });
		expect(h.mail.sent).toHaveLength(1);
	});

	test('a later job takes over a window whose own job was lost', async () => {
		const h = harness();
		await h.notify.notify(ADA, { type: 'fast', data: { text: 'a' } });
		h.setNow(after(30_000));
		await h.notify.notify(ADA, { type: 'fast', data: { text: 'b' } });
		h.setNow(after(90_000));
		await h.notify.deliver({ noticeId: 'n2', only: 'mail-window' });
		expect(subjects(h)).toEqual(['Summary (2)']);
		expect(keys(h)).toEqual(['window-n2']);
	});

	test('without a mailer nothing is held', async () => {
		const h = harness({ mail: false });
		await h.notify.notify(ADA, { type: 'fast', data: { text: 'a' } });
		expect(await h.store.findHeldMail(ADA)).toBeNull();
	});
});
