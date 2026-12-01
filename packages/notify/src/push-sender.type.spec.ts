import { describe, expect, test } from 'bun:test';
import {
	checkEndpoint,
	createWebPushSender,
	generateVapidKeys,
} from '@softistx/push';
import type { EndpointCheck, PushOptions } from './ports';

describe('@softistx/push', () => {
	test("its sender is assignable to the port's sender, as is", async () => {
		const keys = await generateVapidKeys();
		const real = await createWebPushSender({
			vapid: { ...keys, subject: 'mailto:ops@app.example' },
		});
		// Type-level: this line is the check; `bun check` fails if the shapes drift.
		const push: PushOptions = {
			sender: real,
			keys: { current: { kid: 'k1', publicKey: keys.publicKey } },
		};
		expect(push.sender).toBe(real);
	});

	test('its checkEndpoint fits the subscribe hook, as is', () => {
		const hook: (endpoint: string) => EndpointCheck = (endpoint) =>
			checkEndpoint(endpoint, { allowedHosts: ['fcm.googleapis.com'] });
		expect(hook('https://fcm.googleapis.com/fcm/send/x').ok).toBe(true);
		expect(hook('https://evil.example/x').ok).toBe(false);
	});
});
