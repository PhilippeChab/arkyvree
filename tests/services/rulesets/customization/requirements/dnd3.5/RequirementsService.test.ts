import { describe, expect, test } from "bun:test";

import type { Feat, Race } from "@/engine/rulesets/dnd3.5/index.ts";
import { db } from "@/server/database/index.ts";
import { NotFoundError, STALE_ENTITY_MESSAGE } from "@/server/errors/index.ts";
import { Entities, EntitySnapshots, Requirements } from "@/server/repositories/index.ts";
import { RequirementsService } from "@/server/services/rulesets/customization/requirements/index.ts";
import { RulesetsService } from "@/server/services/rulesets/index.ts";
import { TARGET_TYPES } from "@/shared/activityTargets.ts";
import { activityTypes } from "@/tests/support/activities.ts";
import { expectRefusedWith } from "@/tests/support/api.ts";
import { createTestUserAndRuleset } from "@/tests/support/dnd3.5/rulesets.ts";
import { createTestRuleset, ownerSessionOf } from "@/tests/support/rulesets.ts";
import { NIL_UUID, uniqueId } from "@/tests/support/seed.ts";
import { createTestUser } from "@/tests/support/users.ts";
import { DND35_BASE_RULES } from "@/vocabulary/dnd3.5/baseRules.ts";
import { RACE_BASE_SPEED, RACE_SIZE } from "@/vocabulary/dnd3.5/fields/index.ts";

const babAtLeast5 = { level: "1", target: "combat.bab", value: "5", operator: "greater_than_or_equal" };
const chain = { level: "1", chainingOperator: "and" };

/**
 * What a refused save on the inherited feat (`setupInherited`) leaves: no copy of it in the fork, and the parent's
 * requirements as they were.
 */
async function expectUncopied(inherited: Awaited<ReturnType<typeof setupInherited>>) {
  const { forkId, feat, parentRequirements } = inherited;
  expect(await EntitySnapshots.findMany(db, { rulesetId: forkId })).toEqual([]);
  expect(await Entities.findMany(db, { entityType: "feats", rulesetIds: [forkId] })).toEqual([]);
  expect(await Requirements.findMany(db, { entityIds: [feat.id], entityType: "feats" })).toEqual(parentRequirements);
}

/** A new user's ruleset with a feat and a race of its own. */
async function setup() {
  const { session, ruleset } = await createTestUserAndRuleset();
  const [feat] = await Entities.create<Feat>(db, DND35_BASE_RULES, "feats", {
    rulesetId: ruleset.id,
    name: `Test Feat ${uniqueId()}`,
  });
  const [race] = await Entities.create<Race>(db, DND35_BASE_RULES, "races", {
    rulesetId: ruleset.id,
    name: `Test Race ${uniqueId()}`,
    fields: { [RACE_SIZE]: "Medium", [RACE_BASE_SPEED]: 30 },
  });
  return { session, rulesetId: ruleset.id, feat, race };
}

/**
 * Another user's fork of a published ruleset whose feat has requirements at levels 1 and 2: the fork inherits the feat,
 * which a customization there copies.
 */
async function setupInherited() {
  const { user: owner } = await createTestUser();
  const { session } = await createTestUser();
  const parent = await createTestRuleset(owner.id, { private: false, status: "Published" });
  const [feat] = await Entities.create<Feat>(db, DND35_BASE_RULES, "feats", {
    rulesetId: parent.id,
    name: `Test Feat ${uniqueId()}`,
  });
  const parentRequirements = await Requirements.createMany(
    db,
    ["1", "2"].map((level) => ({ ...babAtLeast5, level, valueType: "number", entityId: feat.id, entityType: "feats" })),
  );
  const fork = await RulesetsService.forkRuleset(session, parent.id, { name: `Fork ${uniqueId()}`, private: false });
  return { session, forkId: fork.id, feat, parentRequirements };
}

describe("RequirementsService", () => {
  describe("getRequirements", () => {
    test("lists a feat's or a race's requirements, a whole and/or tree", async () => {
      const { session, rulesetId, feat, race } = await setup();
      expect(
        await RequirementsService.getRequirements(await ownerSessionOf(rulesetId), rulesetId, "feats", feat.id),
      ).toEqual([]);

      const tree = [
        chain,
        { ...babAtLeast5, level: "1.1" },
        { level: "1.2", chainingOperator: "or" },
        { level: "1.2.1", target: "combat.weaponsets.*.ac.total", value: "10", operator: "greater_than_or_equal" },
        { level: "1.2.2", target: "combat.weaponsets.*.ac.total", value: "15", operator: "greater_than_or_equal" },
      ];
      for (const body of tree) await RequirementsService.createRequirement(session, rulesetId, "feats", feat.id, body);
      const listed = await RequirementsService.getRequirements(
        await ownerSessionOf(rulesetId),
        rulesetId,
        "feats",
        feat.id,
      );
      expect(listed.map((r) => [r.level, r.chainingOperator]).sort()).toEqual([
        ["1", "and"],
        ["1.1", null],
        ["1.2", "or"],
        ["1.2.1", null],
        ["1.2.2", null],
      ]);

      await RequirementsService.createRequirement(session, rulesetId, "races", race.id, chain);
      expect(
        await RequirementsService.getRequirements(await ownerSessionOf(rulesetId), rulesetId, "races", race.id),
      ).toMatchObject([{ entityType: "races", entityId: race.id }]);
    });

    test("throws NotFoundError for a missing ruleset or entity", async () => {
      const { rulesetId, feat } = await setup();
      await expectRefusedWith(
        RequirementsService.getRequirements(await ownerSessionOf(NIL_UUID), NIL_UUID, "feats", feat.id),
        404,
      );
      await expectRefusedWith(
        RequirementsService.getRequirements(await ownerSessionOf(rulesetId), rulesetId, "feats", NIL_UUID),
        404,
      );
    });
  });

  describe("createRequirement", () => {
    test("creates a chaining requirement without a target", async () => {
      const { session, rulesetId, feat } = await setup();
      const created = await RequirementsService.createRequirement(session, rulesetId, "feats", feat.id, chain);
      expect(created).toMatchObject({
        ...chain,
        target: null,
        value: null,
        operator: null,
        entityType: "feats",
        entityId: feat.id,
      });
      expect(await activityTypes(session.userId, TARGET_TYPES.requirements, created.id)).toEqual(["createRequirement"]);
    });

    test("creates a target requirement, its value type inferred from the path", async () => {
      const { session, rulesetId, feat } = await setup();
      const created = await RequirementsService.createRequirement(session, rulesetId, "feats", feat.id, babAtLeast5);
      expect(created).toMatchObject({ ...babAtLeast5, valueType: "number", chainingOperator: null });
    });

    test("stores a number as the sheet reads it", async () => {
      const { session, rulesetId, feat } = await setup();
      const body = { ...babAtLeast5, value: "05" };
      const created = await RequirementsService.createRequirement(session, rulesetId, "feats", feat.id, body);
      expect(created.value).toBe("5");
      const update = { ...babAtLeast5, value: "007" };
      expect(
        await RequirementsService.updateRequirement(session, rulesetId, "feats", feat.id, created.id, update),
      ).toMatchObject({ value: "7" });
    });

    test("refuses an unknown target path", async () => {
      const { session, rulesetId, feat } = await setup();
      const body = { ...babAtLeast5, target: "invalid.path.that.does.not.exist" };
      await expect(
        RequirementsService.createRequirement(session, rulesetId, "feats", feat.id, body),
      ).rejects.toMatchObject({
        refusal: "invalid",
      });
    });

    test("refuses a level its own feat already has as a conflict", async () => {
      const { session, rulesetId, feat } = await setup();
      await RequirementsService.createRequirement(session, rulesetId, "feats", feat.id, babAtLeast5);
      await expectRefusedWith(RequirementsService.createRequirement(session, rulesetId, "feats", feat.id, chain), 409);
      expect(await Requirements.findMany(db, { entityIds: [feat.id], entityType: "feats" })).toHaveLength(1);
    });

    test("refuses a level an inherited feat already has as a conflict, copying nothing", async () => {
      const inherited = await setupInherited();
      const { session, forkId, feat } = inherited;
      await expectRefusedWith(RequirementsService.createRequirement(session, forkId, "feats", feat.id, chain), 409);
      await expectUncopied(inherited);
      const created = await RequirementsService.createRequirement(session, forkId, "feats", feat.id, {
        ...chain,
        level: "3",
      });
      expect(created).toMatchObject({ level: "3", entityId: created.resolvedEntityId });
    });

    test("refuses a missing ruleset or entity, and another user", async () => {
      const { session, rulesetId, feat } = await setup();
      const { session: other } = await createTestUserAndRuleset();
      await expectRefusedWith(RequirementsService.createRequirement(session, NIL_UUID, "feats", feat.id, chain), 404);
      await expectRefusedWith(RequirementsService.createRequirement(session, rulesetId, "feats", NIL_UUID, chain), 404);
      await expect(RequirementsService.createRequirement(other, rulesetId, "feats", feat.id, chain)).rejects.toThrow(
        NotFoundError,
      );
    });
  });

  describe("updateRequirement", () => {
    test("changes a chaining requirement's level and operator", async () => {
      const { session, rulesetId, feat } = await setup();
      const created = await RequirementsService.createRequirement(session, rulesetId, "feats", feat.id, chain);
      const updated = await RequirementsService.updateRequirement(session, rulesetId, "feats", feat.id, created.id, {
        level: "2",
        chainingOperator: "or",
      });
      expect(updated).toMatchObject({
        id: created.id,
        level: "2",
        chainingOperator: "or",
        target: null,
        value: null,
        operator: null,
      });
      expect(await activityTypes(session.userId, TARGET_TYPES.requirements, created.id)).toContain("updateRequirement");
    });

    test("changes a target requirement's target and value, inferring the new value type", async () => {
      const { session, rulesetId, feat } = await setup();
      const created = await RequirementsService.createRequirement(session, rulesetId, "feats", feat.id, babAtLeast5);
      const update = { ...babAtLeast5, target: "combat.weaponsets.*.ac.total", value: "15" };
      const updated = await RequirementsService.updateRequirement(
        session,
        rulesetId,
        "feats",
        feat.id,
        created.id,
        update,
      );
      expect(updated).toMatchObject({ ...update, valueType: "number", chainingOperator: null });

      const invalid = { ...babAtLeast5, target: "invalid.path.does.not.exist" };
      await expect(
        RequirementsService.updateRequirement(session, rulesetId, "feats", feat.id, created.id, invalid),
      ).rejects.toMatchObject({ refusal: "invalid" });
    });

    test("refuses moving a requirement onto a level its own feat already has, and keeps its own level", async () => {
      const { session, rulesetId, feat } = await setup();
      await RequirementsService.createRequirement(session, rulesetId, "feats", feat.id, babAtLeast5);
      const second = { ...babAtLeast5, level: "2" };
      const created = await RequirementsService.createRequirement(session, rulesetId, "feats", feat.id, second);
      await expectRefusedWith(
        RequirementsService.updateRequirement(session, rulesetId, "feats", feat.id, created.id, babAtLeast5),
        409,
      );
      const update = { ...second, value: "6" };
      expect(
        await RequirementsService.updateRequirement(session, rulesetId, "feats", feat.id, created.id, update),
      ).toMatchObject({ id: created.id, level: "2", value: "6" });
    });

    test("refuses moving an inherited feat's requirement onto a level it already has, copying nothing", async () => {
      const inherited = await setupInherited();
      const { session, forkId, feat, parentRequirements } = inherited;
      const second = parentRequirements[1].id;
      await expectRefusedWith(
        RequirementsService.updateRequirement(session, forkId, "feats", feat.id, second, babAtLeast5),
        409,
      );
      await expectUncopied(inherited);
    });

    test("tells a stale edit onto a taken level to refresh, before refusing the level", async () => {
      const { session, rulesetId, feat } = await setup();
      await RequirementsService.createRequirement(session, rulesetId, "feats", feat.id, babAtLeast5);
      const second = { ...babAtLeast5, level: "2" };
      const created = await RequirementsService.createRequirement(session, rulesetId, "feats", feat.id, second);
      const edit = (body: typeof babAtLeast5) =>
        RequirementsService.updateRequirement(session, rulesetId, "feats", feat.id, created.id, {
          ...body,
          updatedAt: created.updatedAt,
        });
      await edit({ ...second, value: "6" });
      await expect(edit(babAtLeast5)).rejects.toThrow(STALE_ENTITY_MESSAGE);
    });

    test("refuses a missing ruleset or requirement, another entity's requirement and another user", async () => {
      const { session, rulesetId, feat } = await setup();
      const [otherFeat] = await Entities.create<Feat>(db, DND35_BASE_RULES, "feats", {
        rulesetId,
        name: `Other Feat ${uniqueId()}`,
      });
      const { session: other } = await createTestUserAndRuleset();
      const created = await RequirementsService.createRequirement(session, rulesetId, "feats", feat.id, chain);
      const update = { level: "2", chainingOperator: "or" };

      await expectRefusedWith(
        RequirementsService.updateRequirement(session, NIL_UUID, "feats", feat.id, created.id, update),
        404,
      );
      await expectRefusedWith(
        RequirementsService.updateRequirement(session, rulesetId, "feats", feat.id, NIL_UUID, update),
        404,
      );
      await expectRefusedWith(
        RequirementsService.updateRequirement(session, rulesetId, "feats", otherFeat.id, created.id, update),
        404,
      );
      await expect(
        RequirementsService.updateRequirement(other, rulesetId, "feats", feat.id, created.id, update),
      ).rejects.toThrow(NotFoundError);
    });
  });

  describe("deleteRequirement", () => {
    test("deletes a feat's or a race's requirement, keeping its activities", async () => {
      const { session, rulesetId, feat, race } = await setup();
      for (const [entityType, entityId] of [
        ["feats", feat.id],
        ["races", race.id],
      ] as const) {
        const created = await RequirementsService.createRequirement(session, rulesetId, entityType, entityId, chain);
        expect(
          (await RequirementsService.deleteRequirement(session, rulesetId, entityType, entityId, created.id)).id,
        ).toBe(created.id);
        expect(await Requirements.findOne(db, { id: created.id })).toBeUndefined();
        expect(await activityTypes(session.userId, TARGET_TYPES.requirements, created.id)).toEqual([
          "createRequirement",
          "deleteRequirement",
        ]);
      }
    });

    test("refuses a missing ruleset or requirement, another entity's requirement and another user", async () => {
      const { session, rulesetId, feat } = await setup();
      const [otherFeat] = await Entities.create<Feat>(db, DND35_BASE_RULES, "feats", {
        rulesetId,
        name: `Other Feat ${uniqueId()}`,
      });
      const { session: other } = await createTestUserAndRuleset();
      const created = await RequirementsService.createRequirement(session, rulesetId, "feats", feat.id, chain);

      await expectRefusedWith(
        RequirementsService.deleteRequirement(session, NIL_UUID, "feats", feat.id, created.id),
        404,
      );
      await expectRefusedWith(
        RequirementsService.deleteRequirement(session, rulesetId, "feats", feat.id, NIL_UUID),
        404,
      );
      await expectRefusedWith(
        RequirementsService.deleteRequirement(session, rulesetId, "feats", otherFeat.id, created.id),
        404,
      );
      await expect(
        RequirementsService.deleteRequirement(other, rulesetId, "feats", feat.id, created.id),
      ).rejects.toThrow(NotFoundError);
    });
  });
});
