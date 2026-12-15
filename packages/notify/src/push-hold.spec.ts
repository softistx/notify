import { describe, expect, test } from 'bun:test';
import { defineNotices } from './catalogue';
import { createNotify } from './notify';
import { ADA, fakeKeys, render } from './notify.fixtures';
import {
	createFakeMailer,
	createFakePushSender,
	createInlineDispatcher,
	createMemoryStore,
} from './testing';

const catalogue = defineNotices({
	types: {
		attendance: { push: { groupWithinMs: 15 * 60_000 } },
		comment: {},
		alert: { defaults: { mail: true } },
		security: { sensitive: true, push: { ignoreQuietHours: true } },
	},
});

const NIGHT = { start: '21:00', end: '07:00', timeZone: 'America/Toronto' };

/** 2030-01 at the given Toronto wall time (EST, UTC-5), the 15th unless told. */
const at = (time: string, day = 15) =>
	new Date(`2030-01-${day}T${time}:00-05:00`);

function harness(start: Date) {
	let now = start;
	let sequence = 0;
	const clock = () => now;
	const store = createMemoryStore();
	const dispatcher = createInlineDispatcher({ clock });
	const push = createFakePushSender();
	const mail = createFakeMailer();
	const notify = createNotify({
		catalogue,
		store,
		dispatcher,
		render: (notice, context) => {
			const view = render(notice, context);
			return context.count && context.count > 1
				? { ...view, title: `${context.count} notifications` }
				: view;
		},
		recipients: {
			contact: async () => ({
				locale: 'en',
				email: 'ada@example.com',
				canReceive: true,
			}),
		},
		push,
		mail,
		baseUrl: 'https://app.example',
		clock,
		newId: () => `n${++sequence}`,
	});
	dispatcher.handler = (job) => notify.deliver(job);
	return {
		notify,
		store,
		dispatcher,
		push,
		mail,
		advance: async (to: Date) => {
			now = to;
			return dispatcher.releaseDue();
		},
		setNow: (to: Date) => {
			now = to;
		},
	};
}

async function subscribed(start: Date) {
	const h = harness(start);
	await h.notify.subscribePush(ADA, {
		endpoint: 'https://push.example/device-1',
		expirationTime: null,
		keys: fakeKeys(1),
	});
	return h;
}

describe('quiet hours', () => {
	test('a push due in quiet hours is held and released once, grouped', async () => {
		const h = await subscribed(at('23:00'));
		await h.notify.preferences.update(ADA, { quietHours: NIGHT });
		await h.notify.notify(ADA, { type: 'comment', data: { text: 'a' } });
		await h.notify.notify(ADA, { type: 'attendance' });
		expect(h.push.sent).toHaveLength(0);
		expect(await h.advance(at('06:59', 16))).toBe(0);
		expect(h.push.sent).toHaveLength(0);
		await h.advance(at('07:00', 16));
		expect(h.push.sent).toHaveLength(1);
		expect(JSON.parse(h.push.sent[0]?.payload ?? '{}').title).toBe(
			'2 notifications',
		);
	});

	test('in-app is never held', async () => {
		const h = await subscribed(at('23:00'));
		await h.notify.preferences.update(ADA, { quietHours: NIGHT });
		await h.notify.notify(ADA, { type: 'comment' });
		const page = await h.notify.notices.list(ADA, {});
		expect(page.items).toHaveLength(1);
	});

	test('a single held notice goes out as its normal push', async () => {
		const h = await subscribed(at('23:00'));
		await h.notify.preferences.update(ADA, {
			quietHours: NIGHT,
			showPreviews: true,
		});
		await h.notify.notify(ADA, { type: 'comment', data: { text: 'hello' } });
		await h.advance(at('07:00', 16));
		expect(h.push.sent).toHaveLength(1);
		const payload = JSON.parse(h.push.sent[0]?.payload ?? '{}');
		expect(payload.title).toBe('New comment');
		expect(payload.body).toBe('hello');
	});

	test('a grouped push never carries content, previews on', async () => {
		const h = await subscribed(at('23:00'));
		await h.notify.preferences.update(ADA, {
			quietHours: NIGHT,
			showPreviews: true,
		});
		await h.notify.notify(ADA, { type: 'comment', data: { text: 'secret' } });
		await h.notify.notify(ADA, { type: 'comment', data: { text: 'more' } });
		await h.advance(at('07:00', 16));
		expect(h.push.sent).toHaveLength(1);
		expect(h.push.sent[0]?.payload).not.toContain('secret');
	});

	test('a notice read in-app before the release is dropped from the push', async () => {
		const h = await subscribed(at('23:00'));
		await h.notify.preferences.update(ADA, {
			quietHours: NIGHT,
			showPreviews: true,
		});
		const first = await h.notify.notify(ADA, { type: 'comment' });
		await h.notify.notify(ADA, { type: 'comment' });
		await h.notify.markRead(ADA, [first?.id ?? '']);
		await h.advance(at('07:00', 16));
		expect(h.push.sent).toHaveLength(1);
		expect(JSON.parse(h.push.sent[0]?.payload ?? '{}').title).toBe(
			'New comment',
		);
	});

	test('everything read before the release sends nothing', async () => {
		const h = await subscribed(at('23:00'));
		await h.notify.preferences.update(ADA, { quietHours: NIGHT });
		await h.notify.notify(ADA, { type: 'comment' });
		await h.notify.markRead(ADA, 'all');
		await h.advance(at('07:00', 16));
		expect(h.push.sent).toHaveLength(0);
	});

	test('a job that runs after its notice was carried pushes nothing more', async () => {
		const h = await subscribed(at('23:00'));
		await h.notify.preferences.update(ADA, { quietHours: NIGHT });
		await h.notify.notify(ADA, { type: 'comment' });
		const second = await h.notify.notify(ADA, { type: 'comment' });
		await h.advance(at('07:00', 16));
		await h.notify.deliver({
			noticeId: second?.id ?? '',
			only: 'push',
		});
		expect(h.push.sent).toHaveLength(1);
	});

	test('outside the window a push goes out at once', async () => {
		const h = await subscribed(at('12:00'));
		await h.notify.preferences.update(ADA, { quietHours: NIGHT });
		await h.notify.notify(ADA, { type: 'comment' });
		expect(h.push.sent).toHaveLength(1);
	});

	test('a type that ignores quiet hours is pushed at once', async () => {
		const h = await subscribed(at('23:00'));
		await h.notify.preferences.update(ADA, { quietHours: NIGHT });
		await h.notify.notify(ADA, { type: 'security' });
		expect(h.push.sent).toHaveLength(1);
	});

	test('quiet hours are read back and can be cleared', async () => {
		const h = await subscribed(at('12:00'));
		expect((await h.notify.preferences.get(ADA)).quietHours).toBeNull();
		const view = await h.notify.preferences.update(ADA, {
			quietHours: NIGHT,
		});
		expect(view.quietHours).toEqual(NIGHT);
		const cleared = await h.notify.preferences.update(ADA, {
			quietHours: null,
		});
		expect(cleared.quietHours).toBeNull();
	});

	test('a malformed window or zone is refused', async () => {
		const h = await subscribed(at('12:00'));
		for (const quietHours of [
			{ ...NIGHT, start: '25:00' },
			{ ...NIGHT, end: '7:00' },
			{ ...NIGHT, timeZone: 'Mars/Olympus' },
			{ ...NIGHT, end: NIGHT.start },
		]) {
			await expect(
				h.notify.preferences.update(ADA, { quietHours }),
			).rejects.toMatchObject({ code: 'invalid-argument' });
		}
	});

	test('mail is not held', async () => {
		const h = await subscribed(at('23:00'));
		await h.notify.preferences.update(ADA, { quietHours: NIGHT });
		await h.notify.notify(ADA, { type: 'alert' });
		expect(h.mail.sent).toHaveLength(1);
		expect(h.push.sent).toHaveLength(0);
		expect(h.dispatcher.jobs.map((job) => job.only)).toEqual(['mail', 'push']);
		await h.advance(at('07:00', 16));
		expect(h.mail.sent).toHaveLength(1);
		expect(h.push.sent).toHaveLength(1);
	});
});

describe('grouping window', () => {
	test('notices of one type inside the window become one push', async () => {
		const h = await subscribed(at('12:00'));
		await h.notify.notify(ADA, { type: 'attendance' });
		h.setNow(at('12:05'));
		await h.notify.notify(ADA, { type: 'attendance' });
		await h.notify.notify(ADA, { type: 'comment' });
		expect(h.push.sent).toHaveLength(1); // the comment, at once
		await h.advance(at('12:15'));
		expect(h.push.sent).toHaveLength(2);
		expect(JSON.parse(h.push.sent[1]?.payload ?? '{}').title).toBe(
			'2 notifications',
		);
		await h.advance(at('12:30'));
		expect(h.push.sent).toHaveLength(2);
	});

	test('a notice after the window opens a new one', async () => {
		const h = await subscribed(at('12:00'));
		await h.notify.preferences.update(ADA, { showPreviews: true });
		await h.notify.notify(ADA, { type: 'attendance' });
		await h.advance(at('12:15'));
		await h.notify.notify(ADA, { type: 'attendance' });
		await h.advance(at('12:30'));
		expect(h.push.sent).toHaveLength(2);
		expect(JSON.parse(h.push.sent[1]?.payload ?? '{}').title).toBe(
			'New attendance',
		);
	});

	test('a window that ends inside quiet hours is released when they end', async () => {
		const h = await subscribed(at('20:55'));
		await h.notify.preferences.update(ADA, { quietHours: NIGHT });
		await h.notify.notify(ADA, { type: 'attendance' });
		await h.advance(at('21:10'));
		expect(h.push.sent).toHaveLength(0);
		await h.advance(at('07:00', 16));
		expect(h.push.sent).toHaveLength(1);
	});
});
