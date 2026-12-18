import { keepPreviousData, queryOptions } from "@tanstack/react-query";
import { parseResponse } from "hono/client";

import { QUERY_KEYS } from "@/client/src/lib/queryKeys.ts";
import { rpc } from "@/client/src/services/rpc.ts";

/** The record an invite is to, its kind's key alone: whom its field needn't suggest, being in it already. */
export type InvitedRecord = { campaignId: string } | { characterId: string } | { rulesetId: string };

/**
 * The people an invite to a record suggests to the user, those whose username or address holds `search`: by name and
 * address, those in the record already left out. A new search keeps the last one's while it loads.
 */
export function inviteeSuggestionsQuery(record: InvitedRecord, search: string) {
  return queryOptions({
    queryKey: QUERY_KEYS.invites.invitees(record, search),
    queryFn: () => parseResponse(rpc.api.invitees.$get({ query: { ...record, search: search || undefined } })),
    placeholderData: keepPreviousData,
  });
}
