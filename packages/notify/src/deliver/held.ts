import type { Notice } from '../types';
import type { DeliveryContext } from './context';

/**
 * The held pushes the notice leads: claims every unread, unclaimed notice held
 * for the same reason (the same type for a grouping window, every type for
 * quiet hours) and lists what the notice's push carries, oldest first. Claiming
 * is atomic in the store, so a notice is carried by one push; a retry of the
 * same lead finds its claim again and returns the same notices.
 */
export async function claimHeld(
	context: DeliveryContext,
	lead: Notice,
): Promise<readonly Notice[]> {
	const { store } = context;
	if (!lead.pushHold) return [];
	const recipient = { iss: lead.iss, sub: lead.sub };
	await store.claimHeldPush(recipient, {
		hold: lead.pushHold,
		...(lead.pushHold === 'group' && { type: lead.type }),
		leadId: lead.id,
	});
	return store.listPushedWith(recipient, lead.id);
}
