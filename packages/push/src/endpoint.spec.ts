import { describe, expect, test } from 'bun:test';
import { checkEndpoint, isSafeEndpoint } from './endpoint';
import { generateVapidKeys } from './keys';
import { createWebPushSender } from './send';
import { createTestSubscription } from './testing';

const subject = 'mailto:ops@example.com';

describe('checkEndpoint', () => {
	test.each([
		'https://fcm.googleapis.com/fcm/send/abc',
		'https://updates.push.services.mozilla.com/wpush/v2/xyz',
		'https://web.push.apple.com/QGx',
		'https://push.example.co.uk./send/1',
	])('accepts %s', (endpoint) => {
		expect(isSafeEndpoint(endpoint)).toBe(true);
	});

	test.each([
		['http://push.example.com/x', 'https'],
		['https://127.0.0.1/x', 'IP'],
		['https://10.0.0.5/x', 'IP'],
		['https://169.254.169.254/latest/meta-data', 'IP'],
		['https://2130706433/x', 'IP'],
		['https://0x7f.0.0.1/x', 'IP'],
		['https://[::1]/x', 'IP'],
		['https://[fd00::1]/x', 'IP'],
		['https://localhost/x', 'fully qualified'],
		['https://app.localhost/x', 'local'],
		['https://db.internal/x', 'local'],
		['https://printer.local/x', 'local'],
		['https://intranet/x', 'fully qualified'],
		['https://user:pw@push.example.com/x', 'credentials'],
		['https://push.example.com:8443/x', 'port'],
		['ftp://push.example.com/x', 'https'],
		['https://localhost./x', 'fully qualified'],
		['https://LOCALHOST/x', 'fully qualified'],
		['https://box.localdomain/x', 'local'],
		['https://a.test/x', 'local'],
		['not a url', 'URL'],
		['', 'empty'],
	])('refuses %s', (endpoint, reason) => {
		const result = checkEndpoint(endpoint);
		expect(result.ok).toBe(false);
		if (!result.ok) expect(result.reason).toContain(reason);
	});
});

describe('endpoint hardening', () => {
	test.each([
		'https://push..example.com/x',
		'https://localhost../x',
		'https://.push.example.com/x',
	])('refuses empty host labels: %s', (endpoint) => {
		const result = checkEndpoint(endpoint);
		expect(result.ok).toBe(false);
	});

	const allowedHosts = [
		'fcm.googleapis.com',
		'*.push.services.mozilla.com',
		'web.push.apple.com',
		'*.notify.windows.com',
	];

	test.each([
		'https://fcm.googleapis.com/fcm/send/a',
		'https://updates.push.services.mozilla.com/wpush/v2/x',
		'https://web.push.apple.com/Q',
		'https://par02.notify.windows.com/?token=t',
	])('allowedHosts accepts %s', (endpoint) => {
		expect(checkEndpoint(endpoint, { allowedHosts }).ok).toBe(true);
	});

	test.each([
		'https://push.example.com/x',
		'https://push.services.mozilla.com/x',
		'https://evil-fcm.googleapis.com.example.net/x',
		'https://xfcm.googleapis.com/x',
	])('allowedHosts refuses %s', (endpoint) => {
		const result = checkEndpoint(endpoint, { allowedHosts });
		expect(result.ok).toBe(false);
		if (!result.ok) expect(result.reason).toContain('not allowed');
	});

	test('the sender refuses a host outside allowedHosts before any request', async () => {
		const keys = await generateVapidKeys();
		const sub = await createTestSubscription('https://push.example.com/send/1');
		let called = false;
		const sender = await createWebPushSender({
			vapid: { ...keys, subject },
			allowedHosts,
			fetch: (async () => {
				called = true;
				return new Response(null, { status: 201 });
			}) as unknown as typeof fetch,
		});
		expect(await sender.send(sub.subscription, 'x')).toMatchObject({
			kind: 'refused',
			reason: 'invalid-endpoint',
			detail: 'endpoint host is not allowed',
		});
		expect(called).toBe(false);
	});
});
