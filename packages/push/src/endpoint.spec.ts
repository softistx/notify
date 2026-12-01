import { describe, expect, test } from 'bun:test';
import { checkEndpoint, isSafeEndpoint } from './endpoint';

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
