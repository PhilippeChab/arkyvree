import { describe, expect, test } from "bun:test";

import { and, eq } from "drizzle-orm";

import { playerCharactersInCampaign } from "@/drizzle/schema.ts";
import { db } from "@/server/database/index.ts";
import { ConflictError, ForbiddenError, NotFoundError, UnprocessableEntityError } from "@/server/errors/index.ts";
import { Campaigns, Characters, Players } from "@/server/repositories/index.ts";
import { AccountService } from "@/server/services/authentication/account/index.ts";
import { CampaignCharactersService } from "@/server/services/campaigns/characters/index.ts";
import { createAdvancement } from "@/server/services/characters/advancements/index.ts";
import { createTestCampaign } from "@/tests/support/campaigns.ts";
import { addCharacterContributor } from "@/tests/support/contributors.ts";
import { measure } from "@/tests/support/database.ts";
import { createTestCharacter } from "@/tests/support/dnd3.5/characters.ts";
import { findClassLevel } from "@/tests/support/dnd3.5/levels.ts";
import { createSeededTestRuleset } from "@/tests/support/rulesets.ts";
import { getSeedCtx, NIL_UUID } from "@/tests/support/seed.ts";
import { createTestUser, makeSession } from "@/tests/support/users.ts";
import { DND35_BASE_RULES } from "@/vocabulary/dnd3.5/baseRules.ts";

type Visibility = "Private" | "Public" | "Partial";

function link(userId: string, campaignId: string, characterId: string, visibility: Visibility = "Public") {
  return CampaignCharactersService.linkCharacter(makeSession(userId), campaignId, characterId, visibility);
}

function linkable(userId: string, campaignId: string, pagination = { limit: 10, page: 1 }) {
  return CampaignCharactersService.getLinkableCharacters(makeSession(userId), campaignId, {}, pagination);
}

function list(userId: string, campaignId: string, pagination = { limit: 10, page: 1 }) {
  return CampaignCharactersService.getCharacters(makeSession(userId), campaignId, {}, pagination);
}

/** Gives the character the seeded class levels, as `[class, level]` pairs. */
async function addLevels(characterId: string, levels: [string, number][]) {
  const ctx = await getSeedCtx();
  for (const [klass, level] of levels) {
    const classLevel = (await findClassLevel(ctx.classMap.pc[klass], level))!;
    await createAdvancement(db, DND35_BASE_RULES, characterId, {
      entryId: classLevel.id,
      picks: [{ step: "hp", amount: 8 }],
    });
  }
}

/** A new user playing in the campaign, with a character of theirs linked with `visibility`. */
async function joinWithCharacter(campaignId: string, visibility: Visibility) {
  const { user } = await createTestUser("player");
  await Players.create(db, { userId: user.id, campaignId, role: "Player Character" });
  const character = await createTestCharacter(user.id);
  await link(user.id, campaignId, character.id, visibility);
  return { user, character };
}

describe("CampaignCharactersService", () => {
  describe("linkCharacter", () => {
    test("refuses an unknown character, then the character's own refusal, before the campaign's state", async () => {
      const { user } = await createTestUser();
      const { user: other } = await createTestUser();
      const { campaign } = await createTestCampaign(user.id);
      const archived = await createTestCharacter(user.id);
      await Characters.archive(db, { id: archived.id });
      const othersArchived = await createTestCharacter(other.id);
      await Characters.archive(db, { id: othersArchived.id });
      await expect(link(user.id, campaign.id, NIL_UUID)).rejects.toMatchObject({
        code: 404,
        message: "Character not found",
      });
      // An archived one is its policy's to refuse: its owner's a character the campaign can't take, a 422, anyone
      // else's the 404 an unknown character gets
      await expect(link(user.id, campaign.id, archived.id)).rejects.toEqual(
        new UnprocessableEntityError("This character is archived"),
      );
      await expect(link(user.id, campaign.id, othersArchived.id)).rejects.toEqual(
        new NotFoundError("Character not found"),
      );

      // An archived campaign takes no link, a 409 on its state, asked after the character the link names: an unknown
      // one is still a 404, another user's its policy's 404, an archived one its 422, and a live one of the session's
      // the campaign's 409
      await Campaigns.archive(db, { id: campaign.id });
      const othersCharacter = await createTestCharacter(other.id);
      const live = await createTestCharacter(user.id);
      await expect(link(user.id, campaign.id, NIL_UUID)).rejects.toMatchObject({
        code: 404,
        message: "Character not found",
      });
      await expect(link(user.id, campaign.id, othersCharacter.id)).rejects.toEqual(
        new NotFoundError("Character not found"),
      );
      await expect(link(user.id, campaign.id, archived.id)).rejects.toEqual(
        new UnprocessableEntityError("This character is archived"),
      );
      await expect(link(user.id, campaign.id, live.id)).rejects.toMatchObject({
        code: 409,
        message: "This campaign is archived",
      });
    });

    test.each(["Public", "Private", "Partial"] as const)(
      "links the player's character with %s visibility",
      async (visibility) => {
        const { user } = await createTestUser();
        const { campaign, player } = await createTestCampaign(user.id);
        const character = await createTestCharacter(user.id);
        expect(await link(user.id, campaign.id, character.id, visibility)).toMatchObject({
          characterId: character.id,
          playerId: player.id,
          visibility,
        });
      },
    );

    test("refuses a non-member as it refuses an unknown campaign", async () => {
      const { user } = await createTestUser();
      const { campaign } = await createTestCampaign(user.id);
      const { user: other } = await createTestUser();
      const character = await createTestCharacter(other.id);

      const refusals = [];
      for (const campaignId of [campaign.id, NIL_UUID])
        refusals.push(await link(other.id, campaignId, character.id).catch((error: unknown) => error));
      expect(refusals[0]).toEqual(new NotFoundError("Campaign not found"));
      expect(refusals[0]).toEqual(refusals[1]);
    });

    test("links a character to one campaign, once", async () => {
      const { user } = await createTestUser();
      const { user: stranger } = await createTestUser();
      const { campaign } = await createTestCampaign(user.id);
      const { campaign: other } = await createTestCampaign(user.id);
      await Players.create(db, { userId: stranger.id, campaignId: other.id, role: "Player Character" });
      const character = await createTestCharacter(user.id);
      await link(user.id, campaign.id, character.id);

      // Linked here, the campaign's own link, a 409 on its state; linked to another campaign, a character this one
      // can't take, a 422; a member who doesn't own it, the 404 an unknown character gets
      await expect(link(user.id, campaign.id, character.id)).rejects.toEqual(
        new ConflictError("Character already linked to this campaign"),
      );
      await expect(link(user.id, other.id, character.id)).rejects.toEqual(
        new UnprocessableEntityError("Character is already linked to a campaign"),
      );
      await expect(link(stranger.id, other.id, character.id)).rejects.toEqual(new NotFoundError("Character not found"));
    });

    test("refuses a bonded character", async () => {
      const ctx = await getSeedCtx();
      const { user } = await createTestUser();
      const { campaign } = await createTestCampaign(user.id);
      const master = await createTestCharacter(user.id);
      const familiar = await createTestCharacter(user.id, {
        name: "Cat Familiar",
        links: { race: ctx.raceMap.familiar["Cat"] },
        kind: "familiar",
        parentCharacterId: master.id,
      });
      await expect(link(user.id, campaign.id, familiar.id)).rejects.toEqual(new NotFoundError("Character not found"));
    });
  });

  describe("updateCharacterVisibility", () => {
    test("is the link's owner's, while the campaign isn't archived, as linking is; a 404 to a non-member", async () => {
      const { user: gm } = await createTestUser();
      const { campaign } = await createTestCampaign(gm.id);
      const { user, character } = await joinWithCharacter(campaign.id, "Public");
      const update = (userId: string) =>
        CampaignCharactersService.updateCharacterVisibility(makeSession(userId), campaign.id, character.id, "Private");

      const { user: outsider } = await createTestUser();
      expect(await update(user.id)).toMatchObject({ characterId: character.id, visibility: "Private" });
      await expect(update(outsider.id)).rejects.toEqual(new NotFoundError("Campaign not found"));
      await expect(update(gm.id)).rejects.toEqual(new ForbiddenError("You do not own this character in this campaign"));
      await Campaigns.archive(db, { id: campaign.id });
      await expect(update(user.id)).rejects.toThrow("This campaign is archived");
    });
  });

  describe("getCharacters", () => {
    test("summarizes each character's classes at their highest level", async () => {
      const { user } = await createTestUser();
      const { campaign } = await createTestCampaign(user.id);
      expect((await list(user.id, campaign.id)).items).toEqual([]);

      const newcomer = await createTestCharacter(user.id);
      const fighter = await createTestCharacter(user.id);
      const multiclass = await createTestCharacter(user.id);
      await addLevels(fighter.id, [
        ["Fighter", 1],
        ["Fighter", 2],
        ["Fighter", 3],
      ]);
      await addLevels(multiclass.id, [
        ["Fighter", 1],
        ["Fighter", 2],
        ["Ranger", 1],
      ]);
      for (const { id } of [newcomer, fighter, multiclass]) await link(user.id, campaign.id, id);

      const byId = new Map((await list(user.id, campaign.id)).items.map((c) => [c.id, c]));
      const labels = (id: string) => byId.get(id)?.chips.map(({ label }) => label);
      expect(byId.get(newcomer.id)).toMatchObject({ name: newcomer.name, description: newcomer.description });
      expect(labels(newcomer.id)).toEqual(["Human"]);
      expect(labels(fighter.id)).toEqual(["Human", "Fighter 3"]);
      expect(labels(multiclass.id)?.slice(1).sort()).toEqual(["Fighter 2", "Ranger 1"]);
    });

    test("leaves out unlinked and archived characters", async () => {
      const { user } = await createTestUser();
      const { campaign, player } = await createTestCampaign(user.id);
      const [kept, unlinked, archived] = [
        await createTestCharacter(user.id),
        await createTestCharacter(user.id),
        await createTestCharacter(user.id),
      ];
      for (const { id } of [kept, unlinked, archived]) await link(user.id, campaign.id, id);
      await db
        .delete(playerCharactersInCampaign)
        .where(
          and(
            eq(playerCharactersInCampaign.playerId, player.id),
            eq(playerCharactersInCampaign.characterId, unlinked.id),
          ),
        );
      await Characters.archive(db, { id: archived.id });

      expect((await list(user.id, campaign.id)).items.map((c) => c.id)).toEqual([kept.id]);
    });

    test("keeps the characters of a player who deleted their account in its pages, on the Game Master's seat", async () => {
      const { user: gm } = await createTestUser("gm");
      const { campaign } = await createTestCampaign(gm.id);
      const kept: string[] = [];
      for (let index = 0; index < 3; index++) {
        const { id } = await createTestCharacter(gm.id);
        await link(gm.id, campaign.id, id);
        kept.push(id);
      }
      const { user: leaver, session } = await createTestUser("leaver");
      await Players.create(db, { userId: leaver.id, campaignId: campaign.id, role: "Player Character" });
      for (let index = 0; index < 2; index++) {
        const { id } = await createTestCharacter(leaver.id);
        await link(leaver.id, campaign.id, id);
        kept.push(id);
      }
      // Their seat archived, their characters and links handed to the Game Master
      await AccountService.deleteAccount(session, "password1234");

      const first = await list(gm.id, campaign.id, { limit: 3, page: 1 });
      const second = await list(gm.id, campaign.id, { limit: 3, page: 2 });
      expect([first.items.length, first.nextPage, second.items.length, second.nextPage]).toEqual([3, 2, 2, undefined]);
      expect([...first.items, ...second.items].map((c) => c.id).toSorted()).toEqual(kept.toSorted());
    });

    test("shows each player what the visibility allows, and the Game Master everything", async () => {
      const { user: gm } = await createTestUser("gm");
      const { campaign } = await createTestCampaign(gm.id);
      const viewer = await joinWithCharacter(campaign.id, "Private");
      const publicOne = await joinWithCharacter(campaign.id, "Public");
      const partialOne = await joinWithCharacter(campaign.id, "Partial");
      const privateOne = await joinWithCharacter(campaign.id, "Private");

      const seen = new Map((await list(viewer.user.id, campaign.id)).items.map((c) => [c.id, c]));
      expect([...seen.keys()].sort()).toEqual(
        [viewer.character.id, publicOne.character.id, partialOne.character.id].sort(),
      );
      // Their own Private character, and others' Public ones, in full.
      expect(seen.get(viewer.character.id)).toMatchObject({
        visibility: "Private",
        description: viewer.character.description,
      });
      expect(seen.get(publicOne.character.id)).toMatchObject({
        visibility: "Public",
        description: publicOne.character.description,
      });
      // Others' Partial ones: name and race only.
      expect(seen.get(partialOne.character.id)).toMatchObject({
        visibility: "Partial",
        name: partialOne.character.name,
        description: null,
        chips: [{ label: "Human", partial: true, tone: "secondary" }],
      });
      expect(seen.has(privateOne.character.id)).toBe(false);

      // Their own Partial character in full.
      expect(
        (await list(partialOne.user.id, campaign.id)).items.find((c) => c.id === partialOne.character.id),
      ).toMatchObject({ visibility: "Partial", description: partialOne.character.description });

      expect((await list(gm.id, campaign.id)).items).toHaveLength(4);
    });

    test("answers each row's visibility change as updateCharacterVisibility decides it: its own seat's, while the campaign isn't archived", async () => {
      const { user: gm } = await createTestUser("gm");
      const { campaign } = await createTestCampaign(gm.id);
      const mine = await joinWithCharacter(campaign.id, "Public");
      const theirs = await joinWithCharacter(campaign.id, "Public");
      const rows = async (userId: string) =>
        Object.fromEntries((await list(userId, campaign.id)).items.map((c) => [c.id, c.canSetVisibility]));

      expect(await rows(mine.user.id)).toEqual({ [mine.character.id]: true, [theirs.character.id]: false });
      // The Game Master sees every row, and changes none it didn't link
      expect(await rows(gm.id)).toEqual({ [mine.character.id]: false, [theirs.character.id]: false });
      await Campaigns.archive(db, { id: campaign.id });
      expect(await rows(mine.user.id)).toEqual({ [mine.character.id]: false, [theirs.character.id]: false });
    });

    test("shows a Partial character whole to its contributors, as its sheet does, in one query for the page", async () => {
      const { user: gm } = await createTestUser("gm");
      const { campaign } = await createTestCampaign(gm.id);
      const viewer = await joinWithCharacter(campaign.id, "Private");
      const edited = await joinWithCharacter(campaign.id, "Partial");
      const hidden = await joinWithCharacter(campaign.id, "Partial");
      await joinWithCharacter(campaign.id, "Partial");
      for (const { character } of [edited, hidden])
        await Characters.update(db, { description: "A scar runs down her left cheek" }, { id: character.id });
      await addCharacterContributor(edited.character.id, viewer.user, edited.user.id);

      const seen = new Map((await list(viewer.user.id, campaign.id)).items.map((c) => [c.id, c]));
      expect(seen.get(edited.character.id)).toMatchObject({
        description: "A scar runs down her left cheek",
        isPartial: false,
      });
      expect(seen.get(hidden.character.id)).toMatchObject({ description: null, isPartial: true });

      // The contributions are read once for the page, whatever its size.
      const { timing: two } = await measure(() => list(viewer.user.id, campaign.id, { limit: 2, page: 1 }));
      const { timing: four } = await measure(() => list(viewer.user.id, campaign.id, { limit: 10, page: 1 }));
      expect(two.queryCount).toBeGreaterThan(0);
      expect(four.queryCount).toBe(two.queryCount);
    });

    test("pages the characters", async () => {
      const { user } = await createTestUser();
      const { campaign } = await createTestCampaign(user.id);
      for (let i = 0; i < 5; i++) await link(user.id, campaign.id, (await createTestCharacter(user.id)).id);

      const pages = [];
      for (const page of [1, 2, 3]) pages.push(await list(user.id, campaign.id, { limit: 2, page }));
      expect(pages.map((p) => [p.items.length, p.nextPage])).toEqual([
        [2, 2],
        [2, 3],
        [1, undefined],
      ]);
    });

    test("answers a non-member as it answers an unknown campaign, a 404", async () => {
      const { rulesetId } = await getSeedCtx();
      const { user } = await createTestUser();
      const [campaign] = await Campaigns.create(db, { name: "Empty Campaign", rulesetId });
      await expect(list(user.id, campaign.id)).rejects.toThrow("Campaign not found");
      await expect(list(user.id, NIL_UUID)).rejects.toThrow("Campaign not found");
    });
  });

  describe("getCharacter", () => {
    test("gives the owner the full sheet whatever the visibility, and lets them edit", async () => {
      const { user } = await createTestUser();
      const { campaign } = await createTestCampaign(user.id);
      for (const visibility of ["Private", "Public", "Partial"] as const) {
        const character = await createTestCharacter(user.id);
        await link(user.id, campaign.id, character.id, visibility);
        const result = await CampaignCharactersService.getCharacter(makeSession(user.id), campaign.id, character.id);
        expect(result).toMatchObject({ visibility, isPartial: false, permissions: { canEdit: true } });
        // The full sheet: its build, not only who it is
        expect(result.blocks.map(({ key }) => key)).toContain("combat");
      }
    });

    test("gives other members the full sheet of a Public character, identity only for a Partial one, nothing for a Private one", async () => {
      const { user: gm } = await createTestUser("gm");
      const { campaign } = await createTestCampaign(gm.id);
      const viewer = await joinWithCharacter(campaign.id, "Private");
      const get = (characterId: string) =>
        CampaignCharactersService.getCharacter(makeSession(viewer.user.id), campaign.id, characterId);

      const publicOne = await joinWithCharacter(campaign.id, "Public");
      expect(await get(publicOne.character.id)).toMatchObject({
        visibility: "Public",
        permissions: { canEdit: false },
      });

      const { character } = await joinWithCharacter(campaign.id, "Partial");
      const partial = await get(character.id);
      expect(partial).toMatchObject({
        visibility: "Partial",
        isOwner: false,
        isPartial: true,
        permissions: { canEdit: false },
      });
      expect(partial).toMatchObject({ name: character.name, summary: { tracks: [] } });
      const identity = partial.blocks.find((block) => block.key === "identity");
      if (identity?.kind !== "fields") throw new Error("no identity block");
      expect(Object.fromEntries(identity.lines.flat().map((field) => [field.key, field.value]))).toMatchObject({
        CHARACTER_GENDER: character.fields.CHARACTER_GENDER,
        CHARACTER_HEIGHT: character.fields.CHARACTER_HEIGHT,
        CHARACTER_WEIGHT: character.fields.CHARACTER_WEIGHT,
      });
      expect(partial.blocks).toHaveLength(1);

      const privateOne = await joinWithCharacter(campaign.id, "Private");
      await expect(get(privateOne.character.id)).rejects.toEqual(
        new NotFoundError("Character not found in this campaign"),
      );
    });

    test("gives an active character contributor the full, editable sheet", async () => {
      const { user: gm } = await createTestUser("gm");
      const { campaign } = await createTestCampaign(gm.id);
      const { user: owner, character } = await joinWithCharacter(campaign.id, "Partial");
      const contributor = await joinWithCharacter(campaign.id, "Private");
      await addCharacterContributor(character.id, contributor.user, owner.id);

      const result = await CampaignCharactersService.getCharacter(
        makeSession(contributor.user.id),
        campaign.id,
        character.id,
      );
      expect(result).toMatchObject({ isOwner: false, isPartial: false, permissions: { canEdit: true } });
    });

    test("answers a non-member as an unknown campaign, and throws NotFoundError for a character outside it", async () => {
      const { user } = await createTestUser();
      const { campaign } = await createTestCampaign(user.id);
      const linked = await createTestCharacter(user.id);
      await link(user.id, campaign.id, linked.id);
      const { user: stranger } = await createTestUser();

      await expect(
        CampaignCharactersService.getCharacter(makeSession(stranger.id), campaign.id, linked.id),
      ).rejects.toThrow("Campaign not found");
      const unlinked = await createTestCharacter(user.id);
      await expect(
        CampaignCharactersService.getCharacter(makeSession(user.id), campaign.id, unlinked.id),
      ).rejects.toEqual(new NotFoundError("Character not found in this campaign"));
      await expect(CampaignCharactersService.getCharacter(makeSession(user.id), NIL_UUID, linked.id)).rejects.toThrow(
        "Campaign not found",
      );
    });
  });

  describe("getLinkableCharacters", () => {
    test("lists the Game Master's own characters on the campaign's ruleset in no campaign yet, a page at a time", async () => {
      const { user } = await createTestUser();
      const { campaign } = await createTestCampaign(user.id);
      const linked = await createTestCharacter(user.id);
      await link(user.id, campaign.id, linked.id);
      const fork = await createSeededTestRuleset(user.id);
      const elsewhere = await createTestCharacter(user.id, { rulesetId: fork.id });
      for (let i = 0; i < 15; i++) await createTestCharacter(user.id);

      const [first, second] = [
        await linkable(user.id, campaign.id),
        await linkable(user.id, campaign.id, { limit: 10, page: 2 }),
      ];
      expect(first).toMatchObject({ page: 1, nextPage: 2 });
      expect(first.items).toHaveLength(10);
      expect(second).toMatchObject({ page: 2, nextPage: undefined });
      expect(second.items).toHaveLength(5);
      const listed = [...first.items, ...second.items].map(({ id }) => id);
      expect(new Set(listed).size).toBe(15);
      expect(listed).not.toContain(linked.id);
      expect(listed).not.toContain(elsewhere.id);
    });

    test("lists what linking takes, and nothing linking refuses", async () => {
      const { user } = await createTestUser();
      const { user: other } = await createTestUser();
      const { campaign } = await createTestCampaign(user.id);
      const { campaign: elsewhere } = await createTestCampaign(user.id);
      const fork = await createSeededTestRuleset(user.id);
      const kept = await createTestCharacter(user.id);
      const [archived] = await Characters.archive(db, { id: (await createTestCharacter(user.id)).id });
      const linkedElsewhere = await createTestCharacter(user.id);
      await link(user.id, elsewhere.id, linkedElsewhere.id);
      const linkedHere = await createTestCharacter(user.id);
      await link(user.id, campaign.id, linkedHere.id);
      const onFork = await createTestCharacter(user.id, { rulesetId: fork.id });
      const bonded = await createTestCharacter(user.id, { kind: "familiar", parentCharacterId: kept.id });
      const othersCharacter = await createTestCharacter(other.id);

      const listed = (await linkable(user.id, campaign.id)).items.map(({ id }) => id);
      // What linking takes, each tried in turn: the one listed, last
      const linked = [];
      for (const { id } of [archived, linkedElsewhere, linkedHere, onFork, bonded, othersCharacter, kept]) {
        const taken = await link(user.id, campaign.id, id).then(
          () => true,
          () => false,
        );
        if (taken) linked.push(id);
      }
      expect(listed).toEqual([kept.id]);
      expect(linked).toEqual(listed);
    });

    test("fills each page with what it lists, in as many queries whatever it leaves out", async () => {
      const { user } = await createTestUser();
      const { campaign } = await createTestCampaign(user.id);
      const { campaign: elsewhere } = await createTestCampaign(user.id);
      const listed = [];
      // The newest first, each listed one after one it leaves out, made a second later: an archived one, then one
      // linked elsewhere (a test's rows are all made at its transaction's start)
      for (let index = 0; index < 4; index++) {
        const madeAt = (seconds: number) => new Date(Date.UTC(2026, 0, 1, 0, 0, 2 * index + seconds)).toISOString();
        listed.unshift((await createTestCharacter(user.id, { createdAt: madeAt(0) })).id);
        const left = await createTestCharacter(user.id, { createdAt: madeAt(1) });
        if (index % 2 === 0) await Characters.archive(db, { id: left.id });
        else await link(user.id, elsewhere.id, left.id);
      }

      const { result: first, timing: few } = await measure(() => linkable(user.id, campaign.id, { limit: 3, page: 1 }));
      const second = await linkable(user.id, campaign.id, { limit: 3, page: 2 });
      expect(first).toMatchObject({ page: 1, nextPage: 2 });
      expect(second).toMatchObject({ page: 2, nextPage: undefined });
      expect([...first.items, ...second.items].map(({ id }) => id)).toEqual(listed);

      for (let index = 0; index < 6; index++) await createTestCharacter(user.id);
      const { timing: many } = await measure(() => linkable(user.id, campaign.id, { limit: 3, page: 1 }));
      expect(many.queryCount).toBe(few.queryCount);
    });

    test("lists a player's own characters, not the other members'", async () => {
      const { user: gm } = await createTestUser("gm");
      const { campaign } = await createTestCampaign(gm.id);
      const gmCharacter = await createTestCharacter(gm.id);
      const { user } = await joinWithCharacter(campaign.id, "Public");
      const own = await createTestCharacter(user.id);

      expect((await linkable(user.id, campaign.id)).items.map(({ id }) => id)).toEqual([own.id]);
      expect((await linkable(gm.id, campaign.id)).items.map(({ id }) => id)).toEqual([gmCharacter.id]);
    });

    test("answers a non-member as it answers an unknown campaign", async () => {
      const { user: gm } = await createTestUser("gm");
      const { campaign } = await createTestCampaign(gm.id);
      const { user } = await createTestUser();
      await createTestCharacter(user.id);

      const refusals = [];
      for (const campaignId of [campaign.id, NIL_UUID])
        refusals.push(await linkable(user.id, campaignId).catch((error: unknown) => error));
      expect(refusals[0]).toEqual(new NotFoundError("Campaign not found"));
      expect(refusals[0]).toEqual(refusals[1]);
    });

    test("refuses an archived campaign's members, as linking does", async () => {
      const { user } = await createTestUser();
      const { campaign } = await createTestCampaign(user.id);
      const character = await createTestCharacter(user.id);
      await Campaigns.archive(db, { id: campaign.id });

      await expect(linkable(user.id, campaign.id)).rejects.toThrow("This campaign is archived");
      await expect(link(user.id, campaign.id, character.id)).rejects.toThrow("This campaign is archived");
    });
  });
});
