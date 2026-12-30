#!/usr/bin/env bun
/**
 * A real round trip, run by hand: Chromium subscribes to its push service
 * with a VAPID pair made for the run, `@softistx/push` sends to it, and the
 * service worker receives the decrypted payload. Needs the network. Never in
 * CI, and not part of `test`.
 */

import {
	createWebPushSender,
	generateVapidKeys,
} from '../../packages/push/src/index';
import { subscribe } from './browser';
import { servePage } from './server';
import { within } from './within';

// Playwright's Chromium, or the installed Google Chrome with `--channel=chrome`.
const channel = process.argv.includes('--channel=chrome')
	? 'chrome'
	: 'chromium';

async function roundTrip(): Promise<string> {
	const keys = await generateVapidKeys();
	const sender = await createWebPushSender({
		vapid: { ...keys, subject: 'mailto:push-test@example.com' },
	});
	const payload = `push round trip ${crypto.randomUUID()}`;
	const server = servePage();
	try {
		const browser = await subscribe(channel, server.origin, keys.publicKey);
		try {
			const host = new URL(browser.subscription.endpoint).host;
			const outcome = await sender.send(browser.subscription, payload, {
				ttl: 60,
				urgency: 'high',
			});
			if (outcome.kind !== 'sent') {
				throw new Error(`${host} answered ${JSON.stringify(outcome)}`);
			}
			const text = await within(60_000, 'the push', server.received);
			if (text !== payload) {
				throw new Error('the service worker read another payload');
			}
			return `${channel} ${browser.version}, ${host}, HTTP ${outcome.status}`;
		} finally {
			await browser.close();
		}
	} finally {
		await server.stop();
	}
}

try {
	console.log(`push:browser ok: ${await roundTrip()}`);
} catch (error) {
	console.error(
		`push:browser failed (${channel}): ${error instanceof Error ? error.message : error}`,
	);
	process.exit(1);
}
