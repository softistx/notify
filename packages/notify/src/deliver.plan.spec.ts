import { describe, expect, test } from 'bun:test';
import { ADA, makeNotify, subscriptionJson } from './notify.fixtures';

const noticeOf = async (h: ReturnType<typeof makeNotify>, type: string) => {
	const notice = await h.notify.notify(ADA, { type });
	if (!notice) throw new Error('no notice');
	return notice;
};

describe('planDelivery', () => {
	test('lists the subscriptions to push to and whether to mail', async () => {
		const h = makeNotify();
		const one = await h.notify.subscribePush(ADA, subscriptionJson(1));
		const two = await h.notify.subscribePush(ADA, subscriptionJson(2));
		const comment = await noticeOf(h, 'comment');
		expect(await h.notify.planDelivery(comment.id)).toEqual({
			push: [one.id, two.id],
			mail: false,
		});
		const invoice = await noticeOf(h, 'invoice');
		expect((await h.notify.planDelivery(invoice.id))?.mail).toBe(true);
	});

	test('is null for an absent notice or an unreachable recipient', async () => {
		const h = makeNotify();
		expect(await h.notify.planDelivery('missing')).toBeNull();
		const gone = makeNotify({ contact: { locale: 'en', canReceive: false } });
		expect(
			await gone.notify.planDelivery((await noticeOf(gone, 'comment')).id),
		).toBeNull();
	});

	test('plans no push without keys, no mail without an address', async () => {
		const h = makeNotify({
			push: { keys: null },
			contact: { locale: 'en', canReceive: true },
		});
		const plan = await h.notify.planDelivery((await noticeOf(h, 'invoice')).id);
		expect(plan).toEqual({ push: [], mail: false });
	});

	test('deliver runs the plan', async () => {
		const h = makeNotify();
		await h.notify.subscribePush(ADA, subscriptionJson(1));
		const invoice = await noticeOf(h, 'invoice');
		const report = await h.notify.deliver({ noticeId: invoice.id });
		expect(report.push.map((o) => o.status)).toEqual(['sent']);
		expect(report.mail).toEqual({ status: 'sent' });
	});
});

describe('a sent push that cannot be recorded', () => {
	const failing = (h: ReturnType<typeof makeNotify>) => {
		h.store.markSubscriptionSuccess = async () => {
			throw new Error('store down');
		};
	};

	test('is still sent, and reported through onWarning', async () => {
		const warnings: unknown[] = [];
		const h = makeNotify({
			notifyOptions: { onWarning: (warning) => warnings.push(warning) },
		});
		const device = await h.notify.subscribePush(ADA, subscriptionJson(1));
		failing(h);
		const notice = await noticeOf(h, 'comment');
		const report = await h.notify.deliver({ noticeId: notice.id });
		expect(report.push).toEqual([{ status: 'sent' }]);
		expect(warnings).toMatchObject([
			{
				code: 'subscription-success-not-recorded',
				noticeId: notice.id,
				subscriptionId: device.id,
			},
		]);
	});

	test('is swallowed without a hook, and a throwing hook changes nothing', async () => {
		for (const options of [
			{},
			{
				notifyOptions: {
					onWarning: () => {
						throw new Error('hook');
					},
				},
			},
		]) {
			const h = makeNotify(options);
			await h.notify.subscribePush(ADA, subscriptionJson(1));
			failing(h);
			const report = await h.notify.deliver({
				noticeId: (await noticeOf(h, 'comment')).id,
			});
			expect(report.push).toEqual([{ status: 'sent' }]);
		}
	});
});
