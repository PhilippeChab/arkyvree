import { describe, expect, test } from "bun:test";

import { db } from "@/server/database/index.ts";
import { ConflictError, ForbiddenError, NotFoundError } from "@/server/errors/index.ts";
import { Activities, Campaigns, Invites, Players, Users } from "@/server/repositories/index.ts";
import { AccountService } from "@/server/services/authentication/account/index.ts";
import { CampaignInvitesService } from "@/server/services/campaigns/invites/index.ts";
import { CampaignPlayersService } from "@/server/services/campaigns/players/index.ts";
import type { Session } from "@/shared/relations.ts";
import { expectRefusedWith } from "@/tests/support/api.ts";
import { createTestCampaign, inviteToSlot } from "@/tests/support/campaigns.ts";
import { NIL_UUID, uniqueId } from "@/tests/support/seed.ts";
import { createTestUser } from "@/tests/support/users.ts";

const firstPage = { limit: 10, page: 1 };

/** A new user's campaign, of which they're the only Game Master. */
async function setup() {
  const { user, session } = await createTestUser("gm");
  const { campaign, player: gmPlayer } = await createTestCampaign(user.id);
  return { user, session, campaign, gmPlayer };
}

describe("CampaignPlayersService", () => {
  describe("getPlayers", () => {
    test("lists and pages a campaign's players", async () => {
      const { user, session, campaign } = await setup();
      expect((await CampaignPlayersService.getPlayers(session, campaign.id, {}, firstPage)).items).toMatchObject([
        { userId: user.id, role: "Game Master" },
      ]);

      await CampaignPlayersService.addPlayer(session, campaign.id, "Player Character");
      await CampaignPlayersService.addPlayer(session, campaign.id, "Player Character");
      const page1 = await CampaignPlayersService.getPlayers(session, campaign.id, {}, { limit: 2, page: 1 });
      expect([page1.items.length, page1.nextPage]).toEqual([2, 2]);
      const page2 = await CampaignPlayersService.getPlayers(session, campaign.id, {}, { limit: 2, page: 2 });
      expect([page2.items.length, page2.nextPage]).toEqual([1, undefined]);
    });

    test("shows a player every member's address, and finds a member by it", async () => {
      const { user, session, campaign, gmPlayer } = await setup();
      const seat = async (prefix: string) => {
        const { player: slot } = await CampaignPlayersService.addPlayer(session, campaign.id, "Player Character");
        const { user: invitee, session: inviteeSession } = await createTestUser(prefix);
        await CampaignInvitesService.acceptInvite(
          inviteeSession,
          (await inviteToSlot(session, slot, invitee.emailAddress)).id,
        );
        return { invitee, inviteeSession, slot };
      };
      const { invitee: reader, inviteeSession: readerSession } = await seat("reader");
      const { invitee: other, slot: otherSlot } = await seat("other");

      const addresses = new Map(
        (await CampaignPlayersService.getPlayers(readerSession, campaign.id, {}, firstPage)).items.map((player) => [
          player.userId,
          player.usersInAccount?.emailAddress,
        ]),
      );
      expect(addresses).toEqual(
        new Map([
          [user.id, user.emailAddress],
          [reader.id, reader.emailAddress],
          [other.id, other.emailAddress],
        ]),
      );
      const found = async (search: string) =>
        (await CampaignPlayersService.getPlayers(readerSession, campaign.id, { search }, firstPage)).items.map(
          (player) => player.id,
        );
      expect(await found(other.emailAddress)).toEqual([otherSlot.id]);
      expect(await found(user.emailAddress)).toEqual([gmPlayer.id]);
    });

    test("says when each player joined: its invite's acceptance, the first Game Master's slot's creation", async () => {
      const { session, campaign, gmPlayer } = await setup();
      const { player: slot } = await CampaignPlayersService.addPlayer(session, campaign.id, "Player Character");
      const { user: invitee, session: inviteeSession } = await createTestUser("invitee");
      const invite = await inviteToSlot(session, slot, invitee.emailAddress);
      const joinedAt = async () =>
        new Map(
          (await CampaignPlayersService.getPlayers(session, campaign.id, {}, firstPage)).items.map((p) => [
            p.id,
            p.joinedAt,
          ]),
        );
      expect((await joinedAt()).get(slot.id)).toBeNull();

      await CampaignInvitesService.acceptInvite(inviteeSession, invite.id);
      const joined = await joinedAt();
      expect(joined.get(slot.id)).toBe((await Invites.findOne(db, { id: invite.id }))?.updatedAt);
      expect(joined.get(gmPlayer.id)).toBe(gmPlayer.createdAt);
    });

    test("says which slot is its campaign's last Game Master, whom the server neither removes nor demotes", async () => {
      const { session, campaign, gmPlayer } = await setup();
      const lastGameMasters = async () =>
        (await CampaignPlayersService.getPlayers(session, campaign.id, {}, firstPage)).items
          .filter((player) => player.isLastGameMaster)
          .map((player) => player.id);
      const { player: slot } = await CampaignPlayersService.addPlayer(session, campaign.id, "Player Character");
      expect(await lastGameMasters()).toEqual([gmPlayer.id]);

      // An empty Game Master's slot runs nothing: the seated one is still the last, and the slot can go
      await CampaignPlayersService.updatePlayer(session, campaign.id, slot.id, "Game Master");
      expect(await lastGameMasters()).toEqual([gmPlayer.id]);
      await expect(CampaignPlayersService.removePlayer(session, campaign.id, gmPlayer.id)).rejects.toThrow(
        "Cannot remove the last Game Master",
      );
      expect((await CampaignPlayersService.removePlayer(session, campaign.id, slot.id)).id).toBe(slot.id);
    });

    test("answers, for each row, what the reader may do to it, as the policy decides", async () => {
      const { session, campaign, gmPlayer } = await setup();
      const { player: slot } = await CampaignPlayersService.addPlayer(session, campaign.id, "Player Character");
      const { player: invited } = await CampaignPlayersService.addPlayer(session, campaign.id, "Player Character");
      const { player: empty } = await CampaignPlayersService.addPlayer(session, campaign.id, "Player Character");
      const { user: invitee } = await createTestUser("invitee");
      await inviteToSlot(session, invited, invitee.emailAddress);
      const { user: member, session: memberSession } = await createTestUser("member");
      await CampaignInvitesService.acceptInvite(
        memberSession,
        (await inviteToSlot(session, slot, member.emailAddress)).id,
      );
      const rowsOf = async (reader: Session) =>
        new Map(
          (await CampaignPlayersService.getPlayers(reader, campaign.id, {}, firstPage)).items.map((player) => [
            player.id,
            {
              canEdit: player.canEdit,
              canInvite: player.canInvite,
              canRemove: player.canRemove,
              canRevokeInvite: player.canRevokeInvite,
            },
          ]),
        );

      // The Game Master changes and removes every seat but its own as the last one, invites to a seat no one holds nor
      // is invited to, and revokes a pending invite
      const none = { canEdit: false, canInvite: false, canRemove: false, canRevokeInvite: false };
      const asGameMaster = await rowsOf(session);
      expect(asGameMaster.get(gmPlayer.id)).toEqual(none);
      expect(asGameMaster.get(slot.id)).toEqual({ ...none, canEdit: true, canRemove: true });
      expect(asGameMaster.get(invited.id)).toEqual({ ...none, canEdit: true, canRemove: true, canRevokeInvite: true });
      expect(asGameMaster.get(empty.id)).toEqual({ ...none, canEdit: true, canInvite: true, canRemove: true });
      // A player leaves their own seat, and does nothing to another's
      const asPlayer = await rowsOf(memberSession);
      expect(asPlayer.get(slot.id)).toEqual({ ...none, canRemove: true });
      expect(asPlayer.get(invited.id)).toEqual(none);
      expect(asPlayer.get(empty.id)).toEqual(none);
      // Archived, the campaign's seats are changed, invited to and left no more; its invites are still revoked
      await Campaigns.archive(db, { id: campaign.id });
      expect((await rowsOf(session)).get(invited.id)).toEqual({ ...none, canRevokeInvite: true });
      expect((await rowsOf(session)).get(empty.id)).toEqual(none);
      expect((await rowsOf(memberSession)).get(slot.id)).toEqual(none);
    });

    test("a slot whose user deleted their account names no one, and isn't the last Game Master", async () => {
      const { session, campaign, gmPlayer } = await setup();
      const { player: slot } = await CampaignPlayersService.addPlayer(session, campaign.id, "Game Master");
      const { user: invitee, session: inviteeSession } = await createTestUser("invitee");
      await Users.update(db, { username: `invitee-${uniqueId()}` }, { id: invitee.id });
      const invite = await inviteToSlot(session, slot, invitee.emailAddress);
      await CampaignInvitesService.acceptInvite(inviteeSession, invite.id);
      await AccountService.deleteAccount(inviteeSession, "password1234");

      const players = (await CampaignPlayersService.getPlayers(session, campaign.id, {}, firstPage)).items;
      expect(players.find((player) => player.id === slot.id)).toMatchObject({
        canInvite: false,
        deletedAt: expect.any(String),
        invitesInCampaigns: [],
        isLastGameMaster: false,
        joinedAt: expect.any(String),
        userId: invitee.id,
        usersInAccount: null,
      });
      expect(players.filter((player) => player.isLastGameMaster).map((player) => player.id)).toEqual([gmPlayer.id]);
    });

    test("a search doesn't find a slot whose user deleted their account, by what took its address or its old one", async () => {
      const { session, campaign, gmPlayer } = await setup();
      const { player: slot } = await CampaignPlayersService.addPlayer(session, campaign.id, "Player Character");
      const { user: invitee, session: inviteeSession } = await createTestUser("invitee");
      const invite = await inviteToSlot(session, slot, invitee.emailAddress);
      await CampaignInvitesService.acceptInvite(inviteeSession, invite.id);
      const found = async (search: string) =>
        (await CampaignPlayersService.getPlayers(session, campaign.id, { search }, firstPage)).items.map(
          (player) => player.id,
        );
      expect(await found(invitee.emailAddress)).toEqual([slot.id]);
      await AccountService.deleteAccount(inviteeSession, "password1234");

      expect(await found(invitee.emailAddress)).toEqual([]);
      expect(await found("deleted")).toEqual([]);
      expect(await found(invitee.id)).toEqual([]);
      expect(await found((await Users.findOne(db, { id: gmPlayer.userId! }))!.emailAddress)).toEqual([gmPlayer.id]);
    });

    test("answers a non-member as it answers a missing campaign", async () => {
      const { campaign } = await setup();
      const { session: stranger } = await createTestUser();
      await expect(CampaignPlayersService.getPlayers(stranger, campaign.id, {}, firstPage)).rejects.toThrow(
        "Campaign not found",
      );
      await expect(CampaignPlayersService.getPlayers(stranger, NIL_UUID, {}, firstPage)).rejects.toThrow(
        "Campaign not found",
      );
    });
  });

  describe("addPlayer", () => {
    test.each(["Game Master", "Player Character"] as const)("adds an empty %s slot", async (role) => {
      const { session, campaign } = await setup();
      const result = await CampaignPlayersService.addPlayer(session, campaign.id, role);
      expect(result).toMatchObject({ player: { campaignId: campaign.id, role, userId: null }, invite: null });
    });

    test("invites the owner of the email into the new slot", async () => {
      const { session, campaign } = await setup();
      const { user: invitee } = await createTestUser();
      const result = await CampaignPlayersService.addPlayer(
        session,
        campaign.id,
        "Player Character",
        invitee.emailAddress,
      );
      // The slot stays empty until the invite is accepted.
      expect(result.player.userId).toBeNull();
      expect(result.invite).toMatchObject({ userId: invitee.id, playerId: result.player.id, status: "Pending" });
    });

    test("is for the Game Master of a live campaign", async () => {
      const { session, campaign } = await setup();
      const { session: stranger } = await createTestUser();
      const { user: member, session: memberSession } = await createTestUser();
      await Players.create(db, { campaignId: campaign.id, userId: member.id, role: "Player Character" });
      await expect(CampaignPlayersService.addPlayer(memberSession, campaign.id, "Player Character")).rejects.toThrow(
        ForbiddenError,
      );
      await expect(CampaignPlayersService.addPlayer(stranger, campaign.id, "Player Character")).rejects.toThrow(
        "Campaign not found",
      );
      await expect(CampaignPlayersService.addPlayer(session, NIL_UUID, "Player Character")).rejects.toThrow(
        NotFoundError,
      );
      await Campaigns.archive(db, { id: campaign.id });
      await expect(CampaignPlayersService.addPlayer(session, campaign.id, "Player Character")).rejects.toThrow(
        "This campaign is archived",
      );
    });
  });

  describe("updatePlayer", () => {
    test("changes a slot's role either way", async () => {
      const { session, campaign } = await setup();
      const { player } = await CampaignPlayersService.addPlayer(session, campaign.id, "Game Master");
      expect(
        (await CampaignPlayersService.updatePlayer(session, campaign.id, player.id, "Player Character")).player,
      ).toMatchObject({ id: player.id, role: "Player Character" });
      expect(
        (await CampaignPlayersService.updatePlayer(session, campaign.id, player.id, "Game Master")).player.role,
      ).toBe("Game Master");
    });

    test("demotes a Game Master while another is left, never the last", async () => {
      const { session, campaign, gmPlayer } = await setup();
      const { user } = await createTestUser();
      const [player] = await Players.create(db, { campaignId: campaign.id, role: "Game Master", userId: user.id });
      expect(
        (await CampaignPlayersService.updatePlayer(session, campaign.id, player.id, "Player Character")).player.role,
      ).toBe("Player Character");
      await expect(
        CampaignPlayersService.updatePlayer(session, campaign.id, gmPlayer.id, "Player Character"),
      ).rejects.toThrow("Cannot demote the last Game Master");
    });

    test("invites someone into an empty slot, but not into a taken or already invited one", async () => {
      const { session, campaign } = await setup();
      const { user: invitee } = await createTestUser();
      const { user: late } = await createTestUser();
      const { player } = await CampaignPlayersService.addPlayer(session, campaign.id, "Player Character");

      const { invite } = await CampaignPlayersService.updatePlayer(
        session,
        campaign.id,
        player.id,
        "Player Character",
        invitee.emailAddress,
      );
      expect(invite).toMatchObject({ userId: invitee.id, playerId: player.id, status: "Pending" });
      // A slot with a pending invite takes no other, as its policy decides (`canInviteToSeat`)
      const second = CampaignPlayersService.updatePlayer(
        session,
        campaign.id,
        player.id,
        "Player Character",
        late.emailAddress,
      );
      await expectRefusedWith(second, 409);
      await expect(
        CampaignPlayersService.updatePlayer(session, campaign.id, player.id, "Player Character", late.emailAddress),
      ).rejects.toThrow("This player slot already has a pending invite");

      const [taken] = await Players.create(db, {
        campaignId: campaign.id,
        userId: invitee.id,
        role: "Player Character",
      });
      await expect(
        CampaignPlayersService.updatePlayer(session, campaign.id, taken.id, "Player Character", late.emailAddress),
      ).rejects.toThrow("Player already has a user assigned");
    });

    test("is for the Game Master, on a slot of that live campaign", async () => {
      const { session, campaign } = await setup();
      const { campaign: other } = await createTestCampaign(session.userId);
      const { player } = await CampaignPlayersService.addPlayer(session, campaign.id, "Player Character");
      const { session: stranger } = await createTestUser();

      await expect(
        CampaignPlayersService.updatePlayer(stranger, campaign.id, player.id, "Game Master"),
      ).rejects.toThrow("Campaign not found");
      await expect(CampaignPlayersService.updatePlayer(session, NIL_UUID, player.id, "Game Master")).rejects.toThrow(
        NotFoundError,
      );
      await expect(CampaignPlayersService.updatePlayer(session, campaign.id, NIL_UUID, "Game Master")).rejects.toThrow(
        NotFoundError,
      );
      await expect(CampaignPlayersService.updatePlayer(session, other.id, player.id, "Game Master")).rejects.toThrow(
        NotFoundError,
      );
      await Campaigns.archive(db, { id: campaign.id });
      await expect(CampaignPlayersService.updatePlayer(session, campaign.id, player.id, "Game Master")).rejects.toThrow(
        ConflictError,
      );
    });
  });

  describe("removePlayer", () => {
    test("deletes the slot and its invite, keeping their activities and logging the removal", async () => {
      const { session, campaign } = await setup();
      const { user: invitee } = await createTestUser();
      const { player } = await CampaignPlayersService.addPlayer(
        session,
        campaign.id,
        "Player Character",
        invitee.emailAddress,
      );

      expect((await CampaignPlayersService.removePlayer(session, campaign.id, player.id)).id).toBe(player.id);
      expect(await Players.findOne(db, { id: player.id })).toBeUndefined();
      expect(await Invites.findMany(db, { playerId: player.id })).toEqual([]);
      const { items } = await Activities.findPage(db, { userId: session.userId }, { limit: 100, page: 1 });
      expect(items.map((a) => `${a.targetType} ${a.type}`).sort()).toEqual([
        "invites createCampaignInvite",
        "players addCampaignPlayer",
        "players removeCampaignPlayer",
      ]);
    });

    test("lets a player leave on their own, but never removes the last Game Master", async () => {
      const { session, campaign, gmPlayer } = await setup();
      const { user, session: playerSession } = await createTestUser();
      const [seat] = await Players.create(db, { campaignId: campaign.id, userId: user.id, role: "Player Character" });
      expect((await CampaignPlayersService.removePlayer(playerSession, campaign.id, seat.id)).id).toBe(seat.id);

      await expect(CampaignPlayersService.removePlayer(session, campaign.id, gmPlayer.id)).rejects.toThrow(
        "Cannot remove the last Game Master",
      );
    });

    test("is for the Game Master, on a slot of that live campaign", async () => {
      const { session, campaign } = await setup();
      const { campaign: other } = await createTestCampaign(session.userId);
      const { player } = await CampaignPlayersService.addPlayer(session, campaign.id, "Player Character");
      const { session: stranger } = await createTestUser();

      await expect(CampaignPlayersService.removePlayer(stranger, campaign.id, player.id)).rejects.toThrow(
        "Campaign not found",
      );
      await expect(CampaignPlayersService.removePlayer(stranger, campaign.id, NIL_UUID)).rejects.toThrow(
        "Campaign not found",
      );
      await expect(CampaignPlayersService.removePlayer(session, NIL_UUID, player.id)).rejects.toThrow(NotFoundError);
      await expect(CampaignPlayersService.removePlayer(session, campaign.id, NIL_UUID)).rejects.toThrow(NotFoundError);
      await expect(CampaignPlayersService.removePlayer(session, other.id, player.id)).rejects.toThrow(NotFoundError);
      await Campaigns.archive(db, { id: campaign.id });
      await expect(CampaignPlayersService.removePlayer(session, campaign.id, player.id)).rejects.toThrow(ConflictError);
    });
  });

  test("refuses a player another's seat on who's asking first, then an archived campaign's on its state", async () => {
    const { session, campaign, gmPlayer } = await setup();
    const { player: slot } = await CampaignPlayersService.addPlayer(session, campaign.id, "Player Character");
    const { user: member, session: memberSession } = await createTestUser("member");
    await CampaignInvitesService.acceptInvite(
      memberSession,
      (await inviteToSlot(session, slot, member.emailAddress)).id,
    );
    await Campaigns.archive(db, { id: campaign.id });

    // Not the Game Master: the 403, archived or not
    for (const act of [
      () => CampaignPlayersService.addPlayer(memberSession, campaign.id, "Player Character"),
      () => CampaignPlayersService.updatePlayer(memberSession, campaign.id, gmPlayer.id, "Player Character"),
      () => CampaignPlayersService.removePlayer(memberSession, campaign.id, gmPlayer.id),
    ])
      await expect(act()).rejects.toThrow(ForbiddenError);
    // Their own seat, and the Game Master's every act: the 409, on its state
    await expect(CampaignPlayersService.removePlayer(memberSession, campaign.id, slot.id)).rejects.toThrow(
      ConflictError,
    );
    await expect(CampaignPlayersService.addPlayer(session, campaign.id, "Player Character")).rejects.toThrow(
      ConflictError,
    );
  });
});
