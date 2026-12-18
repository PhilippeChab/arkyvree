/** A campaign's player slots as everyone in it reads them: an archived account's named by nothing it held. */

import type { Players } from "@/server/repositories/index.ts";

/** A player slot as its campaign's list reads it. */
type PlayerRow = Awaited<ReturnType<typeof Players.findPage>>["items"][number];

/**
 * A player slot archived with its user's account, as everyone reads it: no name or address of that account, its
 * invites' addresses left out.
 */
export function redactArchivedPlayer<P extends PlayerRow>(player: P) {
  return {
    ...player,
    invitesInCampaigns: player.invitesInCampaigns.map((invite) => ({
      ...invite,
      email: null,
      usersInAccount: invite.usersInAccount && { ...invite.usersInAccount, emailAddress: null },
    })),
    usersInAccount: null,
  };
}
