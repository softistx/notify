import { describe, expect, test } from 'bun:test';
import type { NotifyError } from './errors';
import { ADA, makeNotify } from './notify.fixtures';

const codeOf = async (run: () => Promise<unknown>) =>
	((await run().catch((e: unknown) => e)) as NotifyError).code;

describe('markSeen', () => {
	test('refuses an invalid date', async () => {
		const { notify } = makeNotify();
		expect(await codeOf(() => notify.markSeen(ADA, new Date('nope')))).toBe(
			'invalid-argument',
		);
	});

	test('clamps a future date to now', async () => {
		const { notify, store } = makeNotify();
		await notify.markSeen(ADA, new Date(Date.UTC(2999, 0, 1)));
		const seen = (await store.getPreferences(ADA))?.seenUpTo;
		expect(seen).toBeInstanceOf(Date);
		expect(seen?.getUTCFullYear()).toBe(2030);
	});
});

describe('markRead', () => {
	test('takes at most 100 ids', async () => {
		const { notify } = makeNotify();
		const ids = Array.from({ length: 101 }, (_, i) => `n${i}`);
		expect(await codeOf(() => notify.markRead(ADA, ids))).toBe(
			'invalid-argument',
		);
		expect(await notify.markRead(ADA, ids.slice(0, 100))).toBe(0);
	});
});

describe('preferences.update', () => {
	test('a null channel map is a NotifyError, not a TypeError', async () => {
		const { notify } = makeNotify();
		const value = { comment: null } as unknown as {
			comment: { push: boolean };
		};
		expect(await codeOf(() => notify.preferences.update(ADA, { value }))).toBe(
			'invalid-argument',
		);
	});
});
