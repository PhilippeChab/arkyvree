import { describe, expect, test } from "bun:test";

import { addClassLevels } from "@/database/seeders/dnd3.5/characters/seedCharacter.ts";
import SkillFocusFeats from "@/engine/rulesets/dnd3.5/entities/feats/SkillFocusFeats.ts";
import type { Aptitude, Feat, RulesetAbility, Skill } from "@/engine/rulesets/dnd3.5/index.ts";
import Dnd35View from "@/engine/rulesets/dnd3.5/view/Dnd35View.ts";
import { RulesetViews, withRulesetScope } from "@/server/cow/index.ts";
import { db } from "@/server/database/index.ts";
import { Entities, EntitySnapshots, Modifiers, Picks, Requirements, Rulesets } from "@/server/repositories/index.ts";
import { EntitiesService } from "@/server/services/rulesets/entities/index.ts";
import { getStepOptions } from "@/tests/support/advancementPlans.ts";
import { createSeedCharacter } from "@/tests/support/dnd3.5/levelFixtures.ts";
import { levelUpPlan } from "@/tests/support/dnd3.5/levelPlans.ts";
import { findLists } from "@/tests/support/dnd3.5/links.ts";
import { createTestUserAndRuleset } from "@/tests/support/dnd3.5/rulesets.ts";
import { findFormValues, writeFieldValues } from "@/tests/support/ownerValues.ts";
import {
  copyEntity,
  createSeededTestRuleset,
  createSeededTestRulesetWithExtensions,
  createTestRuleset,
  ownerSessionOf,
} from "@/tests/support/rulesets.ts";
import { getSeedCtx } from "@/tests/support/seed.ts";
import { createTestUser, makeSession } from "@/tests/support/users.ts";
import { DND35_BASE_RULES } from "@/vocabulary/dnd3.5/baseRules.ts";
import {
  FEAT_FAMILY,
  FEAT_GENERATED,
  ITEM_TYPE,
  SKILL_CHECK_PENALTY_MULTIPLIER,
  SKILL_IMPACTED_BY_WEIGHT,
  SKILL_USABLE_WITHOUT_TRAINING,
  SPELL_AREA_OF_EFFECT,
  SPELL_CASTING_TIME,
  SPELL_COMPONENT,
  SPELL_DESCRIPTOR,
  SPELL_DURATION,
  SPELL_RANGE_TYPE,
  SPELL_RESISTANCE,
  SPELL_SCHOOL,
  SPELL_SUBSCHOOL,
  SPELL_TARGET,
  WEAPON_TYPE,
} from "@/vocabulary/dnd3.5/fields/index.ts";

function skill(abilityId: string, name: string, fields: Record<string, unknown> = {}) {
  return {
    name,
    description: "",
    links: { keyAbility: abilityId },
    fields: {
      [SKILL_IMPACTED_BY_WEIGHT]: true,
      [SKILL_CHECK_PENALTY_MULTIPLIER]: 1,
      [SKILL_USABLE_WITHOUT_TRAINING]: true,
      ...fields,
    },
  };
}

function spell(aptitudeId: string, name: string, school?: string, fields: Record<string, unknown> = {}) {
  return {
    name,
    description: "",
    links: { listedIn: [{ toId: aptitudeId }] },
    fields: { [SPELL_SCHOOL]: school, ...fields },
  };
}

/** A ruleset of its own with Strength, a spell list and, unless left out, the General aptitude generated feats go in. */
async function bareRuleset({ general = true } = {}) {
  const { session, ruleset } = await createTestUserAndRuleset();
  const [strength] = await Entities.create<RulesetAbility>(db, DND35_BASE_RULES, "abilities", {
    name: "Strength",
    description: "",
    rulesetId: ruleset.id,
  });
  const [spells] = await Entities.create<Aptitude>(db, DND35_BASE_RULES, "aptitudes", {
    name: "Wizard Spells",
    description: "",
    rulesetId: ruleset.id,
  });
  const [generalAptitude] = general
    ? await Entities.create<Aptitude>(db, DND35_BASE_RULES, "aptitudes", {
        name: "General",
        description: "",
        rulesetId: ruleset.id,
      })
    : [];
  return { session, ruleset, strength, spells, general: generalAptitude };
}

/** The names of the ruleset's feats, or of those matching `search`. */
async function featNames(rulesetId: string, search?: string) {
  const { items } = await EntitiesService.getEntities(
    await ownerSessionOf(rulesetId),
    rulesetId,
    "feats",
    { search },
    { limit: 100, page: 1 },
  );
  return items
    .map((feat) => feat.name)
    .filter((name) => !search || name === search)
    .sort();
}

/**
 * What a feat is made of, ids aside: its description, whether it's generated (its stored field), its form's fields, its
 * modifiers and its requirements.
 */
async function featShape(featId: string) {
  const feat = (await Entities.findOne<Feat>(db, { entityType: "feats", id: featId }))!;
  const strip = <T extends object>(rows: T[]) =>
    rows.map((row) => Object.fromEntries(Object.entries(row).filter(([key]) => !/(^id$|Id$|At$)/.test(key))));
  return {
    description: feat.description,
    fields: { [FEAT_GENERATED]: feat.fields[FEAT_GENERATED] },
    values: await findFormValues("feats", featId),
    modifiers: strip(await Modifiers.findMany(db, { sourceIds: [featId], sourceType: "feats" })),
    requirements: strip(await Requirements.findMany(db, { entityIds: [featId], entityType: "feats" })),
  };
}

async function findFeat(rulesetId: string, name: string) {
  return (await Entities.findOne<Feat>(db, { entityType: "feats", rulesetId, name }))!;
}

async function forkWithExtensions() {
  const session = makeSession();
  return { session, fork: await createSeededTestRulesetWithExtensions(session.userId) };
}

async function seededFork() {
  const session = makeSession();
  return { session, fork: await createSeededTestRuleset(session.userId) };
}

/** The seed user's fork of the seeded ruleset, and its inherited Climb. */
async function seededForkWithClimb() {
  const session = makeSession();
  const fork = await createSeededTestRuleset(session.userId);
  const climb = (await Entities.findOne<Skill>(db, {
    entityType: "skills",
    rulesetId: fork.rulesetId!,
    name: "Climb",
  }))!;
  const climbBody = {
    name: "Climb",
    links: { keyAbility: climb.links.keyAbility },
    fields: {
      [SKILL_IMPACTED_BY_WEIGHT]: true,
      [SKILL_CHECK_PENALTY_MULTIPLIER]: 1,
      [SKILL_USABLE_WITHOUT_TRAINING]: true,
    },
  };
  return { session, fork, climb, climbBody, feat: await findFeat(climb.rulesetId, "Skill Focus: Climb") };
}

/** A spell's fields as written: `field: value`, sorted. */
async function spellFields(spellId: string) {
  return Object.entries((await findFormValues("spells", spellId)).fields)
    .flatMap(([field, values]) => values.map((value) => `${field}: ${value}`))
    .sort();
}

describe("Spell Focus", () => {
  test.each([
    [
      "every field, several descriptors and components",
      "Evocation",
      {
        [SPELL_SUBSCHOOL]: ["Creation"],
        [SPELL_DESCRIPTOR]: ["Fire", "Light"],
        [SPELL_CASTING_TIME]: "1 standard action",
        [SPELL_RANGE_TYPE]: "Long",
        [SPELL_TARGET]: "One creature",
        [SPELL_AREA_OF_EFFECT]: "20-ft. radius",
        [SPELL_DURATION]: "Instantaneous",
        [SPELL_RESISTANCE]: "Yes",
        [SPELL_COMPONENT]: ["Verbal", "Somatic", "Material"],
      },
      [
        "SPELL_AREA_OF_EFFECT: 20-ft. radius",
        "SPELL_CASTING_TIME: 1 standard action",
        "SPELL_COMPONENT: Material",
        "SPELL_COMPONENT: Somatic",
        "SPELL_COMPONENT: Verbal",
        "SPELL_DESCRIPTOR: Fire",
        "SPELL_DESCRIPTOR: Light",
        "SPELL_DURATION: Instantaneous",
        "SPELL_RANGE_TYPE: Long",
        "SPELL_RESISTANCE: Yes",
        "SPELL_SCHOOL: Evocation",
        "SPELL_SUBSCHOOL: Creation",
        "SPELL_TARGET: One creature",
      ],
    ],
    ["a school alone", "Conjuration", {}, ["SPELL_SCHOOL: Conjuration"]],
    ["no school", undefined, {}, []],
  ])("a spell with %s stores its fields and gets its school's feats", async (_, school, fields, expected) => {
    const { session, ruleset, spells } = await bareRuleset();
    const created = await EntitiesService.createEntity(
      session,
      ruleset.id,
      "spells",
      spell(spells.id, "Fireball", school, fields),
    );
    expect(await spellFields(created.id)).toEqual(expected);
    expect(await featNames(ruleset.id)).toEqual(
      school ? [`Greater Spell Focus: ${school}`, `Spell Focus: ${school}`] : [],
    );
  });

  test("makes its school's feats as the seeded ones are", async () => {
    const { session, ruleset, spells } = await bareRuleset();
    await EntitiesService.createEntity(session, ruleset.id, "spells", spell(spells.id, "Fireball", "Evocation"));
    const { rulesetId: seededId } = await getSeedCtx();
    for (const name of ["Spell Focus: Evocation", "Greater Spell Focus: Evocation"]) {
      const [made, seeded] = [await findFeat(ruleset.id, name), await findFeat(seededId, name)];
      expect(await featShape(made.id)).toEqual(await featShape(seeded.id));
    }
  });

  test("regenerates a spell's fields when it changes, a new school getting its feats next to the old one's", async () => {
    const { session, ruleset, spells } = await bareRuleset();
    const created = await EntitiesService.createEntity(
      session,
      ruleset.id,
      "spells",
      spell(spells.id, "Evolving Spell", "Evocation", { [SPELL_CASTING_TIME]: "1 standard action" }),
    );
    await EntitiesService.updateEntity(
      session,
      ruleset.id,
      "spells",
      created.id,
      spell(spells.id, "Evolving Spell", "Conjuration", { [SPELL_CASTING_TIME]: "1 full round" }),
    );

    expect(await spellFields(created.id)).toEqual(["SPELL_CASTING_TIME: 1 full round", "SPELL_SCHOOL: Conjuration"]);
    expect(await featNames(ruleset.id)).toEqual([
      "Greater Spell Focus: Conjuration",
      "Greater Spell Focus: Evocation",
      "Spell Focus: Conjuration",
      "Spell Focus: Evocation",
    ]);
  });

  test("feats outlive their school's spells, once each, and serve the school's next spell", async () => {
    const { session, ruleset, spells } = await bareRuleset();
    for (const name of ["Fireball", "Lightning Bolt"]) {
      const created = await EntitiesService.createEntity(
        session,
        ruleset.id,
        "spells",
        spell(spells.id, name, "Evocation"),
      );
      await EntitiesService.deleteEntity(session, ruleset.id, "spells", created.id);
    }
    await EntitiesService.createEntity(session, ruleset.id, "spells", spell(spells.id, "Magic Missile", "Evocation"));
    expect(await featNames(ruleset.id)).toEqual(["Greater Spell Focus: Evocation", "Spell Focus: Evocation"]);
  });

  test("a school whose Greater Spell Focus the ruleset has of its own gets the set's other feat alone", async () => {
    const { session, ruleset, spells } = await bareRuleset();
    const greater = "Greater Spell Focus: Evocation";
    await Entities.create(db, DND35_BASE_RULES, "feats", { name: greater, description: "", rulesetId: ruleset.id });
    await EntitiesService.createEntity(session, ruleset.id, "spells", spell(spells.id, "Fireball", "Evocation"));
    expect(await featNames(ruleset.id)).toEqual([greater, "Spell Focus: Evocation"]);
  });

  test("a school whose Greater Spell Focus a fork inherits gets the set's other feat alone, each name once", async () => {
    const parent = await bareRuleset();
    const greater = "Greater Spell Focus: Evocation";
    await Entities.create(db, DND35_BASE_RULES, "feats", {
      name: greater,
      description: "",
      rulesetId: parent.ruleset.id,
    });
    await Rulesets.update(db, { status: "Published" }, { id: parent.ruleset.id });
    const { user, session } = await createTestUser();
    const fork = await createTestRuleset(user.id, { rulesetId: parent.ruleset.id });
    await EntitiesService.createEntity(session, fork.id, "spells", spell(parent.spells.id, "Fireball", "Evocation"));
    expect(await featNames(fork.id)).toEqual([greater, "Spell Focus: Evocation"]);
  });
});

describe("Skill Focus", () => {
  test("a new skill gets one in General, adding 3 to the skill", async () => {
    const { session, ruleset, strength, general } = await bareRuleset();
    await EntitiesService.createEntity(session, ruleset.id, "skills", skill(strength.id, "Knowledge (Arcana)"));
    const feat = await findFeat(ruleset.id, "Skill Focus: Knowledge (Arcana)");

    expect(feat.description).toBe("You get a +3 bonus on all Knowledge (Arcana) checks.");
    expect(await findLists(db, [feat.id])).toMatchObject([{ toId: general!.id }]);
    expect(await Modifiers.findMany(db, { sourceIds: [feat.id], sourceType: "feats" })).toMatchObject([
      { target: "skills.knowledgearcana.misc", operator: "add", value: "3", valueType: "number" },
    ]);
  });

  test("is the seeded one's twin: its family, its description, its modifier", async () => {
    const { session, ruleset, strength } = await bareRuleset();
    await EntitiesService.createEntity(session, ruleset.id, "skills", skill(strength.id, "Climb"));
    const { rulesetId: seededId } = await getSeedCtx();
    const [made, seeded] = [
      await findFeat(ruleset.id, "Skill Focus: Climb"),
      await findFeat(seededId, "Skill Focus: Climb"),
    ];
    expect(await featShape(made.id)).toEqual(await featShape(seeded.id));
  });

  test("isn't made again when the ruleset has a feat of its name", async () => {
    const { session, ruleset, strength } = await bareRuleset();
    await Entities.create<Feat>(db, DND35_BASE_RULES, "feats", {
      name: "Skill Focus: Climb",
      description: "Mine",
      rulesetId: ruleset.id,
    });
    await EntitiesService.createEntity(session, ruleset.id, "skills", skill(strength.id, "Climb"));
    expect(await featNames(ruleset.id)).toEqual(["Skill Focus: Climb"]);
    expect((await findFeat(ruleset.id, "Skill Focus: Climb")).description).toBe("Mine");
  });

  test("a ruleset without a General aptitude gets none", async () => {
    const { session, ruleset, strength } = await bareRuleset({ general: false });
    await EntitiesService.createEntity(session, ruleset.id, "skills", skill(strength.id, "Climb"));
    expect(await featNames(ruleset.id)).toEqual([]);
  });

  test("follows its skill's name, and goes with it", async () => {
    const { session, ruleset, strength } = await bareRuleset();
    const climb = await EntitiesService.createEntity(session, ruleset.id, "skills", skill(strength.id, "Climb"));
    const feat = await findFeat(ruleset.id, "Skill Focus: Climb");
    await EntitiesService.updateEntity(session, ruleset.id, "skills", climb.id, {
      ...skill(strength.id, "Climb"),
      description: "Updated description",
    });
    expect((await findFeat(ruleset.id, "Skill Focus: Climb")).id).toBe(feat.id);

    await EntitiesService.updateEntity(session, ruleset.id, "skills", climb.id, skill(strength.id, "Athletics"));
    expect(await featNames(ruleset.id)).toEqual(["Skill Focus: Athletics"]);
    // The same feat, renamed with its skill: what named it and who picked it follow. Its modifier reads its skill's
    // name as the view has it
    const renamed = await findFeat(ruleset.id, "Skill Focus: Athletics");
    expect(renamed.id).toBe(feat.id);
    await withRulesetScope(db, ruleset.id, async ({ rulesetData }) => {
      expect(rulesetData.modifiersBySource.get(renamed.id)).toMatchObject([{ target: "skills.athletics.misc" }]);
    });

    await EntitiesService.deleteEntity(session, ruleset.id, "skills", climb.id);
    expect(await featNames(ruleset.id)).toEqual([]);
    // A deleted feat is gone for good, so its name is free again.
    await EntitiesService.createEntity(session, ruleset.id, "skills", skill(strength.id, "Athletics"));
    expect(await featNames(ruleset.id)).toEqual(["Skill Focus: Athletics"]);
  });
});

test("a fork's new skills and spells put their feats in the General aptitude it inherits", async () => {
  const parent = await bareRuleset();
  await Rulesets.update(db, { status: "Published" }, { id: parent.ruleset.id });
  const { user, session } = await createTestUser();
  const fork = await createTestRuleset(user.id, {
    rulesetId: parent.ruleset.id,
  });

  await EntitiesService.createEntity(session, fork.id, "skills", skill(parent.strength.id, "Swim"));
  await EntitiesService.createEntity(
    session,
    fork.id,
    "spells",
    spell(parent.spells.id, "Lightning Bolt", "Evocation"),
  );
  for (const name of ["Skill Focus: Swim", "Spell Focus: Evocation", "Greater Spell Focus: Evocation"]) {
    const feat = await findFeat(fork.id, name);
    expect(feat.fields[FEAT_GENERATED]).toBe(true);
    expect(await findLists(db, [feat.id])).toMatchObject([{ toId: parent.general!.id }]);
  }
});

describe("an inherited skill's Skill Focus", () => {
  test.each(["rename", "delete"] as const)(
    "is hidden from the fork when it'd %s the skill, the ancestor's rows untouched",
    async (operation) => {
      const { session, fork, climb, climbBody, feat } = await seededForkWithClimb();
      const modifiers = await Modifiers.findMany(db, { sourceIds: [feat.id], sourceType: "feats" });
      if (operation === "rename") {
        await EntitiesService.updateEntity(session, fork.id, "skills", climb.id, {
          ...climbBody,
          name: "Mountaineering",
        });
      } else {
        await EntitiesService.deleteEntity(session, fork.id, "skills", climb.id);
      }

      expect(await Entities.findOne<Feat>(db, { entityType: "feats", id: feat.id })).toEqual(feat);
      expect(await Modifiers.findMany(db, { sourceIds: [feat.id], sourceType: "feats" })).toEqual(modifiers);
      expect(await Entities.findOne<Skill>(db, { entityType: "skills", id: climb.id })).toEqual(climb);
      expect(await featNames(fork.id, "Skill Focus: Climb")).toEqual([]);
      expect(await featNames(fork.id, "Skill Focus: Mountaineering")).toEqual(
        operation === "rename" ? ["Skill Focus: Mountaineering"] : [],
      );
      await withRulesetScope(db, fork.id, async ({ rulesetData }) =>
        expect(Dnd35View.of(rulesetData).feats.some((f) => f.name === "Skill Focus: Climb")).toBe(false),
      );

      const ctx = await getSeedCtx();
      const characterId = await createSeedCharacter(ctx, "fighter", { rulesetId: fork.id });
      // Its first fighter level's General feats, a family's one match named as its feat
      const plan = levelUpPlan([{ classId: ctx.classMap.pc.Fighter, level: 1, hp: 10 }]);
      const available = await getStepOptions(
        session,
        characterId,
        "feats",
        plan,
        { pool: ctx.aptMap.General },
        { search: "Skill Focus: Climb" },
      );
      expect(available.items.some((f) => f.name === "Skill Focus: Climb")).toBe(false);
      // Another fork still has it.
      expect(await featNames((await createSeededTestRuleset(session.userId)).id, "Skill Focus: Climb")).toEqual([
        "Skill Focus: Climb",
      ]);
    },
  );

  test.each([
    ["delete", "inherited"],
    ["rename", "inherited"],
    ["delete", "copied into the fork"],
    ["rename", "copied into the fork"],
  ] as const)(
    "a skill's %s while a character picked its feat, %s: refused, or the feat renamed with it",
    async (operation, picked) => {
      const { session, fork, climb, climbBody, feat } = await seededForkWithClimb();
      const ctx = await getSeedCtx();
      const characterId = await createSeedCharacter(ctx, "fighter", { rulesetId: fork.id });
      const [levelId] = await addClassLevels(db, ctx, characterId, "Fighter", [1], [10]);
      // A pick stays under the ancestor's id after the fork copies the feat.
      await Picks.createMany(db, DND35_BASE_RULES, [
        { advancementId: levelId, step: "feats", entityId: feat.id, viaId: ctx.aptMap.General },
      ]);
      const copy = picked === "inherited" ? undefined : await copyEntity(db, "feats", feat.id, fork);

      const mutation =
        operation === "delete"
          ? EntitiesService.deleteEntity(session, fork.id, "skills", climb.id)
          : EntitiesService.updateEntity(session, fork.id, "skills", climb.id, {
              ...climbBody,
              name: "Mountaineering",
            });
      if (operation === "delete") {
        await expect(mutation).rejects.toThrow("Skill Focus feat in use");
        expect(await Entities.findOne<Feat>(db, { entityType: "feats", id: copy?.id ?? feat.id })).toBeDefined();
      } else {
        // A rename keeps the feat: the fork's copy of it takes the new name, and the pick reads that copy
        await mutation;
        await withRulesetScope(db, fork.id, async ({ rulesetData }) => {
          const renamed = Dnd35View.of(rulesetData).feats.find((f) => f.name === "Skill Focus: Mountaineering")!;
          expect(rulesetData.cow.resolve(feat.id)).toBe(renamed.id);
          if (copy) expect(renamed.id).toBe(copy.id);
        });
      }
      expect(await Entities.findOne<Feat>(db, { entityType: "feats", id: feat.id })).toEqual(feat);
    },
  );

  test.each(["delete and recreate", "rename and rename back"] as const)(
    "stays single after the fork's skill is %sd, and deleting the skill removes it",
    async (mode) => {
      const { session, fork, climb, climbBody, feat } = await seededForkWithClimb();
      const restored =
        mode === "delete and recreate"
          ? (await EntitiesService.deleteEntity(session, fork.id, "skills", climb.id),
            await EntitiesService.createEntity(session, fork.id, "skills", climbBody))
          : await EntitiesService.updateEntity(
              session,
              fork.id,
              "skills",
              (
                await EntitiesService.updateEntity(session, fork.id, "skills", climb.id, {
                  ...climbBody,
                  name: "Mountaineering",
                })
              ).id,
              climbBody,
            );
      expect(await featNames(fork.id, "Skill Focus: Climb")).toEqual(["Skill Focus: Climb"]);

      await EntitiesService.deleteEntity(session, fork.id, "skills", restored.id);
      expect(await featNames(fork.id, "Skill Focus: Climb")).toEqual([]);
      expect(await Entities.findOne<Feat>(db, { entityType: "feats", id: feat.id })).toEqual(feat);
    },
  );

  test("is removed by the id the rules the caller loaded have, and left out when they have none", async () => {
    const { fork, feat } = await seededForkWithClimb();
    await withRulesetScope(db, fork.id, async (scope) => {
      const skillFocus = new SkillFocusFeats(scope);
      const inUse = "Cannot remove a Skill Focus feat in use by a character in this ruleset";
      expect(skillFocus.remove("Climb")).toEqual([{ id: feat.id, inUse, type: "feats" }]);
      expect(skillFocus.remove("No generated feat")).toEqual([]);
    });
  });
});

describe("generated feats", () => {
  test.each([
    "Skill Focus",
    "Spell Focus",
    "Greater Spell Focus",
    "Weapon Focus",
    "Improved Critical",
    "Simple Weapon Proficiency",
    "Martial Weapon Proficiency",
    "Rapid Reload",
    "Favored Enemy",
    "Favored Enemy Specialization",
    "War Domain Weapon",
    // The extensions' families
    "Power Critical",
    "Deity's Weapon Focus",
    "Arcane Defense",
  ])("keep their %s names, inherited or copied into the fork", async (family) => {
    const { session, fork } = await forkWithExtensions();
    const feat = await withRulesetScope(db, fork.id, async ({ rulesetData }) =>
      Dnd35View.of(rulesetData).feats.find((row) => row.name.startsWith(`${family}: `))!,
    );
    await expect(
      EntitiesService.updateEntity(session, fork.id, "feats", feat.id, { name: "Renamed generated feat" }),
    ).rejects.toThrow("A generated feat keeps its name");
    expect(await EntitySnapshots.findOne(db, { rulesetId: fork.id, sourceEntityId: feat.id })).toBeUndefined();

    const local = await EntitiesService.updateEntity(session, fork.id, "feats", feat.id, {
      name: feat.name,
      description: "Customized description",
    });
    expect(local.description).toBe("Customized description");
    await expect(
      EntitiesService.updateEntity(session, fork.id, "feats", local.id, { name: "Another name" }),
    ).rejects.toThrow("A generated feat keeps its name");
    expect(await Entities.findOne<Feat>(db, { entityType: "feats", id: feat.id })).toMatchObject({
      name: feat.name,
      description: feat.description,
    });
  });

  test("keep their names when the fork generated them; other feats can be renamed", async () => {
    const { session, fork } = await seededFork();
    const climb = (await Entities.findOne<Skill>(db, {
      entityType: "skills",
      rulesetId: fork.rulesetId!,
      name: "Climb",
    }))!;
    await EntitiesService.createEntity(
      session,
      fork.id,
      "skills",
      skill(climb.links.keyAbility!, "New Skill", { [SKILL_IMPACTED_BY_WEIGHT]: false }),
    );
    const generated = await findFeat(fork.id, "Skill Focus: New Skill");
    await expect(
      EntitiesService.updateEntity(session, fork.id, "feats", generated.id, { name: "Specialist" }),
    ).rejects.toThrow("A generated feat keeps its name");

    const toughness = await findFeat(climb.rulesetId, "Toughness");
    expect(
      await EntitiesService.updateEntity(session, fork.id, "feats", toughness.id, { name: "Resilience" }),
    ).toMatchObject({
      name: "Resilience",
    });
  });

  test("include a feat made in place of one the fork deleted, which stands in for it", async () => {
    const { session, fork } = await seededFork();
    const longsword = await withRulesetScope(db, fork.id, async ({ rulesetData }) =>
      Dnd35View.of(rulesetData).feats.find((row) => row.name === "Weapon Focus: Longsword")!,
    );
    await EntitiesService.deleteEntity(session, fork.id, "feats", longsword.id);
    const made = await EntitiesService.createEntity(session, fork.id, "feats", {
      name: "Weapon Focus: Longsword",
      links: { listedIn: [{ toId: (await getSeedCtx()).aptMap["General"] }] },
    });
    expect(made.fields[FEAT_GENERATED]).toBe(true);
  });

  test("are the generators' feats, not those named like them", async () => {
    const { session, fork } = await forkWithExtensions();
    const own = await EntitiesService.createEntity(session, fork.id, "feats", {
      name: "Weapon Focus: Homebrew",
      links: { listedIn: [{ toId: (await getSeedCtx()).aptMap["General"] }] },
    });
    expect(
      await EntitiesService.updateEntity(session, fork.id, "feats", own.id, { name: "Homebrew Focus" }),
    ).toMatchObject({
      name: "Homebrew Focus",
    });
    // A class feature's option, written on its own
    const option = await withRulesetScope(db, fork.id, async ({ rulesetData }) =>
      Dnd35View.of(rulesetData).feats.find((row) => row.name.startsWith("Terrain Mastery: "))!,
    );
    expect(
      await EntitiesService.updateEntity(session, fork.id, "feats", option.id, { name: "Desert Mastery" }),
    ).toMatchObject({
      name: "Desert Mastery",
    });
  });

  test("follow a skill renamed again and again, one at a time, a local copy keeping its customizations", async () => {
    const { session, fork } = await seededFork();
    const climb = (await Entities.findOne<Skill>(db, {
      entityType: "skills",
      rulesetId: fork.rulesetId!,
      name: "Climb",
    }))!;
    const feat = await findFeat(climb.rulesetId, "Skill Focus: Climb");
    const local = await EntitiesService.updateEntity(session, fork.id, "feats", feat.id, {
      name: feat.name,
      description: "Local customization",
    });
    const [modifier] = await Modifiers.findMany(db, { sourceIds: [local.id], sourceType: "feats" });
    for (const [entityId, entityType] of [
      [local.id, "feats"],
      [modifier.id, "modifiers"],
    ]) {
      await Requirements.create(db, {
        entityId,
        entityType,
        level: "1",
        target: "identity.meta.level",
        operator: "greater_than_or_equal",
        value: "1",
        valueType: "number",
      });
    }
    await writeFieldValues("feats", local.id, [[FEAT_FAMILY, "Remove with feat"]]);

    const names = ["Mountaineering", "Scaling", "Climb"];
    for (const name of names) {
      await EntitiesService.updateEntity(session, fork.id, "skills", climb.id, skill(climb.links.keyAbility!, name));
      await withRulesetScope(db, fork.id, async ({ rulesetData }) => {
        const visible = Dnd35View.of(rulesetData).feats.filter((f) =>
          names.some((label) => f.name === `Skill Focus: ${label}`),
        );
        expect(
          visible.map((f) => [f.name, (rulesetData.modifiersBySource.get(f.id) ?? []).map((m) => m.target)]),
        ).toEqual([[`Skill Focus: ${name}`, [`skills.${name.toLowerCase()}.misc`]]]);
      });
    }
    // The fork's copy is the feat all along: renamed each time, its own customizations kept
    expect(await Entities.findOne<Feat>(db, { entityType: "feats", id: local.id })).toMatchObject({
      description: "Local customization",
      name: "Skill Focus: Climb",
    });
    expect(await Modifiers.findMany(db, { sourceIds: [local.id], sourceType: "feats" })).toHaveLength(1);
    expect(await Requirements.findMany(db, { entityIds: [local.id, modifier.id] })).toHaveLength(2);
    expect(await Entities.findOne<Feat>(db, { entityType: "feats", id: feat.id })).toEqual(feat);
  });

  test("of a weapon type outlive its last item", async () => {
    const { session, fork } = await seededFork();
    const weapon = await EntitiesService.createEntity(session, fork.id, "items", {
      name: "Unique Weapon",
      fields: { [ITEM_TYPE]: "Weapon" },
    });
    // A weapon type of its own, outside the catalog an item's fields offer
    await writeFieldValues("items", weapon.id, [[WEAPON_TYPE, "Unique Weapon"]]);
    RulesetViews.invalidate(fork.id);
    const [feat] = await Entities.create<Feat>(db, DND35_BASE_RULES, "feats", {
      rulesetId: fork.id,
      name: "Weapon Focus: Unique Weapon",
      description: "Group content",
    });
    await EntitiesService.deleteEntity(session, fork.id, "items", weapon.id);
    expect(await Entities.findOne<Feat>(db, { entityType: "feats", id: feat.id })).toMatchObject({
      name: feat.name,
      description: feat.description,
    });
  });
});
