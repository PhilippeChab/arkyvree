/** Whom an invite suggests to its sender: the people they know, each by name and address. */

import { db } from "@/server/database/index.ts";
import { Users } from "@/server/repositories/index.ts";
import type { Session } from "@/shared/relations.ts";

/** The record an invite is to (`Users.findKnownTo`'s `excluding`): whom it needn't suggest, being in it already. */
type InviteeRecord = NonNullable<Parameters<typeof Users.findKnownTo>[1]["excluding"]>;

/** How many people an invite's field suggests at once: the closest by name, a search narrowing them. */
const SUGGESTED_INVITEES = 8;

/**
 * The people an invite of the session's suggests (`Users.findKnownTo`): those it shares a live campaign, ruleset or
 * character with, but those in the record it's to already (`excluding`), those whose username or address holds
 * `search`.
 */
export async function findInviteeSuggestions(session: Session, search?: string, excluding?: InviteeRecord) {
  return await Users.findKnownTo(db, { excluding, limit: SUGGESTED_INVITEES, search, userId: session.userId });
}
