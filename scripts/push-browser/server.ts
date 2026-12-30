/** A page and its service worker on localhost, which a browser trusts as secure. */

export interface PageServer {
	readonly origin: string;
	/** The first text the service worker posts back. */
	readonly received: Promise<string>;
	stop(): Promise<void>;
}

const PAGE = '<!doctype html><title>push round trip</title>';

export function servePage(): PageServer {
	const { promise, resolve } = Promise.withResolvers<string>();
	const worker = Bun.file(new URL('sw.js', import.meta.url));
	const server = Bun.serve({
		hostname: '127.0.0.1',
		port: 0,
		routes: {
			'/': () =>
				new Response(PAGE, { headers: { 'content-type': 'text/html' } }),
			'/sw.js': async () =>
				new Response(await worker.text(), {
					headers: { 'content-type': 'text/javascript' },
				}),
			'/received': async (request) => {
				resolve(await request.text());
				return new Response(null, { status: 204 });
			},
		},
		fetch: () => new Response(null, { status: 404 }),
	});
	return {
		origin: `http://localhost:${server.port}`,
		received: promise,
		stop: () => server.stop(true),
	};
}
