import { describe, expect, test } from 'bun:test';
import { makeFile } from './keyfile.fixtures';
import { WebPushConfigError } from './keys';
import { parseVapidKeyRing } from './ring';

describe('parseVapidKeyRing', () => {
	test('accepts an object or its text', async () => {
		const file = await makeFile('a');
		const fromObject = await parseVapidKeyRing(file);
		const fromText = await parseVapidKeyRing(JSON.stringify(file));
		expect(fromObject.current.kid).toBe('a');
		expect(fromText.current.publicKey).toBe(fromObject.current.publicKey);
		expect(fromText.subject).toBe(file.subject);
	});

	test('rejects text that is not JSON and non-objects', async () => {
		await expect(parseVapidKeyRing('{')).rejects.toBeInstanceOf(
			WebPushConfigError,
		);
		await expect(parseVapidKeyRing(42)).rejects.toBeInstanceOf(
			WebPushConfigError,
		);
		await expect(parseVapidKeyRing(null)).rejects.toBeInstanceOf(
			WebPushConfigError,
		);
	});

	test('normalises padded keys', async () => {
		const file = await makeFile('a');
		const key = file.keys[0] as { publicKey: string };
		const unpadded = key.publicKey;
		key.publicKey = `${unpadded}=`;
		const ring = await parseVapidKeyRing(file);
		expect(ring.current.publicKey).toBe(unpadded);
	});

	test('lists every problem and exposes the ring shape', async () => {
		const file = await makeFile('a', 'a');
		await expect(parseVapidKeyRing(file)).rejects.toMatchObject({
			problems: ['keys[1].kid "a" is a duplicate'],
		});
		const ring = await parseVapidKeyRing(await makeFile('x', 'y'));
		expect(ring.kids).toEqual(['x', 'y']);
		expect(ring.get('y')?.subject).toBe(ring.subject);
		expect(ring.get('nope')).toBeNull();
		expect(Object.keys(ring.current).sort()).toEqual(['kid', 'publicKey']);
	});
});
