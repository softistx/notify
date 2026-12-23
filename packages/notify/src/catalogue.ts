import type { ChannelId } from './types';
import { CHANNEL_IDS } from './types';

export interface NoticeTypeDefinition {
	/** A sensitive type never shows its content on a locked screen, in push or in mail. */
	readonly sensitive?: boolean;
	/** Channels that are always on for this type; the user cannot turn them off. */
	readonly locked?: readonly ChannelId[];
	/** Per-channel defaults that replace the built-in ones. */
	readonly defaults?: Partial<Record<ChannelId, boolean>>;
	/** How this type's pushes are held; in-app and mail are never held. */
	readonly push?: PushHoldOptions;
	/** How this type's mail is delivered; absent, at once (or in the recipient's daily digest). */
	readonly mail?: MailOptions;
}

export interface MailOptions {
	/** The type is mailed at once, never held for the recipient's daily digest. */
	readonly immediate?: boolean;
	/**
	 * Holds this type's mail for this many milliseconds. The first held notice
	 * opens one window per recipient, shared by every type that has one, and
	 * what is still unread when it closes goes out in one mail. At most 24 hours;
	 * not with `immediate`. A recipient's daily digest takes its place.
	 */
	readonly groupWithinMs?: number;
}

export interface PushHoldOptions {
	/**
	 * Notices of this type to one recipient that arrive within this many
	 * milliseconds of the first become one grouped push. At most 24 hours.
	 */
	readonly groupWithinMs?: number;
	/** The type is pushed at once even inside the recipient's quiet hours. */
	readonly ignoreQuietHours?: boolean;
}

/** The longest grouping window: 24 hours. */
export const MAX_GROUP_WINDOW_MS = 86_400_000;

export interface Catalogue<T extends string = string> {
	/** Whether content shows for a recipient who never chose; `false` when absent. A `sensitive` type stays generic. */
	readonly showPreviews?: boolean;
	readonly types: Readonly<Record<T, NoticeTypeDefinition>>;
}

/** The built-in defaults: in-app and push on, mail off. */
export const BUILT_IN_DEFAULTS: Readonly<Record<ChannelId, boolean>> = {
	inApp: true,
	push: true,
	mail: false,
};

function checkWindow(
	id: string,
	channel: 'push' | 'mail',
	window: number | undefined,
): void {
	if (
		window !== undefined &&
		(!Number.isInteger(window) || window < 1 || window > MAX_GROUP_WINDOW_MS)
	) {
		throw new TypeError(
			`Notice type "${id}" needs ${channel}.groupWithinMs to be a whole number of milliseconds from 1 to ${MAX_GROUP_WINDOW_MS}`,
		);
	}
}

/** Declares the notice types an app sends. Keeps the ids as literal types. */
export function defineNotices<const T extends string>(definition: {
	/** The default of the recipients' `showPreviews` preference; `false` when absent. */
	showPreviews?: boolean;
	types: Record<T, NoticeTypeDefinition>;
}): Catalogue<T> {
	for (const [id, type] of Object.entries<NoticeTypeDefinition>(
		definition.types,
	)) {
		checkWindow(id, 'push', type.push?.groupWithinMs);
		checkWindow(id, 'mail', type.mail?.groupWithinMs);
		if (type.mail?.immediate && type.mail.groupWithinMs !== undefined) {
			throw new TypeError(
				`Notice type "${id}" cannot have both mail.immediate and mail.groupWithinMs`,
			);
		}
		for (const channel of type.locked ?? []) {
			if (!CHANNEL_IDS.includes(channel)) {
				throw new TypeError(
					`Notice type "${id}" locks unknown channel "${channel}"`,
				);
			}
		}
	}
	return {
		types: definition.types,
		...(definition.showPreviews === undefined
			? {}
			: { showPreviews: definition.showPreviews }),
	};
}
