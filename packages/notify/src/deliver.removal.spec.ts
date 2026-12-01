import { describe, expect, test } from 'bun:test';
import type { NotifyWarning } from './deliver';
import { ADA, makeNotify, subscriptionJson } from './notify.fixtures';
import type { PushOutcome } from './ports';

async function deliverWith(
	outcome: PushOutcome,
	expirationTime: number | null = null,
) {
	const warnings: NotifyWarning[] = [];
	const h = makeNotify({
		push: { outcome: () => outcome },
		notifyOptions: { onWarning: (w) => warnings.push(w) },
	});
	await h.notify.subscribePush(ADA, {
		...subscriptionJson(1),
		expirationTime,
	});
	const notice = await h.notify.notify(ADA, { type: 'comment' });
	const report = await h.notify.deliver({ noticeId: notice?.id ?? '' });
	return { h, report, warnings };
}

describe('deliver: subscriptions the sender cannot reach', () => {
	for (const reason of ['unknown-key', 'invalid-subscription']) {
		test(`a refused ${reason} deletes the subscription and warns`, async () => {
			const { h, report, warnings } = await deliverWith({
				kind: 'refused',
				reason,
			});
			expect(report.push).toEqual([{ status: 'refused', reason }]);
			expect(await h.store.listSubscriptions(ADA)).toEqual([]);
			expect(warnings).toMatchObject([
				{ code: 'subscription-removed', reason },
			]);
		});
	}

	test('another refusal (a 403) keeps the subscription and warns', async () => {
		const { h, report, warnings } = await deliverWith({
			kind: 'refused',
			reason: 'rejected',
		});
		expect(report.push).toEqual([{ status: 'refused', reason: 'rejected' }]);
		expect((await h.store.listSubscriptions(ADA)).length).toBe(1);
		expect(warnings).toMatchObject([
			{ code: 'push-refused', reason: 'rejected' },
		]);
	});

	test('an expired subscription is deleted, not pushed to', async () => {
		const { h, report, warnings } = await deliverWith(
			{ kind: 'sent' },
			Date.UTC(2020, 0, 1),
		);
		expect(report.push).toEqual([{ status: 'gone' }]);
		expect(h.push?.sent).toEqual([]);
		expect(await h.store.listSubscriptions(ADA)).toEqual([]);
		expect(warnings).toMatchObject([
			{ code: 'subscription-removed', reason: 'expired' },
		]);
	});

	test('a subscription that expires later is pushed to', async () => {
		const { report } = await deliverWith(
			{ kind: 'sent' },
			Date.UTC(2040, 0, 1),
		);
		expect(report.push).toEqual([{ status: 'sent' }]);
	});

	test('a hook that throws does not fail the delivery', async () => {
		const h = makeNotify({
			push: { outcome: () => ({ kind: 'refused', reason: 'unknown-key' }) },
			notifyOptions: {
				onWarning: () => {
					throw new Error('hook');
				},
			},
		});
		await h.notify.subscribePush(ADA, subscriptionJson(1));
		const notice = await h.notify.notify(ADA, { type: 'comment' });
		const report = await h.notify.deliver({ noticeId: notice?.id ?? '' });
		expect(report.push[0]?.status).toBe('refused');
	});
});
