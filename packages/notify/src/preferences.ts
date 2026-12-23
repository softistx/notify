import { BUILT_IN_DEFAULTS, type Catalogue } from './catalogue';
import { askGate, type NotifyWarning } from './deliver/context';
import { parseMailDigest } from './digest-time';
import { NotifyError } from './errors';
import type {
	AllowChannel,
	GatedChannel,
	NoticeStore,
	PushOptions,
} from './ports';
import { showPreviewsOf } from './preview';
import { pushInfo } from './push-state';
import { parseQuietHours } from './quiet-hours';
import {
	CHANNEL_IDS,
	type ChannelId,
	type MailDigest,
	type QuietHours,
	type Recipient,
	type StoredPreferences,
} from './types';

export type PreferenceValue<T extends string = string> = Record<
	T,
	Record<ChannelId, boolean>
>;

/** Who switched a channel off: the app's gate, in practice the organisation. */
export type DisabledBy = 'organisation';

export interface PreferencesView<T extends string = string> {
	/** The effective choice for every type and channel: a locked channel is `true`. */
	readonly value: PreferenceValue<T>;
	readonly showPreviews: boolean;
	/**
	 * The channels the app's gate (`allowChannel`) switches off, per type:
	 * only gated entries are present, `{}` without a gate. The user's own
	 * choice stays in `value` (and in the store), so a UI can grey the control
	 * and the choice applies again when the gate lets the channel through.
	 */
	readonly disabledBy: Partial<
		Record<T, Partial<Record<GatedChannel, DisabledBy>>>
	>;
	/** The window in which pushes are held; `null` when the user has none. */
	readonly quietHours: QuietHours | null;
	/** The daily mail digest; `null` when mail goes out at once. */
	readonly mailDigest: MailDigest | null;
	readonly push: {
		readonly available: boolean;
		readonly publicKey: string | null;
		readonly kid: string | null;
	};
}

export interface PreferencesUpdate<T extends string = string> {
	/** `null` removes the user's choice, back to the default. */
	readonly value?: Readonly<
		Partial<Record<T, Readonly<Partial<Record<ChannelId, boolean | null>>>>>
	>;
	readonly showPreviews?: boolean;
	/** Sets the window in which pushes are held; `null` removes it. Left out: unchanged. */
	readonly quietHours?: QuietHours | null;
	/** Sets the daily mail digest; `null` sends mail at once again. Left out: unchanged. */
	readonly mailDigest?: MailDigest | null;
}

/** Whether a channel is on for a type: locked, else the user's choice, else the default. */
export function isChannelOn(
	catalogue: Catalogue,
	stored: StoredPreferences | null,
	type: string,
	channel: ChannelId,
): boolean {
	const definition = catalogue.types[type];
	if (!definition)
		throw new NotifyError('unknown-type', `Unknown type "${type}"`);
	if (definition.locked?.includes(channel)) return true;
	return (
		stored?.overrides[type]?.[channel] ??
		definition.defaults?.[channel] ??
		BUILT_IN_DEFAULTS[channel]
	);
}

interface OverrideChange {
	type: string;
	channel: ChannelId;
	value: boolean | null;
}

/** The overrides an update asks for, refused whole when a type, channel or lock is wrong. */
function planChanges(
	catalogue: Catalogue,
	change: PreferencesUpdate,
): OverrideChange[] {
	const changes: OverrideChange[] = [];
	for (const [type, channels] of Object.entries(change.value ?? {})) {
		const definition = catalogue.types[type];
		if (!definition)
			throw new NotifyError('unknown-type', `Unknown type "${type}"`);
		if (channels === undefined) continue;
		if (channels === null || typeof channels !== 'object') {
			throw new NotifyError(
				'invalid-argument',
				`The choices of type "${type}" must be an object of channels`,
			);
		}
		for (const [channel, value] of Object.entries(channels)) {
			if (!CHANNEL_IDS.includes(channel as ChannelId)) {
				throw new NotifyError(
					'unknown-channel',
					`Unknown channel "${channel}"`,
				);
			}
			if (value === undefined) continue;
			if (definition.locked?.includes(channel as ChannelId)) {
				throw new NotifyError(
					'channel-locked',
					`Channel "${channel}" is locked for type "${type}"`,
				);
			}
			changes.push({ type, channel: channel as ChannelId, value });
		}
	}
	return changes;
}

export function createPreferences(options: {
	catalogue: Catalogue;
	store: NoticeStore;
	push: PushOptions | undefined;
	allowChannel?: AllowChannel | undefined;
	onWarning?: ((warning: NotifyWarning) => void) | undefined;
}) {
	const { catalogue, store, push, allowChannel, onWarning } = options;
	async function get(recipient: Recipient): Promise<PreferencesView> {
		const stored = await store.getPreferences(recipient);
		const { available, publicKey, kid } = pushInfo(push);
		const value: PreferenceValue = {};
		for (const type of Object.keys(catalogue.types)) {
			value[type] = {
				inApp: isChannelOn(catalogue, stored, type, 'inApp'),
				push: isChannelOn(catalogue, stored, type, 'push'),
				mail: isChannelOn(catalogue, stored, type, 'mail'),
			};
		}
		const disabledBy: Record<
			string,
			Partial<Record<GatedChannel, DisabledBy>>
		> = {};
		if (allowChannel) {
			const asks = Object.keys(catalogue.types).flatMap((type) =>
				(['push', 'mail'] as const).map(async (channel) => {
					const allowed = await askGate(allowChannel, onWarning, {
						recipient,
						type,
						channel,
						notice: null,
					});
					if (allowed) return;
					const entry = disabledBy[type] ?? {};
					entry[channel] = 'organisation';
					disabledBy[type] = entry;
				}),
			);
			await Promise.all(asks);
		}
		return {
			value,
			disabledBy,
			showPreviews: showPreviewsOf(catalogue, stored),
			quietHours: stored?.quietHours ?? null,
			mailDigest: stored?.mailDigest ?? null,
			push: { available, publicKey, kid },
		};
	}

	async function update(
		recipient: Recipient,
		change: PreferencesUpdate,
	): Promise<PreferencesView> {
		const changes = planChanges(catalogue, change);
		const quietHours =
			change.quietHours === undefined || change.quietHours === null
				? change.quietHours
				: parseQuietHours(change.quietHours);
		const mailDigest =
			change.mailDigest === undefined || change.mailDigest === null
				? change.mailDigest
				: parseMailDigest(change.mailDigest);
		if (changes.length > 0) await store.setOverrides(recipient, changes);
		if (change.showPreviews !== undefined) {
			await store.setShowPreviews(recipient, change.showPreviews);
		}
		if (quietHours !== undefined) {
			await store.setQuietHours(recipient, quietHours);
		}
		if (mailDigest !== undefined) {
			await store.setMailDigest(recipient, mailDigest);
		}
		return get(recipient);
	}

	return { get, update };
}

export type Preferences = ReturnType<typeof createPreferences>;
