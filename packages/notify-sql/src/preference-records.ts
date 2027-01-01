import type {
	ChannelId,
	MailDigest,
	QuietHours,
	StoredPreferences,
} from '@softistx/notify';

export interface OverrideRow {
	readonly type: string;
	readonly channel: ChannelId;
	readonly value: boolean;
}

export interface PreferenceRow {
	readonly showPreviews: boolean | null;
	readonly seenUpTo: Date | null;
	readonly quietHours: QuietHours | null;
	readonly mailDigest: MailDigest | null;
	readonly overrides: readonly OverrideRow[] | null;
}

/**
 * A type's name as its column holds it: `text` cannot hold U+0000, so it is
 * written `%00`, and `%` itself `%25`.
 */
export function overrideKey(type: string): string {
	return type.replaceAll('%', '%25').replaceAll('\0', '%00');
}

function typeOf(key: string): string {
	return key.replaceAll('%00', '\0').replaceAll('%25', '%');
}

export function toPreferences(row: PreferenceRow): StoredPreferences {
	const overrides = new Map<string, Partial<Record<ChannelId, boolean>>>();
	for (const { type, channel, value } of row.overrides ?? []) {
		const name = typeOf(type);
		overrides.set(name, { ...overrides.get(name), [channel]: value });
	}
	return {
		overrides: Object.fromEntries(overrides),
		showPreviews: row.showPreviews,
		seenUpTo: row.seenUpTo,
		...(row.quietHours === null ? {} : { quietHours: row.quietHours }),
		...(row.mailDigest === null ? {} : { mailDigest: row.mailDigest }),
	};
}
