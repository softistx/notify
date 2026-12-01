import { beforeEach, describe } from 'bun:test';
import type { NoticeStore } from '../../ports';
import { describeFailure } from './failure';
import { describeNoticeListing } from './notices';
import { describePreferences } from './preferences';
import { describeIssuers, describeNoticeState } from './state';
import { describeSubscriptions } from './subscriptions';

export interface NoticeStoreSuiteOptions {
	/**
	 * Makes the store fail from now on (close its connection, point it at a
	 * dead server). The suite then checks every call rejects with
	 * `StoreFailure`. Leave it out when the adapter cannot be broken.
	 */
	readonly breakStore?: (store: NoticeStore) => void | Promise<void>;
}

/**
 * The contract every `NoticeStore` keeps. Call it from a spec file with a
 * factory that returns a clean store each time (an adapter clears its
 * collections or opens a fresh partition).
 */
export function describeNoticeStore(
	name: string,
	makeStore: () => NoticeStore | Promise<NoticeStore>,
	options: NoticeStoreSuiteOptions = {},
): void {
	describe(`NoticeStore: ${name}`, () => {
		let store: NoticeStore;
		beforeEach(async () => {
			store = await makeStore();
		});
		const get = () => store;
		describeNoticeListing(get);
		describeNoticeState(get);
		describePreferences(get);
		describeSubscriptions(get);
		describeIssuers(get);
		if (options.breakStore) describeFailure(get, options.breakStore);
	});
}
