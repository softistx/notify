import type { ChannelId } from './types';
import { CHANNEL_IDS } from './types';

export interface NoticeTypeDefinition {
	/** A sensitive type never shows its content on a locked screen, in push or in mail. */
	readonly sensitive?: boolean;
	/** Channels that are always on for this type; the user cannot turn them off. */
	readonly locked?: readonly ChannelId[];
	/** Per-channel defaults that replace the built-in ones. */
	readonly defaults?: Partial<Record<ChannelId, boolean>>;
}

export interface Catalogue<T extends string = string> {
	readonly types: Readonly<Record<T, NoticeTypeDefinition>>;
}

/** The built-in defaults: in-app and push on, mail off. */
export const BUILT_IN_DEFAULTS: Readonly<Record<ChannelId, boolean>> = {
	inApp: true,
	push: true,
	mail: false,
};

/** Declares the notice types an app sends. Keeps the ids as literal types. */
export function defineNotices<const T extends string>(definition: {
	types: Record<T, NoticeTypeDefinition>;
}): Catalogue<T> {
	for (const [id, type] of Object.entries<NoticeTypeDefinition>(
		definition.types,
	)) {
		for (const channel of type.locked ?? []) {
			if (!CHANNEL_IDS.includes(channel)) {
				throw new TypeError(
					`Notice type "${id}" locks unknown channel "${channel}"`,
				);
			}
		}
	}
	return { types: definition.types };
}
