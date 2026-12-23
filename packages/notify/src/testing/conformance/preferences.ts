import { describe, expect, test } from 'bun:test';
import { ADA, at, BOB, type Suite } from './fixtures';

export const describePreferences: Suite = (get) => {
	describe('preferences', () => {
		test('none stored is null', async () => {
			expect(await get().getPreferences(ADA)).toBeNull();
		});

		test('stores overrides, replaces one and clears it with null', async () => {
			const store = get();
			await store.setOverrides(ADA, [
				{ type: 'comment', channel: 'mail', value: true },
				{ type: 'comment', channel: 'push', value: false },
			]);
			expect((await store.getPreferences(ADA))?.overrides).toEqual({
				comment: { mail: true, push: false },
			});
			await store.setOverrides(ADA, [
				{ type: 'comment', channel: 'mail', value: false },
				{ type: 'comment', channel: 'push', value: null },
			]);
			expect((await store.getPreferences(ADA))?.overrides).toEqual({
				comment: { mail: false },
			});
			expect(await store.getPreferences(BOB)).toBeNull();
		});

		test('previews are not chosen until set, whatever else is stored', async () => {
			const store = get();
			await store.setOverrides(ADA, [
				{ type: 'comment', channel: 'mail', value: true },
			]);
			expect((await store.getPreferences(ADA))?.showPreviews).toBeNull();
			await store.setShowPreviews(ADA, true);
			expect((await store.getPreferences(ADA))?.showPreviews).toBe(true);
			await store.setShowPreviews(ADA, false);
			expect((await store.getPreferences(ADA))?.showPreviews).toBe(false);
		});

		test('seenUpTo only moves forward', async () => {
			const store = get();
			await store.advanceSeenUpTo(ADA, at(10));
			await store.advanceSeenUpTo(ADA, at(5));
			expect((await store.getPreferences(ADA))?.seenUpTo).toEqual(at(10));
			await store.advanceSeenUpTo(ADA, at(20));
			expect((await store.getPreferences(ADA))?.seenUpTo).toEqual(at(20));
		});

		test('only seenUpTo set: no overrides, previews not chosen', async () => {
			await get().advanceSeenUpTo(ADA, at(10));
			expect(await get().getPreferences(ADA)).toEqual({
				overrides: {},
				showPreviews: null,
				seenUpTo: at(10),
			});
		});

		test('quiet hours are stored, read back and cleared', async () => {
			const store = get();
			const quiet = { start: '22:00', end: '07:00', timeZone: 'UTC' };
			expect((await store.getPreferences(ADA))?.quietHours ?? null).toBeNull();
			await store.setQuietHours(ADA, quiet);
			expect((await store.getPreferences(ADA))?.quietHours).toEqual(quiet);
			expect((await store.getPreferences(BOB))?.quietHours ?? null).toBeNull();
			await store.setShowPreviews(ADA, true);
			expect((await store.getPreferences(ADA))?.quietHours).toEqual(quiet);
			await store.setQuietHours(ADA, null);
			expect((await store.getPreferences(ADA))?.quietHours ?? null).toBeNull();
		});

		test('a mail digest is stored, read back and cleared', async () => {
			const store = get();
			const digest = { hour: '08:30', timeZone: 'America/Toronto' };
			expect((await store.getPreferences(ADA))?.mailDigest ?? null).toBeNull();
			await store.setMailDigest(ADA, digest);
			expect((await store.getPreferences(ADA))?.mailDigest).toEqual(digest);
			expect((await store.getPreferences(BOB))?.mailDigest ?? null).toBeNull();
			await store.setShowPreviews(ADA, true);
			await store.setQuietHours(ADA, null);
			expect((await store.getPreferences(ADA))?.mailDigest).toEqual(digest);
			await store.setMailDigest(ADA, null);
			expect((await store.getPreferences(ADA))?.mailDigest ?? null).toBeNull();
		});

		test('only previews set: no overrides, nothing seen', async () => {
			await get().setShowPreviews(ADA, true);
			expect(await get().getPreferences(ADA)).toEqual({
				overrides: {},
				showPreviews: true,
				seenUpTo: null,
			});
		});
	});
};
