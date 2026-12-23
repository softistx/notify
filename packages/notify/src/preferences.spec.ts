import { describe, expect, test } from 'bun:test';
import { defineNotices } from './catalogue';
import { NotifyError } from './errors';
import { ADA, BOB, makeNotify } from './notify.fixtures';

describe('preferences', () => {
	test('defaults: in-app and push on, mail off, previews off', async () => {
		const { notify } = makeNotify();
		const view = await notify.preferences.get(ADA);
		expect(view.value['comment']).toEqual({
			inApp: true,
			push: true,
			mail: false,
		});
		expect(view.showPreviews).toBe(false);
	});

	test('the catalogue default shows until the user chooses', async () => {
		const { notify } = makeNotify({
			notifyOptions: {
				catalogue: defineNotices({
					showPreviews: true,
					types: { comment: {} },
				}),
			},
		});
		await notify.preferences.update(ADA, {
			value: { comment: { mail: true } },
		});
		expect((await notify.preferences.get(ADA)).showPreviews).toBe(true);
		await notify.preferences.update(ADA, { showPreviews: false });
		expect((await notify.preferences.get(ADA)).showPreviews).toBe(false);
	});

	test('a type default replaces the built-in one', async () => {
		const { notify } = makeNotify();
		expect((await notify.preferences.get(ADA)).value['invoice']?.mail).toBe(
			true,
		);
	});

	test('a locked channel is always on', async () => {
		const { notify } = makeNotify();
		expect((await notify.preferences.get(ADA)).value['security']).toEqual({
			inApp: true,
			push: true,
			mail: true,
		});
	});

	test('a write to a locked channel is refused and stores nothing', async () => {
		const { notify, store } = makeNotify();
		const error = await notify.preferences
			.update(ADA, { value: { security: { push: false, mail: false } } })
			.catch((e: unknown) => e);
		expect(error).toBeInstanceOf(NotifyError);
		expect((error as NotifyError).code).toBe('channel-locked');
		expect(await store.getPreferences(ADA)).toBeNull();
	});

	test('an update is per recipient and null returns to the default', async () => {
		const { notify } = makeNotify();
		await notify.preferences.update(ADA, {
			value: { comment: { mail: true, push: false } },
			showPreviews: true,
		});
		const ada = await notify.preferences.get(ADA);
		expect(ada.value['comment']).toEqual({
			inApp: true,
			push: false,
			mail: true,
		});
		expect(ada.showPreviews).toBe(true);
		expect((await notify.preferences.get(BOB)).value['comment']?.mail).toBe(
			false,
		);
		const back = await notify.preferences.update(ADA, {
			value: { comment: { mail: null } },
		});
		expect(back.value['comment']?.mail).toBe(false);
	});

	test('unknown types and channels are refused', async () => {
		const { notify } = makeNotify();
		const type = await notify.preferences
			.update(ADA, { value: { nope: { push: true } } })
			.catch((e: unknown) => e);
		expect((type as NotifyError).code).toBe('unknown-type');
		const channel = await notify.preferences
			.update(ADA, { value: { comment: { sms: true } as never } })
			.catch((e: unknown) => e);
		expect((channel as NotifyError).code).toBe('unknown-channel');
	});
});

describe('preferences: push', () => {
	test('reports whether push is available, with its key', async () => {
		const on = await makeNotify({
			push: { keys: { publicKey: 'pk', kid: 'k1' } },
		}).notify.preferences.get(ADA);
		expect(on.push).toEqual({ available: true, publicKey: 'pk', kid: 'k1' });
		const off = await makeNotify({ push: false }).notify.preferences.get(ADA);
		expect(off.push).toEqual({
			available: false,
			publicKey: null,
			kid: null,
		});
	});
});
