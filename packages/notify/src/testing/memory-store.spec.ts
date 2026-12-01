import { StoreFailure } from '../errors';
import type { NoticeStore } from '../ports';
import { describeNoticeStore } from './conformance';
import { createMemoryStore } from './memory-store';

describeNoticeStore('in memory', createMemoryStore, {
	// A memory store cannot lose a connection; this stands in for one.
	breakStore: (store) => {
		for (const key of Object.keys(store) as (keyof NoticeStore)[]) {
			(store as unknown as Record<string, unknown>)[key] = async () => {
				throw new StoreFailure('down');
			};
		}
	},
});
