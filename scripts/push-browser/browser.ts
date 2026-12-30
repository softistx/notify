/** A Chromium on a throwaway profile, subscribed to its real push service. */

import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import type { PushSubscriptionData } from '../../packages/push/src/index';
import { within } from './within';

export interface Subscriber {
	readonly version: string;
	readonly subscription: PushSubscriptionData;
	close(): Promise<void>;
}

export async function subscribe(
	channel: 'chromium' | 'chrome',
	origin: string,
	applicationServerKey: string,
): Promise<Subscriber> {
	// Push needs a real profile: an incognito context has no push service.
	const profile = await mkdtemp(join(tmpdir(), 'push-browser-'));
	let context: Awaited<
		ReturnType<typeof chromium.launchPersistentContext>
	> | null = null;
	const close = async () => {
		await context?.close();
		await rm(profile, { recursive: true, force: true });
	};
	try {
		// `channel: 'chromium'` is the full build in its headless mode: the
		// headless shell has no push service.
		context = await chromium.launchPersistentContext(profile, {
			channel,
			headless: true,
			timeout: 30_000,
			// Playwright passes it by default; push needs background networking.
			ignoreDefaultArgs: ['--disable-background-networking'],
		});
		await context.grantPermissions(['notifications'], { origin });
		const page = await context.newPage();
		await page.goto(origin, { timeout: 15_000 });
		const subscription = await within(
			45_000,
			'subscribing',
			page.evaluate(async (key) => {
				await navigator.serviceWorker.register('/sw.js');
				const registration = await navigator.serviceWorker.ready;
				const made = await registration.pushManager.subscribe({
					userVisibleOnly: true,
					applicationServerKey: key,
				});
				return made.toJSON();
			}, applicationServerKey),
		);
		const version = context.browser()?.version() ?? 'unknown';
		return {
			version,
			subscription: subscription as PushSubscriptionData,
			close,
		};
	} catch (error) {
		await close();
		throw error;
	}
}
