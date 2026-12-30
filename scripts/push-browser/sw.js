// The service worker of `bun run push:browser`: shows the notification the
// browser requires, then reports the text it decrypted to the local server.
self.addEventListener('install', () => self.skipWaiting());

self.addEventListener('push', (event) => {
	const text = event.data ? event.data.text() : '';
	event.waitUntil(
		Promise.all([
			self.registration.showNotification('push round trip', { body: text }),
			fetch('/received', { method: 'POST', body: text }),
		]),
	);
});
