import type { PushOptions } from './ports';

export interface PushInfo {
	readonly available: boolean;
	readonly publicKey: string | null;
	readonly kid: string | null;
}

/** What the push keys say now. Read on every call: a rotated key is seen at once. */
export function pushInfo(push: PushOptions | undefined): PushInfo {
	const current = push?.keys?.current;
	return {
		available: current !== undefined,
		publicKey: current?.publicKey ?? null,
		kid: current?.kid ?? null,
	};
}
