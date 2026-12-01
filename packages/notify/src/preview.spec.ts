import { describe, expect, test } from 'bun:test';
import {
	encodePayload,
	isAppPath,
	MAX_PAYLOAD_BYTES,
	showsPreview,
	tagOf,
	topicOf,
} from './preview';

const bytes = (text: string) => new TextEncoder().encode(text).length;

describe('preview rule', () => {
	test('full content only when allowed and not sensitive', () => {
		expect(showsPreview({ showPreviews: true, sensitive: false })).toBe(true);
		expect(showsPreview({ showPreviews: false, sensitive: false })).toBe(false);
		expect(showsPreview({ showPreviews: true, sensitive: true })).toBe(false);
	});
});

describe('tag and topic', () => {
	const notice = { id: 'n1', type: 'comment', ref: 'doc-9' };

	test('the tag is type:ref, or type:id with no ref', () => {
		expect(tagOf(notice)).toBe('comment:doc-9');
		expect(tagOf({ ...notice, ref: null })).toBe('comment:n1');
	});

	test('the topic is 32 base64url characters, stable per tag', async () => {
		const topic = await topicOf(notice);
		expect(topic).toMatch(/^[A-Za-z0-9_-]{32}$/);
		expect(await topicOf({ ...notice, id: 'other' })).toBe(topic);
		expect(await topicOf({ ...notice, ref: 'doc-10' })).not.toBe(topic);
	});
});

describe('app path', () => {
	test('accepts a same-origin path only', () => {
		expect(isAppPath('/inbox?x=1')).toBe(true);
		for (const url of [
			'//evil.example',
			'https://evil.example',
			'inbox',
			'/\\evil',
			'/\t/evil.com/x',
			'/\n/evil.com',
			'/a b',
			'/\u00a0x',
			'',
		]) {
			expect(isAppPath(url)).toBe(false);
		}
	});
});

describe('encodePayload', () => {
	const base = { title: 'Hello', url: '/n/1', tag: 'comment:1' };

	test('a small payload is encoded as is', () => {
		const json = encodePayload({ ...base, body: 'Hi' });
		expect(JSON.parse(json ?? '')).toEqual({ ...base, body: 'Hi' });
	});

	test('a long body is cut at a code point within the limit', () => {
		const body = '😀é'.repeat(3000);
		const json = encodePayload({ ...base, body });
		expect(json).not.toBeNull();
		expect(bytes(json ?? '')).toBeLessThanOrEqual(MAX_PAYLOAD_BYTES);
		const cut = JSON.parse(json ?? '').body as string;
		expect(cut.endsWith('…')).toBe(true);
		expect(cut).not.toContain('�');
		expect(Array.from(cut.slice(0, -1)).every((c) => '😀é'.includes(c))).toBe(
			true,
		);
	});

	test('a payload too large without its body is refused', () => {
		expect(
			encodePayload({ ...base, title: 'x'.repeat(MAX_PAYLOAD_BYTES) }),
		).toBeNull();
	});
});
