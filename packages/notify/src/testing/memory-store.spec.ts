import { describeNoticeStore } from './conformance';
import { createMemoryStore } from './memory-store';

describeNoticeStore('in memory', createMemoryStore);
