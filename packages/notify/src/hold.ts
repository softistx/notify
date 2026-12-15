import type { NoticeTypeDefinition } from './catalogue';
import { quietEnd } from './quiet-hours';
import type { PushHold, StoredPreferences } from './types';

/** When and why a push waits; `null` when it goes out at once. */
export interface HoldPlan {
	readonly hold: PushHold;
	/** Epoch milliseconds. */
	readonly notBefore: number;
}

/**
 * Decides whether a push is held. The push is due when the type's grouping
 * window closes (at once without one). Due inside the recipient's quiet hours,
 * it waits for them to end and joins every other push held for that reason;
 * otherwise a grouping window holds it until the window closes.
 */
export function planHold(options: {
	now: Date;
	stored: StoredPreferences | null;
	definition: NoticeTypeDefinition;
}): HoldPlan | null {
	const { now, stored, definition } = options;
	const window = definition.push?.groupWithinMs;
	const due = new Date(now.getTime() + (window ?? 0));
	const quiet = stored?.quietHours;
	if (quiet && !definition.push?.ignoreQuietHours) {
		const end = quietEnd(due, quiet);
		if (end !== null) return { hold: 'quiet', notBefore: end };
	}
	if (window !== undefined) return { hold: 'group', notBefore: due.getTime() };
	return null;
}
