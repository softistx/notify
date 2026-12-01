import { setDefaultTimeout } from 'bun:test';
import { MongoClient } from 'mongodb';
import { MongoMemoryReplSet } from 'mongodb-memory-server-core';

/** Pinned: the memory server's default moves between its minor releases. */
export const MONGOD_VERSION = '8.2.6';

export interface TestServer {
	readonly client: MongoClient;
	/** Makes every one of these commands fail, as the server would, until `clearFailures`. */
	failAlways(commands: readonly string[], errorCode: number): Promise<void>;
	clearFailures(): Promise<void>;
	stop(): Promise<void>;
}

/**
 * A real MongoDB, one per spec file: a single-node replica set started with
 * the test commands on, which `configureFailPoint` needs. Never on a real
 * deployment. The faults are the server's own, not a wrapper.
 */
export async function startMongo(): Promise<TestServer> {
	const replSet = await MongoMemoryReplSet.create({
		replSet: { count: 1, storageEngine: 'wiredTiger' },
		binary: { version: MONGOD_VERSION },
		instanceOpts: [
			{
				launchTimeout: 60_000,
				args: ['--setParameter', 'enableTestCommands=1'],
			},
		],
	});
	// Polling, so an outage case sees the primary come back at once.
	const client = await MongoClient.connect(replSet.getUri(), {
		serverMonitoringMode: 'poll',
	});
	const admin = client.db('admin');
	return {
		client,
		failAlways: async (commands, errorCode) => {
			await admin.command({
				configureFailPoint: 'failCommand',
				mode: 'alwaysOn',
				data: { failCommands: commands, errorCode },
			});
		},
		clearFailures: async () => {
			await admin.command({ configureFailPoint: 'failCommand', mode: 'off' });
		},
		stop: async () => {
			await client.close();
			await replSet.stop({ doCleanup: true });
		},
	};
}

/** A sync outlasts bun's 5 s default on a loaded machine. */
setDefaultTimeout(60_000);
