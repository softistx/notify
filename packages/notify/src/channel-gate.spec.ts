import { describe, expect, test } from 'bun:test';
import { defineNotices } from './catalogue';
import type { NotifyWarning } from './deliver';
import { ADA, makeNotify, subscriptionJson } from './notify.fixtures';
import type { AllowChannel, ChannelGateInput } from './ports';

/** A service whose gate answers from a list of "type:channel" it refuses. */
function gated(
	refused: readonly string[],
	extra?: { warnings?: NotifyWarning[] },
) {
	const asked: ChannelGateInput[] = [];
	const allowChannel: AllowChannel = async (input) => {
		asked.push(input);
		return !refused.includes(`${input.type}:${input.channel}`);
	};
	const h = makeNotify({
		notifyOptions: {
			allowChannel,
			...(extra?.warnings && {
				onWarning: (warning) => extra.warnings?.push(warning),
			}),
		},
	});
	return { ...h, asked };
}

const send = async (h: ReturnType<typeof gated>, type: string) => {
	const notice = await h.notify.notify(ADA, { type, ref: 'r', data: {} });
	if (!notice) throw new Error('no notice');
	return notice;
};

describe('allowChannel: delivery', () => {
	test('a gated type keeps its in-app notice and skips push and mail', async () => {
		const h = gated(['invoice:push', 'invoice:mail']);
		await h.notify.subscribePush(ADA, subscriptionJson(1));
		const notice = await send(h, 'invoice');
		expect(notice.inApp).toBe(true);
		const report = await h.notify.deliver({ noticeId: notice.id });
		expect(report.push).toEqual([]);
		expect(report.mail).toBeNull();
		expect(h.push?.sent.length).toBe(0);
		expect(h.mail?.sent.length).toBe(0);
		const page = await h.notify.notices.list(ADA, {});
		expect(page.items.length).toBe(1);
		// The gate is never asked about in-app.
		expect(
			h.asked.every((input) => input.channel !== ('inApp' as string)),
		).toBe(true);
	});

	test('the gate is asked with the recipient, type, channel and notice', async () => {
		const h = gated([]);
		await h.notify.subscribePush(ADA, subscriptionJson(1));
		const notice = await send(h, 'invoice');
		await h.notify.deliver({ noticeId: notice.id });
		expect(h.asked.map((input) => input.channel).sort()).toContain('push');
		expect(h.asked.map((input) => input.channel).sort()).toContain('mail');
		expect(h.asked[0]).toMatchObject({ recipient: ADA, type: 'invoice' });
		expect(h.asked[0]?.notice?.id).toBe(notice.id);
	});

	test('one channel gated leaves the other', async () => {
		const h = gated(['invoice:push']);
		await h.notify.subscribePush(ADA, subscriptionJson(1));
		const notice = await send(h, 'invoice');
		const report = await h.notify.deliver({ noticeId: notice.id });
		expect(report.push).toEqual([]);
		expect(report.mail?.status).toBe('sent');
	});

	test('planDelivery, deliverPush and deliverMail all honour the gate', async () => {
		const h = gated(['invoice:push', 'invoice:mail']);
		const sub = await h.notify.subscribePush(ADA, subscriptionJson(1));
		const notice = await send(h, 'invoice');
		expect(await h.notify.planDelivery(notice.id)).toEqual({
			push: [],
			mail: false,
		});
		// A job planned before the switch still stops at the step.
		const subscriptionId = (sub as { id: string }).id;
		expect(await h.notify.deliverPush(notice.id, subscriptionId)).toEqual({
			status: 'skipped',
			reason: 'channel-gated',
		});
		expect(await h.notify.deliverMail(notice.id)).toEqual({
			status: 'skipped',
			reason: 'channel-gated',
		});
	});

	test('a gate that throws fails closed and warns', async () => {
		const warnings: NotifyWarning[] = [];
		const error = new Error('policy store down');
		const h = makeNotify({
			notifyOptions: {
				allowChannel: () => {
					throw error;
				},
				onWarning: (warning) => warnings.push(warning),
			},
		});
		await h.notify.subscribePush(ADA, subscriptionJson(1));
		const notice = await send(h as never, 'invoice');
		const report = await h.notify.deliver({ noticeId: notice.id });
		expect(report.push).toEqual([]);
		expect(report.mail).toBeNull();
		expect(warnings.map((w) => w.code)).toEqual([
			'channel-gate-failed',
			'channel-gate-failed',
		]);
		expect(warnings[0]).toMatchObject({ noticeId: notice.id, error });
	});

	test('a gated type is never carried by another notice grouped push', async () => {
		const catalogue = defineNotices({ types: { quiet: {}, other: {} } });
		const h = makeNotify({
			notifyOptions: {
				catalogue,
				allowChannel: async ({ type }) => type !== 'quiet',
			},
		});
		await h.notify.subscribePush(ADA, subscriptionJson(1));
		await h.notify.preferences.update(ADA, {
			quietHours: { start: '00:00', end: '12:00', timeZone: 'UTC' },
		});
		const first = await send(h as never, 'quiet');
		const second = await send(h as never, 'other');
		expect(first.pushHold).toBe('quiet');
		const plan = await h.notify.planDelivery(second.id, { only: 'push' });
		expect(plan?.push.length).toBe(1);
		const [subscriptionId] = plan?.push ?? [];
		await h.notify.deliverPush(second.id, subscriptionId ?? '');
		expect(h.push?.sent.length).toBe(1);
		// One notice carried: a normal push, not a "2 notifications" group.
		expect(JSON.parse(h.push?.sent[0]?.payload ?? '').title).not.toContain('2');
		expect((await h.store.listPushedWith(ADA, second.id)).length).toBe(2);
	});
});

describe('allowChannel: preferences', () => {
	test('disabledBy lists the gated channels; the user choice is kept', async () => {
		const h = gated(['invoice:push', 'invoice:mail']);
		const view = await h.notify.preferences.get(ADA);
		expect(view.disabledBy).toEqual({
			invoice: { push: 'organisation', mail: 'organisation' },
		});
		expect(h.asked.every((input) => input.notice === null)).toBe(true);
		const updated = await h.notify.preferences.update(ADA, {
			value: { invoice: { push: true, mail: false } },
		});
		expect(updated.value['invoice']).toEqual({
			inApp: true,
			push: true,
			mail: false,
		});
		expect(updated.disabledBy['invoice']?.push).toBe('organisation');
	});

	test('the choice applies again when the gate lets the channel through', async () => {
		let open = false;
		const h = makeNotify({
			notifyOptions: { allowChannel: () => open },
		});
		await h.notify.subscribePush(ADA, subscriptionJson(1));
		await h.notify.preferences.update(ADA, {
			value: { comment: { push: true } },
		});
		expect(
			(await h.notify.preferences.get(ADA)).disabledBy['comment']?.push,
		).toBe('organisation');
		open = true;
		const view = await h.notify.preferences.get(ADA);
		expect(view.disabledBy).toEqual({});
		const notice = await send(h as never, 'comment');
		expect((await h.notify.deliver({ noticeId: notice.id })).push.length).toBe(
			1,
		);
	});

	test('without a gate nothing is disabled and behaviour is unchanged', async () => {
		const h = makeNotify();
		await h.notify.subscribePush(ADA, subscriptionJson(1));
		expect((await h.notify.preferences.get(ADA)).disabledBy).toEqual({});
		const notice = await send(h as never, 'comment');
		expect((await h.notify.deliver({ noticeId: notice.id })).push.length).toBe(
			1,
		);
	});

	test('a gate that throws marks the channel disabled', async () => {
		const h = makeNotify({
			notifyOptions: {
				allowChannel: async () => {
					throw new Error('down');
				},
			},
		});
		const view = await h.notify.preferences.get(ADA);
		expect(view.disabledBy['comment']).toEqual({
			push: 'organisation',
			mail: 'organisation',
		});
	});
});
