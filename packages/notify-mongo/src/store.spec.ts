import { afterAll, beforeAll } from 'bun:test';
import { describeNoticeStore } from '@softistx/notify/testing';
import { startMongo, type TestServer } from '../test/server';
import { createNoticeStore, syncNoticeStore } from './store';

let server: TestServer;
const db = () => server.client.db('notifyConformance');

beforeAll(async () => {
	server = await startMongo();
	await syncNoticeStore(db());
}, 120_000);

afterAll(async () => {
	await server.stop();
}, 120_000);

const COMMANDS = [
	'find',
	'insert',
	'update',
	'findAndModify',
	'delete',
	'aggregate',
	'count',
];

describeNoticeStore(
	'MongoDB',
	async () => {
		await server.clearFailures();
		await Promise.all(
			['notifyNotices', 'notifyPreferences', 'notifyPushSubscriptions'].map(
				(name) => db().collection(name).deleteMany({}),
			),
		);
		return createNoticeStore(db());
	},
	{
		// Code 91, ShutdownInProgress: a network-class error the driver retries
		// once and then surfaces, which is what a primary going away looks like.
		breakStore: () => server.failAlways(COMMANDS, 91),
	},
);

describeNoticeStore(
	'MongoDB, partitioned',
	async () => {
		await server.clearFailures();
		await syncNoticeStore(db(), { partition: 'a' });
		await Promise.all(
			[
				'partitionedNotifyNotices',
				'partitionedNotifyPreferences',
				'partitionedNotifyPushSubscriptions',
			].map((name) => db().collection(name).deleteMany({})),
		);
		return createNoticeStore(db(), { partition: 'a' });
	},
	{ breakStore: () => server.failAlways(COMMANDS, 91) },
);
