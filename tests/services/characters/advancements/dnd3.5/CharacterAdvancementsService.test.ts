import { afterAll, describe, expect, test } from "bun:test";

import {
  DND35_COMPLETE_SCOUNDREL_NAME,
  DND35_COMPLETE_WARRIOR_NAME,
  DND35_DMG_NAME,
} from "@/content/dnd3.5/rulesetNames.ts";
import { addClassLevels, addFeats, addSkills, addSpells } from "@/database/seeders/dnd3.5/characters/seedCharacter.ts";
import type { AdvancementPlanRequest, StepOption, StepOptionGroup } from "@/engine/index.ts";
import type {
  Aptitude,
  Feat,
  Klass,
  KlassLevel,
  Race,
  RulesetAbility,
  Skill,
  Spell,
} from "@/engine/rulesets/dnd3.5/index.ts";
import DetailedCharacter from "@/engine/rulesets/dnd3.5/model/DetailedCharacter.ts";
import Dnd35View from "@/engine/rulesets/dnd3.5/view/Dnd35View.ts";
import { SEED_USER_ID } from "@/scripts/db/seeds/users.ts";
import { RulesetViews, withRulesetScope } from "@/server/cow/index.ts";
import { db } from "@/server/database/index.ts";
import { createTestPool } from "@/server/database/test.ts";
import { toJson } from "@/server/errors/index.ts";
import {
  CharacterAdvancements,
  Characters,
  Entities,
  Locks,
  Modifiers,
  Picks,
  Requirements,
} from "@/server/repositories/index.ts";
import { CharacterAdvancementsService, createAdvancement } from "@/server/services/characters/advancements/index.ts";
import { EntitiesService } from "@/server/services/rulesets/entities/index.ts";
import { RulesetExtensionsService } from "@/server/services/rulesets/extensions/index.ts";
import { RulesetsService } from "@/server/services/rulesets/index.ts";
import { TARGET_TYPES } from "@/shared/activityTargets.ts";
import type { Session } from "@/shared/relations.ts";
import { activityTypes } from "@/tests/support/activities.ts";
import { getPlanAnswer, getStepOptions, stepAnswerOf } from "@/tests/support/advancementPlans.ts";
import { measure, runWhileLocked } from "@/tests/support/database.ts";
import { buildAs, createTestCharacter } from "@/tests/support/dnd3.5/characters.ts";
import {
  addFighterLevels,
  createSeedCharacter,
  FIGHTER_LEVELS,
  levelUp,
  picks,
  SORCERER_1,
  WAR_CLERIC_1,
  WIZARD_1,
} from "@/tests/support/dnd3.5/levelFixtures.ts";
import {
  levelEditPlan,
  levelUpPlan,
  type PlannedClassLevel,
  type PlanPicks,
  savedPicksOf,
} from "@/tests/support/dnd3.5/levelPlans.ts";
import {
  addCharacterLevel,
  addOneLevel,
  findClassLevel,
  findPicks,
  increasesOf,
} from "@/tests/support/dnd3.5/levels.ts";
import { addClassSkills, addGrants, addListings, addLists } from "@/tests/support/dnd3.5/links.ts";
import { findFormValues, writeFieldValues } from "@/tests/support/ownerValues.ts";
import {
  copyEntity,
  createSeededTestRuleset,
  createSeededTestRulesetWithExtensions,
  createTestRuleset,
  invalidateSeededRuleset,
  subscribeTestRuleset,
} from "@/tests/support/rulesets.ts";
import { findSeededCharacter, findSeededRuleset, getSeedCtx, NIL_UUID, uniqueId } from "@/tests/support/seed.ts";
import { createTestUser, makeSession } from "@/tests/support/users.ts";
import { DND35_BASE_RULES } from "@/vocabulary/dnd3.5/baseRules.ts";
import {
  CHARACTER_ALIGNMENT,
  CHARACTER_XP,
  CLASS_HD,
  CLASS_LEVEL_BAB,
  CLASS_LEVEL_SKILL_POINTS,
  FEAT_FAMILY,
  FEAT_SELECTABLE,
  FEAT_STACKABLE,
  RACE_BASE_SPEED,
  RACE_SIZE,
} from "@/vocabulary/dnd3.5/fields/index.ts";

/** Where a pick step's picker opens: the advancement its pick lands on, and the tier or the group it lists. */
interface PickAt {
  advancement?: number;
  group?: string;
  search?: string;
  tier?: string;
}

/** A page of a step's options, its rows groups or not. */
type StepOptions = Awaited<ReturnType<typeof getStepOptions>>;

const lockPool = createTestPool();
const page = { limit: 500, page: 1 };
const session = makeSession();

/** An edit's plan of saved level `editedAdvancementId`: its hit points, its ability increases and its picks. */
function editPlan(
  editedAdvancementId: string,
  level: Parameters<typeof levelEditPlan>[0],
  picked: PlanPicks = {},
): AdvancementPlanRequest {
  return { ...levelEditPlan(level, picked), editedAdvancementId };
}

function names(rows: { name: string }[]) {
  return rows.map((r) => r.name);
}

/** A plan's level of class `classId` at `level`, at the least hit points: a plan's answer and its pickers don't read them. */
function planned(classId: string, level: number, abilityIncreases: PlannedClassLevel["abilityIncreases"] = []) {
  return { abilityIncreases, hp: 1, classId, level };
}

function pool(pools: Record<string, { allowed: number; available: number; name: string }>, name: string) {
  return Object.values(pools).find((p) => p.name === name);
}

/** A page of options, its rows groups (`grouped`) or not: refused when they're the other's. */
function rowsOf<G extends boolean>(options: StepOptions, grouped: G) {
  if (options.grouped !== grouped) throw new Error(`The options are grouped: ${options.grouped}, not ${grouped}`);
  return options.items as (G extends true ? StepOptionGroup : StepOption)[];
}

function skillPoints(ctx: Awaited<ReturnType<typeof getSeedCtx>>, points: Record<string, number>) {
  return picks(ctx, { skills: points }).skills;
}

/** What the API answers a call's refusal with, its envelope and status: the server's error, or a ruleset's refusal. */
async function answerTo(call: () => Promise<unknown>) {
  const error = await call().then(
    () => undefined,
    (thrown: Error) => thrown,
  );
  if (!error) throw new Error("The call wasn't refused");
  const [body, status] = toJson(error);
  return { body, status };
}

/** The classes the plan can take next, searched. */
async function classOptions(as: Session, characterId: string, plan: AdvancementPlanRequest, search?: string) {
  return rowsOf(await getStepOptions(as, characterId, "class-plan", plan, {}, { ...page, search }), false);
}

/** A feat family's members (`group`) in a pool, over the plan, where `at` says. */
async function familyFeats(
  as: Session,
  characterId: string,
  plan: AdvancementPlanRequest,
  pool: string,
  group: string,
  { advancement, search }: Omit<PickAt, "group" | "tier"> = {},
) {
  return rowsOf(
    await getStepOptions(as, characterId, "feats", plan, { advancement, group, pool }, { ...page, search }),
    false,
  );
}

/** A feat pool's options over the plan, where `at` says, searched: its families grouped, a row each. */
async function featGroups(
  as: Session,
  characterId: string,
  plan: AdvancementPlanRequest,
  pool: string,
  { advancement, search }: Omit<PickAt, "group" | "tier"> = {},
) {
  return rowsOf(await getStepOptions(as, characterId, "feats", plan, { advancement, pool }, { ...page, search }), true);
}

/**
 * The Blackguard (Dungeon Master's Guide) needs BAB 6, 5 ranks of Hide, 2 of Knowledge (Religion), Power Attack, Cleave
 * and Improved Sunder. Each case leaves one out of the character and supplies it as a pending pick.
 */
async function setupCandidate(missing: { bab?: boolean; feat?: string; skill?: string }) {
  const ctx = await getSeedCtx();
  const fork = await RulesetsService.forkRuleset(session, ctx.rulesetId, {
    name: `Blackguard Fork ${uniqueId()}`,
    private: false,
  });
  const dmg = await findSeededRuleset(DND35_DMG_NAME);
  await RulesetExtensionsService.subscribeExtension(session, fork.id, [dmg.id]);
  const blackguard = (await Entities.findOne<Klass>(db, {
    entityType: "classes",
    name: "Blackguard",
    rulesetId: dmg.id,
  }))!;

  const characterId = await createSeedCharacter(ctx, "fighter", {
    fields: { [CHARACTER_ALIGNMENT]: "Chaotic Evil", [CHARACTER_XP]: 36000 },
    rulesetId: fork.id,
  });
  const fighterLevels = missing.bab ? [1, 2, 3, 4, 5] : [1, 2, 3, 4, 5, 6];
  const levelIds = await addClassLevels(
    db,
    ctx,
    characterId,
    "Fighter",
    fighterLevels,
    fighterLevels.map(() => 10),
  );
  // Both skills are cross-class for a fighter: 2 points a rank.
  const skills = [
    { skillName: "Hide", rank: 10 },
    { skillName: "Knowledge (Religion)", rank: 4 },
  ].filter((s) => s.skillName !== missing.skill);
  await addSkills(
    db,
    ctx,
    levelIds,
    skills.map((s) => ({ ...s, levelIndex: 0 })),
  );
  const feats = [
    { levelIndex: 0, aptitude: "General", featName: "Power Attack" },
    { levelIndex: 0, aptitude: "Fighter Bonus Feat", featName: "Improved Sunder" },
    { levelIndex: 1, aptitude: "Fighter Bonus Feat", featName: "Cleave" },
  ].filter((f) => f.featName !== missing.feat);
  await addFeats(db, ctx, levelIds, feats);

  // The plan's levels, in order, and its picks so far
  const eligible = async (levels: PlannedClassLevel[] = [], picked: PlanPicks = {}) =>
    (await classOptions(session, characterId, levelUpPlan(levels, picked))).find((k) => k.id === blackguard.id)!
      .eligible;
  const classLevel = (klass: string, level: number) => planned(ctx.classMap.pc[klass], level);
  return { ctx, eligible, classLevel };
}

/** A dwarf with a barbarian level, then fighter levels, made in that order. */
async function setupMulticlass(fighterLevels: number) {
  const ctx = await getSeedCtx();
  const characterId = await createSeedCharacter(ctx, "dwarf", { fields: { [CHARACTER_XP]: 9000 } });
  const levelIds = [(await addClassLevels(db, ctx, characterId, "Barbarian", [1], [12]))[0]];
  for (let level = 1; level <= fighterLevels; level++)
    levelIds.push((await addClassLevels(db, ctx, characterId, "Fighter", [level], [8]))[0]);
  return { ctx, characterId, levelIds };
}

/**
 * A small ruleset of a new user's, with a class of five levels, three skills,
 * feats (Power Attack, Weapon Focus which stacks, Dodge) and spells each in an
 * aptitude of their own; and a character of the user's on it. With `fork`,
 * the content is another user's and the character is on the user's fork of it.
 */
async function setupRuleset({ fork = false } = {}) {
  const { user, session } = await createTestUser();
  const { user: author } = await createTestUser();
  const owner = fork ? author : user;
  const parent = await createTestRuleset(owner.id, { status: "Published" });
  const characterRuleset = fork ? await createTestRuleset(user.id, { rulesetId: parent.id }) : parent;
  const rulesetId = parent.id;

  const [race] = await Entities.create<Race>(db, DND35_BASE_RULES, "races", {
    name: "Test Race",
    rulesetId,
    fields: { [RACE_SIZE]: "Medium", [RACE_BASE_SPEED]: 30 },
  });
  const [klass] = await Entities.create<Klass>(db, DND35_BASE_RULES, "classes", {
    name: "Test Class",
    rulesetId,
    fields: { [CLASS_HD]: 8 },
  });
  const classLevels = [];
  for (let level = 1; level <= 5; level++) {
    const [classLevel] = await Entities.create<KlassLevel>(db, DND35_BASE_RULES, "class-levels", {
      ownerId: klass.id,
      position: level,
    });
    await writeFieldValues("class-levels", classLevel.id, [
      [CLASS_LEVEL_BAB, level],
      [CLASS_LEVEL_SKILL_POINTS, 2 + Math.floor(level / 2)],
    ]);
    classLevels.push(classLevel);
  }
  const [generalAptitude] = await Entities.create<Aptitude>(db, DND35_BASE_RULES, "aptitudes", {
    name: "general",
    rulesetId,
  });
  const [[featAptitude], [spellAptitude]] = [
    await Entities.create<Aptitude>(db, DND35_BASE_RULES, "aptitudes", { name: "Feat Aptitude", rulesetId }),
    await Entities.create<Aptitude>(db, DND35_BASE_RULES, "aptitudes", { name: "Spell Aptitude", rulesetId }),
  ];
  const abilities = await Entities.createMany<RulesetAbility>(
    db,
    DND35_BASE_RULES,
    "abilities",
    ["Charisma", "Dexterity", "Intelligence"].map((name) => ({ name, description: name, rulesetId })),
  );
  const skillList = await Entities.createMany<Skill>(
    db,
    DND35_BASE_RULES,
    "skills",
    [
      ["Diplomacy", 0],
      ["Stealth", 1],
      ["Knowledge (Arcana)", 2],
    ].map(([name, ability]) => ({
      name: name as string,
      rulesetId,
      links: { keyAbility: abilities[ability as number].id },
    })),
  );
  const featList = await Entities.createMany<Feat>(db, DND35_BASE_RULES, "feats", [
    { name: "Power Attack", rulesetId, fields: { [FEAT_STACKABLE]: false } },
    { name: "Weapon Focus", rulesetId, fields: { [FEAT_STACKABLE]: true } },
    { name: "Dodge", rulesetId, fields: { [FEAT_STACKABLE]: false } },
  ]);
  const spellList = await Entities.createMany<Spell>(
    db,
    DND35_BASE_RULES,
    "spells",
    ["Sneak Attack", "Rage", "Uncanny Dodge"].map((name) => ({ name, rulesetId })),
  );
  await addListings(
    db,
    "feats",
    featList.map((f) => ({ fromId: f.id, toId: featAptitude.id })),
  );
  await addListings(
    db,
    "spells",
    spellList.map((p) => ({ fromId: p.id, toId: spellAptitude.id })),
  );

  const character = await createTestCharacter(user.id, { rulesetId: characterRuleset.id, links: { race: race.id } });
  const byName = <T extends { name: string }>(rows: T[]) => Object.fromEntries(rows.map((r) => [r.name, r]));
  return {
    user,
    session,
    parent,
    ruleset: characterRuleset,
    character,
    race,
    klass,
    classLevels,
    featAptitude,
    generalAptitude,
    spellAptitude,
    abilities,
    skills: byName(skillList),
    feats: byName(featList),
    spells: byName(spellList),
  };
}

/** The Wizard Spells a wizard's level `level` offers, at any spell level, with the feats the plan picks. */
async function spellNames(characterId: string, level: number, feats: PlanPicks["feats"] = {}) {
  const ctx = await getSeedCtx();
  const plan = levelUpPlan([planned(ctx.classMap.pc["Wizard"], level)], { feats });
  return names(await spellOptions(session, characterId, plan, ctx.aptMap["Wizard Spells"]));
}

/** A spell pool's options over the plan, where `at` says: at a tier (a spell level), or at any. */
async function spellOptions(
  as: Session,
  characterId: string,
  plan: AdvancementPlanRequest,
  pool: string,
  { advancement, search, tier }: Omit<PickAt, "group"> = {},
) {
  return rowsOf(
    await getStepOptions(as, characterId, "spells", plan, { advancement, pool, tier }, { ...page, search }),
    false,
  );
}

afterAll(() => lockPool.end());

describe("LevelsService", () => {
  test("refuses a missing character, another user's, a missing class level, and removing from a character without levels", async () => {
    const { session, character, klass, featAptitude, spellAptitude } = await setupRuleset();
    const { session: other } = await createTestUser();
    const first = levelUpPlan([planned(klass.id, 1)]);
    // The class has five levels: a plan taking it six times numbers the sixth past its last
    const past = levelUpPlan(Array.from({ length: 6 }, (_, i) => planned(klass.id, i + 1)));
    const notFound = [
      () => getStepOptions(session, NIL_UUID, "class-plan", { steps: {} }),
      () => getStepOptions(other, character.id, "class-plan", { steps: {} }),
      () => getPlanAnswer(session, NIL_UUID, first),
      () => getPlanAnswer(other, character.id, first),
      () => getPlanAnswer(session, character.id, past),
      () => getPlanAnswer(session, character.id, editPlan(NIL_UUID, { hp: 8 })),
      () => CharacterAdvancementsService.getAdvancementPlan(session, character.id, NIL_UUID),
      () => getStepOptions(session, NIL_UUID, "feats", first, { pool: featAptitude.id }),
      () => getStepOptions(session, character.id, "feats", past, { pool: featAptitude.id }),
      () => getStepOptions(session, NIL_UUID, "spells", first, { pool: spellAptitude.id }),
      () => getStepOptions(session, character.id, "spells", past, { pool: spellAptitude.id }),
      () => addOneLevel(session, NIL_UUID, klass.id, 1, 8, null, {}, {}, {}),
      () => CharacterAdvancementsService.addAdvancements(session, character.id, past),
      () => CharacterAdvancementsService.removeAdvancement(session, NIL_UUID),
      () => CharacterAdvancementsService.removeAdvancement(other, character.id),
      () => CharacterAdvancementsService.removeAdvancement(session, character.id),
    ];
    // One at a time: the test's transaction has a single connection.
    for (const call of notFound) expect((await answerTo(call)).status).toBe(404);
    // A class or a class level the ruleset lacks named in its rules' word, after the level it's about when it's planned
    const messageOf = async (call: () => Promise<unknown>) => (await answerTo(call)).body.message;
    // A level past its class's last names the class and the level it hasn't
    expect(await messageOf(() => getPlanAnswer(session, character.id, past))).toBe(
      "Level 6: Class level not found (Test Class has no Level 6)",
    );
    expect(await messageOf(() => getStepOptions(session, character.id, "feats", past, { pool: featAptitude.id }))).toBe(
      "Class level not found",
    );
    expect(await messageOf(() => getPlanAnswer(session, character.id, levelUpPlan([planned(NIL_UUID, 1)])))).toBe(
      "Level 1: Class does not belong to the character's ruleset",
    );
  });

  describe("classes a character can take", () => {
    test("lists each with its next level and whether the character qualifies", async () => {
      const ctx = await getSeedCtx();
      const characterId = await createSeedCharacter(ctx, "fighter", { fields: { [CHARACTER_XP]: 1000 } });
      // Each class's next levels, its first three of the twenty it takes in turn
      const classes = async () =>
        (await classOptions(session, characterId, { steps: {} })).map(({ eligible, id, track }) => ({
          eligible,
          id,
          next: track?.positions.slice(0, 3),
        }));
      expect(
        (await classes()).filter((k) => [ctx.classMap.pc["Fighter"], ctx.classMap.pc["Rogue"]].includes(k.id)),
      ).toMatchObject([
        { next: [1, 2, 3], eligible: true },
        { next: [1, 2, 3], eligible: true },
      ]);

      await addFighterLevels(session, ctx, characterId, 1);
      expect((await classes()).find((k) => k.id === ctx.classMap.pc["Fighter"])).toMatchObject({
        next: [2, 3, 4],
        eligible: true,
      });
    });

    test("pages its own classes first, by its next level in them, a class its fork copied too", async () => {
      // Editing an inherited class in a fork copies it there: the character's levels still name the source's, which the
      // engine reads as the copy's (#242)
      const ctx = await getSeedCtx();
      const fork = await createSeededTestRuleset(SEED_USER_ID);
      const characterId = await createSeedCharacter(ctx, "fighter", {
        rulesetId: fork.id,
        fields: { [CHARACTER_XP]: 10000 },
      });
      await addClassLevels(db, ctx, characterId, "Wizard", [1, 2], [4, 4]);
      const wizard = ctx.classMap.pc["Wizard"];
      await EntitiesService.updateEntity(session, fork.id, "classes", wizard, { name: "Wizard", description: "Ours" });

      const firstPage = rowsOf(
        await getStepOptions(session, characterId, "class-plan", { steps: {} }, {}, { limit: 3, page: 1 }),
        false,
      );
      expect({ name: firstPage[0].name, next: firstPage[0].track?.positions[0] }).toEqual({ name: "Wizard", next: 3 });
      expect(firstPage[0].id).not.toBe(wizard);
    });

    test("pages the classes as it orders them, searched or not, a class whose first level a gap left among the others", async () => {
      const ctx = await getSeedCtx();
      const pagesOf = async (characterId: string, search?: string) => {
        const names: string[][] = [];
        for (let pageNumber = 1; pageNumber <= 4; pageNumber++) {
          const options = await getStepOptions(
            session,
            characterId,
            "class-plan",
            { steps: {} },
            {},
            {
              limit: 3,
              page: pageNumber,
              search,
            },
          );
          names.push(rowsOf(options, false).map((option) => option.name));
        }
        return names.flat().filter(Boolean);
      };
      const byName = (names: string[]) => names.toSorted((a, b) => a.localeCompare(b));

      // A new character's, and one with a lone Fighter 3, whose next Fighter level is its first: by name
      const fresh = await createSeedCharacter(ctx, "fighter", { fields: { [CHARACTER_XP]: 10000 } });
      const gap = await createSeedCharacter(ctx, "fighter", { fields: { [CHARACTER_XP]: 10000 } });
      await addClassLevels(db, ctx, gap, "Fighter", [3], [10]);
      for (const characterId of [fresh, gap]) {
        const searched = await pagesOf(characterId, "ar");
        expect(searched).toEqual(byName(searched));
        const all = await pagesOf(characterId);
        expect(all).toEqual(byName(all));
      }
    });

    test("counts any feat of a family a class requires, and only those", async () => {
      const ctx = await getSeedCtx();
      const fork = await createSeededTestRuleset(SEED_USER_ID);
      const [klass] = await Entities.create<Klass>(db, DND35_BASE_RULES, "classes", {
        name: `Kensai ${uniqueId()}`,
        rulesetId: fork.id,
        fields: { [CLASS_HD]: 10 },
      });
      const [level] = await Entities.create<KlassLevel>(db, DND35_BASE_RULES, "class-levels", {
        ownerId: klass.id,
        position: 1,
      });
      await Requirements.create(db, {
        entityId: level.id,
        entityType: "class-levels",
        level: "1",
        target: "feats.weaponfocus.*.possessed",
        operator: "equal",
        value: "true",
        valueType: "boolean",
      });
      const eligibleWith = async (featName: string) => {
        const characterId = await createSeedCharacter(ctx, "fighter", {
          rulesetId: fork.id,
          fields: { [CHARACTER_XP]: 1000 },
        });
        const levelIds = await addClassLevels(db, ctx, characterId, "Fighter", [1], [10]);
        await addFeats(db, ctx, levelIds, [{ levelIndex: 0, aptitude: "Fighter Bonus Feat", featName }]);
        const items = await classOptions(session, characterId, { steps: {} });
        return items.find((k) => k.id === klass.id)?.eligible;
      };

      expect(await eligibleWith("Weapon Focus: Longsword")).toBe(true);
      expect(await eligibleWith("Power Attack")).toBe(false);
    });

    test("checks a class's own requirements with its next level's, in the list and on saving", async () => {
      const ctx = await getSeedCtx();
      const fork = await createSeededTestRuleset(SEED_USER_ID);
      const [klass] = await Entities.create<Klass>(db, DND35_BASE_RULES, "classes", {
        name: `Duelist ${uniqueId()}`,
        rulesetId: fork.id,
        fields: { [CLASS_HD]: 10 },
      });
      const [level] = await Entities.create<KlassLevel>(db, DND35_BASE_RULES, "class-levels", {
        ownerId: klass.id,
        position: 1,
      });
      // The class requires Power Attack, its first level a base attack bonus of +1, which a fighter 1 has
      for (const [entityId, entityType, target, operator, value, valueType] of [
        [klass.id, "classes", "feats.powerattack.possessed", "equal", "true", "boolean"],
        [level.id, "class-levels", "combat.bab", "greater_than_or_equal", "1", "number"],
      ])
        await Requirements.create(db, { entityId, entityType, level: "1", target, operator, value, valueType });

      const fighterWith = async (featName: string) => {
        const characterId = await createSeedCharacter(ctx, "fighter", {
          rulesetId: fork.id,
          fields: { [CHARACTER_XP]: 1000 },
        });
        const levelIds = await addClassLevels(db, ctx, characterId, "Fighter", [1], [10]);
        await addFeats(db, ctx, levelIds, [{ levelIndex: 0, aptitude: "Fighter Bonus Feat", featName }]);
        return characterId;
      };
      const eligible = async (characterId: string) =>
        (await classOptions(session, characterId, { steps: {} })).find((k) => k.id === klass.id)?.eligible;
      const saving = (characterId: string) =>
        addOneLevel(session, characterId, klass.id, 1, 8, null).then(
          () => "saved",
          (error: Error) => error.message,
        );

      const withPowerAttack = await fighterWith("Power Attack");
      const withWeaponFocus = await fighterWith("Weapon Focus: Longsword");
      expect(await eligible(withPowerAttack)).toBe(true);
      expect(await eligible(withWeaponFocus)).toBe(false);
      expect(await saving(withPowerAttack)).not.toContain("(Class)");
      expect(await saving(withWeaponFocus)).toContain(`Unmet prerequisite on ${klass.name} (Class)`);
    });

    describe("counts the levels, feats and skill ranks being added toward a prestige class", () => {
      test("a pending level brings the BAB", async () => {
        const { eligible, classLevel } = await setupCandidate({ bab: true });
        expect(await eligible()).toBe(false);
        expect(await eligible([classLevel("Fighter", 6)])).toBe(true);
      });

      test("a pending feat pick brings the missing feat", async () => {
        const { ctx, eligible } = await setupCandidate({ feat: "Cleave" });
        expect(await eligible()).toBe(false);
        expect(await eligible([], { feats: { [ctx.aptMap["General"]]: [ctx.featMap["Cleave"]] } })).toBe(true);
      });

      test("pending skill points bring the missing skill, spent over the planned levels as the save spends them", async () => {
        const { ctx, eligible, classLevel } = await setupCandidate({ skill: "Hide" });
        const hide = { skills: { [ctx.skillMap["Hide"]]: 5 } };
        expect(await eligible()).toBe(false);
        // A rogue level takes them as a class skill's, a rank a point, wherever the plan puts it
        expect(await eligible([classLevel("Fighter", 7), classLevel("Rogue", 1)], hide)).toBe(true);
        // A fighter level alone takes as many as its points allow, at two a rank
        expect(await eligible([classLevel("Fighter", 7)], hide)).toBe(false);
      });
    });
  });

  test("offers an ability increase every fourth character level, picked as the save checks it", async () => {
    const { session, character, klass, classLevels, abilities } = await setupRuleset();
    await addCharacterLevel(character.id, classLevels[0].id);
    await addCharacterLevel(character.id, classLevels[1].id);
    const abilityStep = async (level: number, abilityIncreases: PlannedClassLevel["abilityIncreases"] = []) =>
      stepAnswerOf(
        await getPlanAnswer(session, character.id, levelUpPlan([planned(klass.id, level, abilityIncreases)])),
        "abilities",
        "choose",
      );
    // Nothing to pick at a level that takes none
    expect(await abilityStep(3)).toEqual({
      mechanic: "choose",
      advancements: [],
      amount: 1,
      chosen: true,
      options: expect.any(Array),
    });

    await addCharacterLevel(character.id, classLevels[2].id);
    const fourth = await abilityStep(4);
    expect(fourth).toMatchObject({ advancements: [0], amount: 1, chosen: false, options: expect.any(Array) });
    // One at a time: the test's transaction has a single connection
    const picked = [];
    for (const amounts of [[1], [2], [1, 1]]) {
      const abilityIncreases = amounts.map((amount, i) => ({ entityId: abilities[i].id, amount }));
      picked.push((await abilityStep(4, abilityIncreases)).chosen);
    }
    // One ability raised by 1, as 3.5's fourth level takes, and the save checks
    expect(picked).toEqual([true, false, false]);
  });

  describe("skill slots", () => {
    test("list the ruleset's skills with the class's marked and the character's current ranks", async () => {
      const { session, character, klass, classLevels, skills } = await setupRuleset();
      await addClassSkills(db, klass.id, [skills["Diplomacy"].id]);
      const level = await createAdvancement(db, DND35_BASE_RULES, character.id, {
        entryId: classLevels[0].id,
        picks: [{ step: "hp", amount: 8 }],
      });
      await Picks.createMany(db, DND35_BASE_RULES, [
        { advancementId: level.id, step: "skills", entityId: skills["Diplomacy"].id, amount: 1 },
      ]);

      const answer = await getPlanAnswer(session, character.id, levelUpPlan([planned(klass.id, 2)]));
      // The character's second level
      expect(answer.advancements).toMatchObject([{ position: 2, track: { id: klass.id } }]);
      const slots = stepAnswerOf(answer, "skills", "spend");
      expect(slots.budget).toBeGreaterThan(0);
      expect(
        slots.rows
          .map(({ name, favored, current }) => ({ name, favored, current }))
          .sort((a, b) => a.name.localeCompare(b.name)),
      ).toEqual([
        { name: "Diplomacy", favored: true, current: 1 },
        { name: "Knowledge (Arcana)", favored: false, current: 0 },
        { name: "Stealth", favored: false, current: 0 },
      ]);
    });

    test("add the skill points an intelligence increase earns back to earlier levels, and not those of a misc bonus", async () => {
      const ctx = await getSeedCtx();
      // INT 13: (2 + 1 + 1) = 4 points a level. Levels 1 to 3 spent 16 + 4 + 4 = 24.
      const characterId = await createSeedCharacter(ctx, "fighter", {
        abilities: { Intelligence: 13 },
        fields: { [CHARACTER_XP]: 6000 },
      });
      await addFighterLevels(session, ctx, characterId, 3);
      const budget = async (abilityId?: string) =>
        stepAnswerOf(
          await getPlanAnswer(
            session,
            characterId,
            levelUpPlan([planned(ctx.classMap.pc["Fighter"], 4, increasesOf(abilityId))]),
          ),
          "skills",
          "spend",
        ).budget;

      expect(await budget()).toBe(4);
      // INT 14 makes it 5 a level: 20 + 5 + 5 + 5 = 35, less the 24 spent.
      expect(await budget(ctx.abilityMap["Intelligence"])).toBe(11);

      // A misc bonus to intelligence raises the score, not the skill points.
      await Modifiers.create(db, {
        sourceId: ctx.featMap["Power Attack"],
        sourceType: "feats",
        target: "abilities.intelligence.misc",
        value: "2",
        valueType: "number",
        operator: "add",
      });
      invalidateSeededRuleset(ctx.rulesetId);
      expect(await budget()).toBe(4);
    });

    test("mark a class's skills on a fork of the seeded ruleset", async () => {
      const ctx = await getSeedCtx();
      const fork = await createTestRuleset(SEED_USER_ID, {
        rulesetId: ctx.rulesetId,
      });
      const characterId = await createSeedCharacter(ctx, "cleric", { rulesetId: fork.id });

      const { rows } = stepAnswerOf(
        await getPlanAnswer(session, characterId, levelUpPlan([planned(ctx.classMap.pc["Cleric"], 1)])),
        "skills",
        "spend",
      );
      const favored = (name: string) => rows.find((s) => s.name === name)!.favored;
      expect(favored("Heal")).toBe(true);
      expect(favored("Diplomacy")).toBe(true);
      expect(favored("Hide")).toBe(false);
    });

    test("list an inherited ruleset's skills, a class skill's subtypes counting as class skills", async () => {
      const { parent, session, character, klass, abilities } = await setupRuleset({ fork: true });
      const intelligence = abilities.find((a) => a.name === "Intelligence")!;
      const [[craft]] = [
        await Entities.create<Skill>(db, DND35_BASE_RULES, "skills", {
          name: "Craft",
          rulesetId: parent.id,
          links: { keyAbility: intelligence.id },
        }),
        await Entities.create<Skill>(db, DND35_BASE_RULES, "skills", {
          name: "Craft (Alchemy)",
          rulesetId: parent.id,
          links: { keyAbility: intelligence.id },
        }),
      ];
      await addClassSkills(db, klass.id, [craft.id]);

      const { rows } = stepAnswerOf(
        await getPlanAnswer(session, character.id, levelUpPlan([planned(klass.id, 1)])),
        "skills",
        "spend",
      );
      expect(
        rows
          .filter((s) => s.favored)
          .map((s) => s.name)
          .sort(),
      ).toEqual(["Craft", "Craft (Alchemy)"]);
      expect(names(rows).sort()).toEqual(["Craft", "Craft (Alchemy)", "Diplomacy", "Knowledge (Arcana)", "Stealth"]);
    });
  });

  describe("feat slots and the feats of a pool", () => {
    test("list a class level's granted feats, and leave them out of the picks unless they stack", async () => {
      const { session, character, klass, classLevels, featAptitude, feats } = await setupRuleset();
      await addGrants(db, classLevels[0].id, "feats", [
        { toId: feats["Power Attack"].id, viaId: featAptitude.id, free: true },
      ]);

      const plan = levelUpPlan([planned(klass.id, 1)]);
      expect(stepAnswerOf(await getPlanAnswer(session, character.id, plan), "feats", "pick").granted).toMatchObject([
        { id: feats["Power Attack"].id },
      ]);
      const available = await featGroups(session, character.id, plan, featAptitude.id);
      expect(names(available).sort()).toEqual(["Dodge", "Weapon Focus"]);
      // Picking the granted feat anyway is refused.
      await expect(
        addOneLevel(
          session,
          character.id,
          klass.id,
          1,
          8,
          null,
          {},
          { [featAptitude.id]: [feats["Power Attack"].id] },
          {},
        ),
      ).rejects.toThrow('Non-stackable feat "Power Attack" is already on this character');
    });

    test("count the feats a level grants, free or not, toward the prerequisites of the feats it picks", async () => {
      const { session, character, klass, classLevels, featAptitude, generalAptitude, feats, skills } =
        await setupRuleset();
      await addGrants(db, classLevels[0].id, "feats", [
        { toId: feats["Power Attack"].id, viaId: featAptitude.id, free: false },
      ]);
      await addLists(db, "feats", feats["Dodge"].id, [{ toId: generalAptitude.id }]);
      await Requirements.create(db, {
        entityId: feats["Dodge"].id,
        entityType: "feats",
        level: "1",
        target: "feats.powerattack.possessed",
        operator: "equal",
        value: "true",
        valueType: "boolean",
      });

      // Its 8 skill points on two cross-class skills, its general feat on Dodge, which takes Power Attack
      const points = { [skills["Diplomacy"].id]: 4, [skills["Stealth"].id]: 4 };
      const pick = { [generalAptitude.id]: [feats["Dodge"].id] };
      expect(await addOneLevel(session, character.id, klass.id, 1, 8, null, points, pick, {})).toBeDefined();
    });

    test("refuse a feat an earlier level grants once the fork copies the class, and leave it out of the picks", async () => {
      // Editing an inherited class in a fork copies it there (copy-on-write): the character's levels then read the
      // copy's, whose grants a lookup by the levels' stored class levels never reached
      const { session, ruleset, character, klass, classLevels, featAptitude, feats } = await setupRuleset({
        fork: true,
      });
      await addGrants(db, classLevels[0].id, "feats", [
        { toId: feats["Power Attack"].id, viaId: featAptitude.id, free: true },
      ]);
      await addOneLevel(session, character.id, klass.id, 1, 8, null, {}, {}, {}, true);
      await EntitiesService.updateEntity(session, ruleset.id, "classes", klass.id, {
        name: "Test Class",
        description: "Ours",
      });
      const copy = (await Entities.findOne<Klass>(db, {
        entityType: "classes",
        name: "Test Class",
        rulesetId: ruleset.id,
      }))!;

      const available = await featGroups(session, character.id, levelUpPlan([planned(copy.id, 2)]), featAptitude.id);
      expect(names(available)).not.toContain("Power Attack");
      await expect(
        addOneLevel(
          session,
          character.id,
          copy.id,
          2,
          8,
          null,
          {},
          { [featAptitude.id]: [feats["Power Attack"].id] },
          {},
          true,
        ),
      ).rejects.toThrow('Non-stackable feat "Power Attack" is already on this character');
    });

    test("leave out and refuse a feat the character has once the fork copies it", async () => {
      // Editing an inherited feat in a fork copies it there: the copy stands for the feat a level picked or was granted
      const { session, ruleset, character, klass, classLevels, featAptitude, feats } = await setupRuleset({
        fork: true,
      });
      await addGrants(db, classLevels[0].id, "feats", [
        { toId: feats["Power Attack"].id, viaId: featAptitude.id, free: true },
      ]);
      await addCharacterLevel(character.id, classLevels[0].id, {
        feats: { [featAptitude.id]: [feats["Dodge"].id] },
      });
      const copies = [];
      for (const name of ["Dodge", "Power Attack"]) {
        copies.push(
          await EntitiesService.updateEntity(session, ruleset.id, "feats", feats[name].id, {
            name,
            description: "Ours",
          }),
        );
      }

      const available = await featGroups(session, character.id, levelUpPlan([planned(klass.id, 2)]), featAptitude.id);
      expect(names(available)).toEqual(["Weapon Focus"]);
      for (const copy of copies) {
        await expect(
          addOneLevel(session, character.id, klass.id, 2, 8, null, {}, { [featAptitude.id]: [copy.id] }, {}, true),
        ).rejects.toThrow(`Non-stackable feat "${copy.name}" is already on this character`);
      }
    });

    test("hold a granted feat that doesn't stack once, picked or granted before, and one that stacks each time", async () => {
      const { character, classLevels, featAptitude, feats } = await setupRuleset();
      const granted = ["Dodge", "Power Attack", "Weapon Focus"];
      for (const classLevel of classLevels.slice(0, 2)) {
        const grants = granted.map((name) => ({ toId: feats[name].id, viaId: featAptitude.id, free: true }));
        await addGrants(db, classLevel.id, "feats", grants);
      }
      await addCharacterLevel(character.id, classLevels[0].id, { feats: { [featAptitude.id]: [feats["Dodge"].id] } });
      await addCharacterLevel(character.id, classLevels[1].id);
      const detailed = await buildAs(DetailedCharacter, (await Characters.findOne(db, { id: character.id }))!);
      const held = detailed.getHeldFeats();

      // Dodge picked, then granted at both levels; Power Attack granted at both; Weapon Focus stacks
      expect(granted.map((name) => held.filter(({ entity }) => entity.id === feats[name].id).length)).toEqual([
        1, 1, 2,
      ]);
      // The grant kept is the first level's: the feat keeps its level
      const powerAttack = held.find(({ entity }) => entity.id === feats["Power Attack"].id);
      expect(powerAttack?.classLevelId).toBe(classLevels[0].id);
    });

    test("stop granting a feat the fork deletes", async () => {
      // Deleting an inherited feat in a fork copies it there and deletes the copy: the fork no longer has the feat
      const { session, ruleset, character, classLevels, featAptitude, feats } = await setupRuleset({ fork: true });
      await addGrants(db, classLevels[0].id, "feats", [
        { toId: feats["Power Attack"].id, viaId: featAptitude.id, free: true },
      ]);
      await addCharacterLevel(character.id, classLevels[0].id);
      const held = async () => {
        const detailedCharacter = await buildAs(
          DetailedCharacter,
          (await Characters.findOne(db, { id: character.id }))!,
        );
        return detailedCharacter
          .getHeldFeats()
          .filter(({ entity }) => !entity.fields[FEAT_STACKABLE])
          .map(({ entity }) => entity.id);
      };
      expect(await held()).toEqual([feats["Power Attack"].id]);

      await EntitiesService.deleteEntity(session, ruleset.id, "feats", feats["Power Attack"].id);
      expect(await held()).toEqual([]);
    });

    test("leave out a feat the character has, unless it stacks, and those that can't be picked", async () => {
      const { session: owner, character, klass, classLevels, featAptitude, feats } = await setupRuleset();
      const [classFeature] = await Entities.create<Feat>(db, DND35_BASE_RULES, "feats", {
        name: "Class Feature",
        rulesetId: klass.rulesetId,
        fields: { [FEAT_SELECTABLE]: false },
      });
      await addLists(db, "feats", classFeature.id, [{ toId: featAptitude.id }]);
      await addCharacterLevel(character.id, classLevels[0].id, {
        feats: { [featAptitude.id]: [feats["Power Attack"].id, feats["Weapon Focus"].id] },
      });

      const available = await featGroups(owner, character.id, levelUpPlan([planned(klass.id, 2)]), featAptitude.id);
      expect(
        available.map(({ name, eligible }) => ({ name, eligible })).sort((a, b) => a.name.localeCompare(b.name)),
      ).toEqual([
        { name: "Dodge", eligible: true },
        { name: "Weapon Focus", eligible: true },
      ]);

      // The seeded barbarian's class features are all picked for them.
      const ctx = await getSeedCtx();
      const barbarian = await createSeedCharacter(ctx, "fighter", {
        fields: { [CHARACTER_ALIGNMENT]: "Chaotic Neutral" },
      });
      expect(
        await featGroups(
          session,
          barbarian,
          levelUpPlan([planned(ctx.classMap.pc["Barbarian"], 1)]),
          ctx.aptMap["Barbarian Class Feature"],
        ),
      ).toEqual([]);
    });

    test("flag a pool that spells share, optional to the feats step", async () => {
      const { session, character, klass, feats, spells } = await setupRuleset();
      const [shared] = await Entities.create<Aptitude>(db, DND35_BASE_RULES, "aptitudes", {
        name: "Shared Aptitude",
        rulesetId: klass.rulesetId,
      });
      await addLists(db, "feats", feats["Dodge"].id, [{ toId: shared.id }]);
      await addLists(db, "spells", spells["Rage"].id, [{ toId: shared.id }]);

      const { pools } = stepAnswerOf(
        await getPlanAnswer(session, character.id, levelUpPlan([planned(klass.id, 1)])),
        "feats",
        "pick",
      );
      const optionalByName = Object.fromEntries(Object.values(pools).map((p) => [p.name, p.optional]));
      expect(optionalByName).toMatchObject({
        "Shared Aptitude": true,
        "Spell Aptitude": true,
        "Feat Aptitude": false,
      });
    });

    test("mark a feat eligible only when the character meets its ability requirement", async () => {
      const ctx = await getSeedCtx();
      const eligibility = async (dexterity: number, search: string) => {
        const characterId = await createSeedCharacter(ctx, "fighter", { abilities: { Dexterity: dexterity } });
        const items = await featGroups(
          session,
          characterId,
          levelUpPlan([planned(ctx.classMap.pc["Fighter"], 1)]),
          ctx.aptMap["General"],
          { search },
        );
        return items.find((f) => f.name === search)!.eligible;
      };
      // Dodge needs DEX 13.
      expect(await eligibility(8, "Dodge")).toBe(false);
      expect(await eligibility(14, "Dodge")).toBe(true);
      expect(await eligibility(8, "Improved Initiative")).toBe(true);
    });

    test.each([
      ["Fighter", 1, "Fighter Bonus Feat"],
      ["Monk", 1, "Monk Bonus Feat (1st)"],
      ["Ranger", 2, "Ranger Combat Style (2nd)"],
      ["Rogue", 10, "Rogue Special Ability"],
      ["Wizard", 1, "Wizard Specialization"],
    ])("open the %s's pool at level %i: %s", async (klass, level, poolName) => {
      const ctx = await getSeedCtx();
      const characterId = await createSeedCharacter(ctx, klass === "Wizard" ? "wizard" : "fighter", {
        abilities: { Dexterity: 18, Wisdom: 16 },
        fields: { [CHARACTER_XP]: 45000 },
      });
      if (level > 1) {
        const levelIds = await addClassLevels(
          db,
          ctx,
          characterId,
          klass,
          Array.from({ length: level - 1 }, (_, i) => i + 1),
          Array.from({ length: level - 1 }, () => 6),
        );
        const earlyFeats =
          klass === "Ranger" ? [{ levelIndex: 0, featName: "Track", aptitude: "Ranger Class Feature" }] : [];
        await addFeats(db, ctx, levelIds, earlyFeats);
      }
      const { pools } = stepAnswerOf(
        await getPlanAnswer(session, characterId, levelUpPlan([planned(ctx.classMap.pc[klass], level)])),
        "feats",
        "pick",
      );
      expect(pool(pools, poolName)).toMatchObject({ available: 1 });
      // A wizard picks the schools to give up once specialized.
      if (klass === "Wizard") expect(pool(pools, "Prohibited School")?.available ?? 0).toBe(0);
    });

    test("tell how many prohibited schools each wizard specialty opens", async () => {
      const ctx = await getSeedCtx();
      const characterId = await createSeedCharacter(ctx, "wizard");
      const prohibited = async (specialty: string) => {
        const plan = levelUpPlan([planned(ctx.classMap.pc["Wizard"], 1)], {
          feats: { [ctx.aptMap["Wizard Specialization"]]: [ctx.featMap[specialty]] },
        });
        const { pools } = stepAnswerOf(await getPlanAnswer(session, characterId, plan), "feats", "pick");
        return pool(pools, "Prohibited School");
      };
      expect(await prohibited("Evocation Specialist")).toMatchObject({ allowed: 2 });
      expect(await prohibited("Divination Specialist")).toMatchObject({ allowed: 1 });
      expect((await prohibited("Generalist"))?.allowed ?? 0).toBe(0);
    });

    test("group a pool's feat families, leaving out what the character has and flagging single feats' eligibility", async () => {
      const ctx = await getSeedCtx();
      const characterId = await createSeedCharacter(ctx, "fighter", { fields: { [CHARACTER_XP]: 1000 } });
      await levelUp(session, ctx, characterId, "Fighter", 1, {
        ...FIGHTER_LEVELS[0],
        feats: { General: ["Power Attack", "Great Fortitude"], "Fighter Bonus Feat": ["Weapon Focus: Longsword"] },
      });
      const plan = levelUpPlan([planned(ctx.classMap.pc["Fighter"], 2)]);
      const general = ctx.aptMap["General"];
      const grouped = await featGroups(session, characterId, plan, general);

      const weaponFocus = await familyFeats(session, characterId, plan, general, "Weapon Focus");
      expect(weaponFocus.every((f) => f.name.startsWith("Weapon Focus: ") && typeof f.eligible === "boolean")).toBe(
        true,
      );
      expect(names(weaponFocus)).not.toContain("Weapon Focus: Longsword");
      expect(grouped.find((r) => r.group === "Weapon Focus")).toMatchObject({
        name: "Weapon Focus",
        count: weaponFocus.length,
      });
      // A family row is always offered: its variants carry the eligibility.
      expect(grouped.find((r) => r.group === "Weapon Specialization")).toMatchObject({ eligible: true });
      expect(grouped.find((r) => r.group === null && r.name === "Power Attack")).toBeUndefined();
      expect(grouped.find((r) => r.group === null && r.name === "Cleave")).toMatchObject({ eligible: true });
      // Fewer rows than the feats they hold
      expect(grouped.length).toBeLessThan(grouped.reduce((sum, r) => sum + r.count, 0));
    });

    test("offer Martial Weapon Proficiency one weapon at a time: every martial weapon is a class's, no pick", async () => {
      const ctx = await getSeedCtx();
      const characterId = await createSeedCharacter(ctx, "wizard");
      const plan = levelUpPlan([planned(ctx.classMap.pc["Wizard"], 1)]);
      const general = ctx.aptMap["General"];
      const grouped = await featGroups(session, characterId, plan, general);
      const martial = await familyFeats(session, characterId, plan, general, "Martial Weapon Proficiency");

      // The 30 martial weapons, but the six an elf has by her race: the longsword, the rapier, the bows
      expect(martial).toHaveLength(24);
      expect(martial.every((f) => f.name.startsWith("Martial Weapon Proficiency: ") && f.eligible)).toBe(true);
      expect(martial.some((f) => f.name === "Martial Weapon Proficiency: Longsword")).toBe(false);
      expect(grouped.filter((r) => r.name === "Martial Weapon Proficiency")).toMatchObject([
        { group: "Martial Weapon Proficiency", count: 24 },
      ]);
      // Simple Weapon Proficiency is every simple weapon, a feat of its own
      expect(grouped.find((r) => r.name === "Simple Weapon Proficiency")).toMatchObject({ group: null });
    });

    test("count a family's row as the variants it opens to, none of them offered alone too", async () => {
      // Complete Scoundrel's luck feats are a family, Lucky Break among them, and none is a variant of it
      const ctx = await getSeedCtx();
      const ruleset = await createSeededTestRuleset(SEED_USER_ID);
      await subscribeTestRuleset(ruleset.id, [(await findSeededRuleset(DND35_COMPLETE_SCOUNDREL_NAME)).id]);
      const characterId = await createSeedCharacter(ctx, "fighter", { rulesetId: ruleset.id });
      const plan = levelUpPlan([planned(ctx.classMap.pc["Fighter"], 1)]);
      const general = ctx.aptMap["General"];
      const grouped = await featGroups(session, characterId, plan, general);
      const families = grouped.filter((r) => r.group !== null && r.count > 1);
      const alone = new Set(grouped.filter((r) => !families.includes(r)).map((r) => r.name));

      for (const { count, group } of families) {
        const variants = names(await familyFeats(session, characterId, plan, general, group!));
        expect({ group, count: variants.length }).toEqual({ group, count });
        expect(variants.filter((name) => alone.has(name))).toEqual([]);
      }
      expect(families.map((r) => r.group)).toContain("Weapon Focus");
      expect(families.map((r) => r.group)).not.toContain("Luck");
      expect([...alone]).toEqual(expect.arrayContaining(["Lucky Break", "Good Karma"]));
    }, 30_000);

    test("find a feat by its family as well as its name, so a family's search finds its every feat", async () => {
      // Complete Scoundrel's 20 luck feats, Good Karma and Tempting Fate among them, which no name says
      const ctx = await getSeedCtx();
      const scoundrel = await findSeededRuleset(DND35_COMPLETE_SCOUNDREL_NAME);
      const ruleset = await createSeededTestRuleset(SEED_USER_ID);
      await subscribeTestRuleset(ruleset.id, [scoundrel.id]);
      const characterId = await createSeedCharacter(ctx, "fighter", { rulesetId: ruleset.id });
      const plan = levelUpPlan([planned(ctx.classMap.pc["Fighter"], 1)]);
      const luck = names(
        await Entities.findList<Feat>(db, DND35_BASE_RULES, {
          entityType: "feats",
          rulesetId: scoundrel.id,
          fields: { [FEAT_FAMILY]: "Luck" },
          order: "name",
        }),
      );
      expect(luck).toHaveLength(20);

      const found = names(await featGroups(session, characterId, plan, ctx.aptMap["General"], { search: "Luck" }));
      expect(found).toEqual(expect.arrayContaining(luck));
    }, 30_000);

    test("search a pool as the feats list does: a name's typo, a text, a family's row counting what it opens to", async () => {
      // Complete Warrior's Favored Power Attack beside Power Attack
      const ctx = await getSeedCtx();
      const warrior = await findSeededRuleset(DND35_COMPLETE_WARRIOR_NAME);
      const ruleset = await createSeededTestRuleset(SEED_USER_ID);
      await subscribeTestRuleset(ruleset.id, [warrior.id]);
      const characterId = await createSeedCharacter(ctx, "fighter", { rulesetId: ruleset.id });
      const plan = levelUpPlan([planned(ctx.classMap.pc["Fighter"], 1)]);
      const general = ctx.aptMap["General"];
      const found = async (search: string) => await featGroups(session, characterId, plan, general, { search });

      // Equally close by their words: the closer whole first
      expect(names(await found("Power Atack"))).toEqual(["Power Attack", "Favored Power Attack"]);
      // Their descriptions say it, not their names
      expect(names(await found("dodge bonus"))).toEqual(expect.arrayContaining(["Dodge", "Mobility"]));
      // Both families' names hold it: the one it names whole first
      expect(names(await found("Weapon Focus")).slice(0, 2)).toEqual(["Weapon Focus", "Greater Weapon Focus"]);
      // Its variants all hold it: opened, in the family's own order
      const focused = await familyFeats(session, characterId, plan, general, "Weapon Focus", {
        search: "Weapon Focus",
      });
      expect(names(focused)).toEqual(names(await familyFeats(session, characterId, plan, general, "Weapon Focus")));
      // Most of Weapon Focus's variants say it in their text, so its row counts those, and opens to them
      const search = "all attack rolls made with";
      const [weaponFocus] = (await found(search)).filter((r) => r.group === "Weapon Focus");
      const variants = await familyFeats(session, characterId, plan, general, "Weapon Focus", { search });
      const unsearched = await familyFeats(session, characterId, plan, general, "Weapon Focus");
      expect(weaponFocus.count).toBe(variants.length);
      expect(variants.length).toBeGreaterThan(0);
      expect(variants.length).toBeLessThan(unsearched.length);
    });

    test("leave out a feat that a pending level grants", async () => {
      const ctx = await getSeedCtx();
      const characterId = await createSeedCharacter(ctx, "fighter", { fields: { [CHARACTER_XP]: 3000 } });
      const fighter = planned(ctx.classMap.pc["Fighter"], 1);
      // The first ranger level grants Track: planned before the fighter's, the pick lands on the fighter's
      const ranger = planned(ctx.classMap.pc["Ranger"], 1);
      const offered = async (levels: PlannedClassLevel[], advancement: number) =>
        names(
          await featGroups(session, characterId, levelUpPlan(levels), ctx.aptMap["General"], {
            advancement,
            search: "Track",
          }),
        );
      expect(await offered([fighter], 0)).toContain("Track");
      expect(await offered([ranger, fighter], 1)).not.toContain("Track");
    });

    test("leave out a feat that a level planned after the picker's grants, as the plan drops it and the save refuses it", async () => {
      const ctx = await getSeedCtx();
      const characterId = await createSeedCharacter(ctx, "fighter", { fields: { [CHARACTER_XP]: 1000 } });
      // A fighter's first level, then a ranger's, which grants Track
      const [fighter, ranger] = [planned(ctx.classMap.pc["Fighter"], 1), planned(ctx.classMap.pc["Ranger"], 1)];
      const offered = async (levels: PlannedClassLevel[]) =>
        names(
          await featGroups(session, characterId, levelUpPlan(levels), ctx.aptMap["General"], {
            advancement: 0,
            search: "Track",
          }),
        );
      expect(await offered([fighter])).toContain("Track");
      expect(await offered([fighter, ranger])).not.toContain("Track");

      const levels = ["Fighter", "Ranger"].map((klass) => ({
        abilityIncreases: [],
        hp: 8,
        classId: ctx.classMap.pc[klass],
        level: 1,
      }));
      const { skills, feats } = picks(ctx, {
        ...FIGHTER_LEVELS[0],
        feats: { General: ["Power Attack", "Track"], "Fighter Bonus Feat": ["Improved Initiative"] },
      });
      const plan = levelUpPlan(levels, { skills, feats });
      const answer = await getPlanAnswer(session, characterId, plan);
      expect(stepAnswerOf(answer, "feats", "pick").fitted[ctx.aptMap["General"]]).toEqual([
        ctx.featMap["Power Attack"],
      ]);
      for (const force of [false, true]) {
        await expect(CharacterAdvancementsService.addAdvancements(session, characterId, plan, force)).rejects.toThrow(
          'Non-stackable feat "Track" is already on this character',
        );
      }
    });

    test("count the feats picked in the same level-up", async () => {
      const ctx = await getSeedCtx();
      const characterId = await createSeedCharacter(ctx, "fighter");
      const general = ctx.aptMap["General"];
      const powerAttack = { [general]: [ctx.featMap["Power Attack"]] };
      const offered = (feats: PlanPicks["feats"], search?: string) =>
        featGroups(session, characterId, levelUpPlan([planned(ctx.classMap.pc["Fighter"], 1)], { feats }), general, {
          search,
        });
      const cleave = async (feats?: PlanPicks["feats"]) => ({
        searched: (await offered(feats, "Cleave")).find((f) => f.name === "Cleave")!.eligible,
        grouped: (await offered(feats)).find((r) => r.group === null && r.name === "Cleave")!.eligible,
      });

      // Cleave needs Power Attack.
      expect(await cleave()).toEqual({ searched: false, grouped: false });
      expect(await cleave(powerAttack)).toEqual({ searched: true, grouped: true });
      expect(names(await offered(powerAttack, "Power Attack"))).not.toContain("Power Attack");
    });

    test("judge requirements at the level being edited, not the character's last", async () => {
      const ctx = await getSeedCtx();
      const featsAtFirstLevel = async (klass: string, search: string) => {
        const characterId = await createSeedCharacter(ctx, "fighter", { fields: { [CHARACTER_XP]: 1000 } });
        const [firstLevel] = await addClassLevels(db, ctx, characterId, klass, [1, 2], [4, 3]);
        const plan = editPlan(firstLevel, { hp: 4 });
        const general = ctx.aptMap["General"];
        return {
          flat: (await familyFeats(session, characterId, plan, general, "Weapon Focus", { search })).filter((f) =>
            f.name.startsWith(search),
          ),
          grouped: await featGroups(session, characterId, plan, general),
        };
      };
      // A first wizard level has BAB +0: Weapon Focus and Cleave need +1.
      const wizard = await featsAtFirstLevel("Wizard", "Weapon Focus");
      expect(wizard.flat.length).toBeGreaterThan(0);
      expect(wizard.flat.every((f) => !f.eligible)).toBe(true);
      expect(wizard.grouped.find((r) => r.group === null && r.name === "Cleave")).toMatchObject({
        eligible: false,
      });
      // A first fighter level has +1.
      expect((await featsAtFirstLevel("Fighter", "Weapon Focus: Longsword")).flat).toMatchObject([{ eligible: true }]);
    });

    test("leave a feat that doesn't stack out of an edited level's pool when a later level takes it, as its step drops it and the edit refuses it", async () => {
      const ctx = await getSeedCtx();
      const characterId = await createSeedCharacter(ctx, "fighter", { fields: { [CHARACTER_XP]: 3000 } });
      const first = await levelUp(session, ctx, characterId, "Fighter", 1, FIGHTER_LEVELS[0]);
      // The second level picks Dodge, the third, a ranger's first, is granted Track
      await levelUp(session, ctx, characterId, "Fighter", 2, FIGHTER_LEVELS[1]);
      await levelUp(session, ctx, characterId, "Ranger", 1, { hp: 8 }, true);
      const general = ctx.aptMap["General"];
      const offered = async (search: string) =>
        names(await featGroups(session, characterId, editPlan(first.id, { hp: 10 }), general, { search }));

      // The edited level's own Power Attack, which it picks again once removed
      expect(await offered("Power Attack")).toContain("Power Attack");
      for (const feat of ["Dodge", "Track"]) {
        expect(await offered(feat)).not.toContain(feat);
        const picked = { feats: { [general]: ["Power Attack", feat].map((name) => ctx.featMap[name]) } };
        const answer = await getPlanAnswer(session, characterId, editPlan(first.id, { hp: 10 }, picked));
        expect(stepAnswerOf(answer, "feats", "pick").fitted[general]).toEqual([ctx.featMap["Power Attack"]]);
        const { skills, feats, spells } = picks(ctx, {
          ...FIGHTER_LEVELS[0],
          feats: { General: ["Power Attack", feat], "Fighter Bonus Feat": ["Improved Initiative"] },
        });
        await expect(
          CharacterAdvancementsService.updateSavedAdvancement(
            session,
            characterId,
            first.id,
            levelEditPlan({ hp: 10 }, { skills, feats, spells }),
          ),
        ).rejects.toThrow(`Non-stackable feat "${feat}" is already on this character`);
      }
    });

    test("list a fork's inherited feats", async () => {
      const { session, character, klass, featAptitude } = await setupRuleset({ fork: true });
      const items = await featGroups(session, character.id, levelUpPlan([planned(klass.id, 1)]), featAptitude.id);
      expect(
        items.map(({ name, eligible }) => ({ name, eligible })).sort((a, b) => a.name.localeCompare(b.name)),
      ).toEqual([
        { name: "Dodge", eligible: true },
        { name: "Power Attack", eligible: true },
        { name: "Weapon Focus", eligible: true },
      ]);
    });
  });

  describe("the War domain", () => {
    test("opens a war weapon pick among thirty martial weapons, each granting Weapon Focus and the weapon's proficiency", async () => {
      const ctx = await getSeedCtx();
      const characterId = await createSeedCharacter(ctx, "cleric");
      const cleric = planned(ctx.classMap.pc["Cleric"], 1);
      const weaponPool = async (domains: string[]) => {
        const plan = levelUpPlan([cleric], {
          feats: { [ctx.aptMap["Cleric Domain"]]: domains.map((name) => ctx.featMap[name]) },
        });
        return pool(
          stepAnswerOf(await getPlanAnswer(session, characterId, plan), "feats", "pick").pools,
          "War Domain Weapon",
        );
      };

      expect((await weaponPool(["Good Domain"]))?.allowed ?? 0).toBe(0);
      expect(await weaponPool(["War Domain", "Good Domain"])).toMatchObject({ allowed: 1 });

      const weapons = await featGroups(
        session,
        characterId,
        levelUpPlan([cleric], { feats: { [ctx.aptMap["Cleric Domain"]]: [ctx.featMap["War Domain"]] } }),
        ctx.aptMap["War Domain Weapon"],
      );
      expect(weapons).toHaveLength(30);
      expect(weapons.every((f) => f.name.startsWith("War Domain Weapon: ") && f.eligible)).toBe(true);
      expect(names(weapons)).toEqual(
        expect.arrayContaining(["War Domain Weapon: Longsword", "War Domain Weapon: Greataxe"]),
      );

      const longsword = ctx.featMap["War Domain Weapon: Longsword"];
      expect(
        (await Modifiers.findMany(db, { sourceIds: [longsword], sourceType: "feats" }))
          .filter((m) => m.target.endsWith(".possessed"))
          .map(({ target, value, operator }) => ({ target, value, operator }))
          .sort((a, b) => a.target.localeCompare(b.target)),
      ).toEqual([
        { target: "feats.martialweaponproficiencylongsword.possessed", value: "true", operator: "set" },
        { target: "feats.weaponfocuslongsword.possessed", value: "true", operator: "set" },
      ]);
      expect((await findFormValues("feats", longsword)).fields[FEAT_FAMILY].toSorted()).toEqual([
        "Martial Weapon Proficiency",
        "Weapon Focus",
      ]);
    });

    test("takes Weapon Focus in that weapon off the list, and no other", async () => {
      const ctx = await getSeedCtx();
      const characterId = await createSeedCharacter(ctx, "cleric", { fields: { [CHARACTER_XP]: 1000 } });
      await addFighterLevels(session, ctx, characterId, 1);
      await levelUp(session, ctx, characterId, "Cleric", 1, WAR_CLERIC_1);
      const weaponFocus = async (weapon: string) =>
        (
          await familyFeats(
            session,
            characterId,
            levelUpPlan([planned(ctx.classMap.pc["Fighter"], 2)]),
            ctx.aptMap["General"],
            "Weapon Focus",
            { search: `Weapon Focus: ${weapon}` },
          )
        ).find((f) => f.name === `Weapon Focus: ${weapon}`);

      expect(await weaponFocus("Longsword")).toBeUndefined();
      expect(await weaponFocus("Dagger")).toMatchObject({ eligible: true });
      expect(await weaponFocus("Greataxe")).toMatchObject({ eligible: true });
    });

    test("stays open to a character with Weapon Focus in the weapon, and next to Weapon Focus in another", async () => {
      const ctx = await getSeedCtx();
      const characterId = await createSeedCharacter(ctx, "cleric", { fields: { [CHARACTER_XP]: 1000 } });
      await levelUp(session, ctx, characterId, "Fighter", 1, {
        ...FIGHTER_LEVELS[0],
        feats: { General: ["Power Attack", "Great Fortitude"], "Fighter Bonus Feat": ["Weapon Focus: Longsword"] },
      });
      const items = await featGroups(
        session,
        characterId,
        levelUpPlan([planned(ctx.classMap.pc["Cleric"], 1)], {
          feats: { [ctx.aptMap["Cleric Domain"]]: [ctx.featMap["War Domain"]] },
        }),
        ctx.aptMap["War Domain Weapon"],
      );
      expect(items.find((f) => f.name === "War Domain Weapon: Longsword")).toMatchObject({ eligible: true });

      const other = await createSeedCharacter(ctx, "cleric", { fields: { [CHARACTER_XP]: 1000 } });
      await levelUp(session, ctx, other, "Fighter", 1, {
        ...FIGHTER_LEVELS[0],
        feats: { General: ["Power Attack", "Great Fortitude"], "Fighter Bonus Feat": ["Weapon Focus: Greataxe"] },
      });
      await levelUp(session, ctx, other, "Cleric", 1, WAR_CLERIC_1);
      const levels = await CharacterAdvancements.findMany(db, { characterId: other });
      const picked = (
        await findPicks(
          "feats",
          levels.map((l) => l.id),
        )
      ).map((f) => f.entityId);
      expect(picked).toEqual(
        expect.arrayContaining([ctx.featMap["Weapon Focus: Greataxe"], ctx.featMap["War Domain Weapon: Longsword"]]),
      );
    });
  });

  describe("spell slots and the spells of a pool", () => {
    test("list a class level's granted spells, and leave them and those the character has out of the picks", async () => {
      const { session, character, klass, classLevels, spellAptitude, spells } = await setupRuleset();
      // A spell grant, which no form writes, as its storage declares it: the level-up reads it
      await addGrants(db, classLevels[1].id, "spells", [{ toId: spells["Rage"].id, viaId: spellAptitude.id }]);
      await addCharacterLevel(character.id, classLevels[0].id, {
        spells: { [spellAptitude.id]: [spells["Sneak Attack"].id] },
      });

      const plan = levelUpPlan([planned(klass.id, 2)]);
      expect(stepAnswerOf(await getPlanAnswer(session, character.id, plan), "spells", "pick").granted).toMatchObject([
        { id: spells["Rage"].id },
      ]);
      const items = await spellOptions(session, character.id, plan, spellAptitude.id);
      expect(items.map(({ name, eligible }) => ({ name, eligible }))).toEqual([
        { name: "Uncanny Dodge", eligible: true },
      ]);
    });

    test("search a pool as the spells list does: a name's typo, and a text, a name that holds it first", async () => {
      const ctx = await getSeedCtx();
      const characterId = await createSeedCharacter(ctx, "wizard");
      const plan = levelUpPlan([planned(ctx.classMap.pc["Wizard"], 1)]);
      const found = async (search: string) =>
        names(await spellOptions(session, characterId, plan, ctx.aptMap["Wizard Spells"], { search }));

      expect(await found("Magic Missle")).toEqual(["Magic Missile"]);
      // Magic Missile's name holds it, the others' descriptions: the name first, then the rest by name
      expect(await found("missile")).toEqual(["Magic Missile", "Antimagic Field", "Leomund's Tiny Hut", "Shield"]);
    });

    test("list a class level's granted spells free as their grants say, and count only a non-free one in its pool", async () => {
      const { session, character, klass, classLevels, spellAptitude, spells } = await setupRuleset();
      // Spell grants, which no form writes, as their storage declares them: the level-up and the character read them
      await addGrants(db, classLevels[1].id, "spells", [
        { toId: spells["Rage"].id, viaId: spellAptitude.id },
        { toId: spells["Uncanny Dodge"].id, viaId: spellAptitude.id, free: false },
      ]);
      await addCharacterLevel(character.id, classLevels[0].id);

      const plan = levelUpPlan([planned(klass.id, 2)]);
      const { granted } = stepAnswerOf(await getPlanAnswer(session, character.id, plan), "spells", "pick");
      expect(granted.map(({ free, id }) => ({ free, id }))).toEqual(
        expect.arrayContaining([
          { free: true, id: spells["Rage"].id },
          { free: false, id: spells["Uncanny Dodge"].id },
        ]),
      );

      await addCharacterLevel(character.id, classLevels[1].id);
      const detailed = await buildAs(DetailedCharacter, (await Characters.findOne(db, { id: character.id }))!);
      const pool = Object.values(detailed.components.aptitudes.getAptitudes()).find(
        (aptitude) => aptitude.id === spellAptitude.id,
      );
      // The free grant makes no room in the pool; the other one does
      expect(pool?.allowed).toBe(1);
    });

    test("leave a spell the level's class level grants out of its own pool only, as once the level is saved", async () => {
      // Each pool is a list of its own: a spell known in one is offered in another that lists it
      const { session, parent, character, klass, classLevels, spellAptitude, spells } = await setupRuleset();
      const [otherAptitude] = await Entities.create<Aptitude>(db, DND35_BASE_RULES, "aptitudes", {
        name: "Other Spell Aptitude",
        rulesetId: parent.id,
      });
      await addLists(db, "spells", spells["Rage"].id, [{ toId: otherAptitude.id }]);
      // A spell grant, which no form writes, as its storage declares it: the level-up reads it
      await addGrants(db, classLevels[1].id, "spells", [{ toId: spells["Rage"].id, viaId: spellAptitude.id }]);
      await addCharacterLevel(character.id, classLevels[0].id);
      const offered = async (aptitudeId: string, level: number) =>
        names(await spellOptions(session, character.id, levelUpPlan([planned(klass.id, level)]), aptitudeId));

      // Taking the level that grants Rage, then the one after it
      for (const level of [2, 3]) {
        expect(await offered(otherAptitude.id, level)).toContain("Rage");
        expect(await offered(spellAptitude.id, level)).not.toContain("Rage");
        await addCharacterLevel(character.id, classLevels[level - 1].id);
      }
    });

    test("leave a spell a modifier makes known out of its own list only", async () => {
      const ctx = await getSeedCtx();
      const characterId = await createSeedCharacter(ctx, "sorcerer");
      await Modifiers.create(db, {
        sourceId: characterId,
        sourceType: "characters",
        target: "spells.magicmissile.wizard.known",
        value: "true",
        valueType: "boolean",
        operator: "set",
      });
      const firstLevelSpells = async (list: "Sorcerer Spells" | "Wizard Spells") =>
        names(
          await spellOptions(
            session,
            characterId,
            levelUpPlan([planned(ctx.classMap.pc["Sorcerer"], 1)]),
            ctx.aptMap[list],
            { tier: "1" },
          ),
        );

      expect(await firstLevelSpells("Sorcerer Spells")).toContain("Magic Missile");
      expect(await firstLevelSpells("Wizard Spells")).not.toContain("Magic Missile");
    });

    test("leave a spell a later level knows out of an edited level's list, as the edit refuses it", async () => {
      const ctx = await getSeedCtx();
      const characterId = await createSeedCharacter(ctx, "sorcerer", { fields: { [CHARACTER_XP]: 1000 } });
      const first = await levelUp(session, ctx, characterId, "Sorcerer", 1, SORCERER_1);
      await levelUp(
        session,
        ctx,
        characterId,
        "Sorcerer",
        2,
        { hp: 4, spells: { "Sorcerer Spells": ["Resistance"] } },
        true,
      );
      const cantrips = async (list: "Sorcerer Spells" | "Wizard Spells") =>
        names(await spellOptions(session, characterId, editPlan(first.id, { hp: 4 }), ctx.aptMap[list], { tier: "0" }));

      // The second level's Resistance, but the edited level's own Light, which it can pick again once removed
      expect(await cantrips("Sorcerer Spells")).not.toContain("Resistance");
      expect(await cantrips("Sorcerer Spells")).toContain("Light");
      expect(await cantrips("Wizard Spells")).toContain("Resistance");
    });

    test("leave a spell a level planned after the picker's grants out of its list, as the plan drops it and the save refuses it", async () => {
      // No seeded class level grants a spell: a fork's sorcerer, whose second level grants Resistance
      const ctx = await getSeedCtx();
      const fork = await createSeededTestRuleset(SEED_USER_ID);
      const sorcerer = await copyEntity(db, "classes", ctx.classMap.pc["Sorcerer"], fork);
      const second = (
        await Entities.findMany<KlassLevel>(db, { entityType: "class-levels", ownerIds: [sorcerer.id] })
      ).find(({ position }) => position === 2)!;
      const [sorcererSpells, resistance] = [ctx.aptMap["Sorcerer Spells"], ctx.spellMap["Resistance"]];
      // A spell grant, which no form writes, as its storage declares it: the level-up reads it
      await addGrants(db, second.id, "spells", [{ toId: resistance, viaId: sorcererSpells }]);
      RulesetViews.invalidate(fork.id);
      const characterId = await createSeedCharacter(ctx, "sorcerer", {
        rulesetId: fork.id,
        fields: { [CHARACTER_XP]: 1000 },
      });
      const cantrips = async (levels: number[]) =>
        names(
          await spellOptions(
            session,
            characterId,
            levelUpPlan(levels.map((level) => planned(sorcerer.id, level))),
            sorcererSpells,
            { advancement: 0, tier: "0" },
          ),
        );

      expect(await cantrips([1])).toContain("Resistance");
      expect(await cantrips([1, 2])).not.toContain("Resistance");
      const levels = [1, 2].map((level) => ({ abilityIncreases: [], hp: 4, classId: sorcerer.id, level }));
      const plan = levelUpPlan(levels, { spells: { [sorcererSpells]: [ctx.spellMap["Light"], resistance] } });
      const answer = await getPlanAnswer(session, characterId, plan);
      expect(stepAnswerOf(answer, "spells", "pick").fitted[sorcererSpells]).toEqual([ctx.spellMap["Light"]]);
      await expect(CharacterAdvancementsService.addAdvancements(session, characterId, plan, true)).rejects.toThrow(
        'Spell "Resistance" is already known in Sorcerer Spells',
      );
    });

    test("list a fork's inherited spells", async () => {
      const { session, character, klass, spellAptitude } = await setupRuleset({ fork: true });
      const items = await spellOptions(session, character.id, levelUpPlan([planned(klass.id, 1)]), spellAptitude.id);
      expect(
        items.map(({ name, eligible }) => ({ name, eligible })).sort((a, b) => a.name.localeCompare(b.name)),
      ).toEqual([
        { name: "Rage", eligible: true },
        { name: "Sneak Attack", eligible: true },
        { name: "Uncanny Dodge", eligible: true },
      ]);
    });

    test("leave out a spell the character knows once the fork copies it", async () => {
      // Editing an inherited spell in a fork copies it there: the copy stands for the spell a level picked or was granted
      const { session, ruleset, character, klass, classLevels, spellAptitude, spells } = await setupRuleset({
        fork: true,
      });
      // A spell grant, which no form writes, as its storage declares it: the level-up reads it
      await addGrants(db, classLevels[0].id, "spells", [{ toId: spells["Rage"].id, viaId: spellAptitude.id }]);
      await addCharacterLevel(character.id, classLevels[0].id, {
        spells: { [spellAptitude.id]: [spells["Sneak Attack"].id] },
      });
      for (const name of ["Rage", "Sneak Attack"]) {
        await EntitiesService.updateEntity(session, ruleset.id, "spells", spells[name].id, {
          name,
          description: "Ours",
        });
      }

      const items = await spellOptions(session, character.id, levelUpPlan([planned(klass.id, 2)]), spellAptitude.id);
      expect(names(items)).toEqual(["Uncanny Dodge"]);
    });

    test("leave out a spell the character knows under the copy of another book the ruleset merged", async () => {
      // Two books' copies of a spell merge into the one the list shows: a level that picked the other knows it
      const ctx = await getSeedCtx();
      const fork = await createSeededTestRulesetWithExtensions(SEED_USER_ID);
      const wizardSpells = ctx.aptMap["Wizard Spells"];
      const merged = await withRulesetScope(db, fork.id, async ({ rulesetData }) => {
        const listed = new Set(Dnd35View.of(rulesetData).listSpellIds({ toId: wizardSpells, tier: 1 }));
        const loserId = [...rulesetData.cow.siblingIds].find(
          (id) => rulesetData.cow.resolve(id) !== id && listed.has(rulesetData.cow.resolve(id)),
        )!;
        return { loserId, name: Dnd35View.of(rulesetData).spellsById.get(loserId)!.name };
      });
      const characterId = await createSeedCharacter(ctx, "wizard", { rulesetId: fork.id });
      const [advancementId] = await addClassLevels(db, ctx, characterId, "Wizard", [1], [4]);
      await Picks.createMany(db, DND35_BASE_RULES, [
        { advancementId, step: "spells", entityId: merged.loserId, viaId: wizardSpells },
      ]);

      expect(await spellNames(characterId, 2)).not.toContain(merged.name);
    });

    test("offer every spell of a class's list, extensions' copies included", async () => {
      const ctx = await getSeedCtx();
      const spells = async (build: "sorcerer" | "wizard", klass: string, tier: string) => {
        const characterId = await createSeedCharacter(ctx, build);
        return await spellOptions(
          session,
          characterId,
          levelUpPlan([planned(ctx.classMap.pc[klass], 1)]),
          ctx.aptMap[`${klass} Spells`],
          { tier },
        );
      };
      // Being on the list is what makes a spell eligible: an extension's copy once kept only another class's requirement.
      for (const items of [await spells("sorcerer", "Sorcerer", "0"), await spells("wizard", "Wizard", "1")]) {
        expect(items.length).toBeGreaterThan(0);
        expect(items.filter((s) => !s.eligible)).toEqual([]);
      }
    });

    test("frees the edited level's own spells", async () => {
      const ctx = await getSeedCtx();
      const characterId = await createSeedCharacter(ctx, "sorcerer");
      const level = await levelUp(session, ctx, characterId, "Sorcerer", 1, SORCERER_1);
      const { pools } = stepAnswerOf(
        await getPlanAnswer(session, characterId, editPlan(level.id, { hp: 4 })),
        "spells",
        "pick",
      );
      // Four cantrips and two first-level spells, all picked at that level.
      expect(Object.values(pools).reduce((sum, p) => sum + p.available, 0)).toBe(6);
    });

    describe("prohibited schools", () => {
      const ILLUSION = "Silent Image";
      const NECROMANCY = ["Disrupt Undead", "Touch of Fatigue", "Ray of Enfeeblement"];

      test("leave out the schools the feats being picked give up", async () => {
        const ctx = await getSeedCtx();
        const characterId = await createSeedCharacter(ctx, "wizard");
        const prohibit = (...schools: string[]) => ({
          [ctx.aptMap["Prohibited School"]]: schools.map((school) => ctx.featMap[`Prohibit ${school}`]),
        });

        const all = await spellNames(characterId, 1);
        expect(all).toEqual(expect.arrayContaining([ILLUSION, "Disrupt Undead", "Touch of Fatigue", "Magic Missile"]));
        const withoutIllusion = await spellNames(characterId, 1, prohibit("Illusion"));
        expect(withoutIllusion.length).toBeLessThan(all.length);
        expect(withoutIllusion).not.toContain(ILLUSION);

        const withoutBoth = await spellNames(characterId, 1, prohibit("Illusion", "Necromancy"));
        expect(withoutBoth.filter((name) => [ILLUSION, ...NECROMANCY].includes(name))).toEqual([]);
        expect(withoutBoth).toContain("Magic Missile");
      });

      test("leave out the schools the character gave up, and the spells it knows", async () => {
        const ctx = await getSeedCtx();
        const characterId = await createSeedCharacter(ctx, "wizard", { fields: { [CHARACTER_XP]: 3000 } });
        await levelUp(session, ctx, characterId, "Wizard", 1, WIZARD_1);

        const offered = await spellNames(characterId, 2);
        expect(
          offered.filter((name) => [ILLUSION, ...NECROMANCY, "Detect Magic", "Magic Missile"].includes(name)),
        ).toEqual([]);
        expect(offered).toEqual(expect.arrayContaining(["Burning Hands", "Charm Person"]));
      });

      test("still leave them out once a fork copies the feat that gave one up", async () => {
        // Regression: the character's saved feat ids weren't resolved to the fork's copies.
        const ctx = await getSeedCtx();
        const fork = await createTestRuleset(SEED_USER_ID, {
          rulesetId: ctx.rulesetId,
        });
        const characterId = await createSeedCharacter(ctx, "wizard", {
          rulesetId: fork.id,
          fields: { [CHARACTER_XP]: 3000 },
        });
        await levelUp(session, ctx, characterId, "Wizard", 1, WIZARD_1);
        await EntitiesService.updateEntity(session, fork.id, "feats", ctx.featMap["Prohibit Illusion"], {
          name: "Prohibit Illusion",
          description: "Copied",
        });

        const offered = await spellNames(characterId, 2);
        expect(offered).not.toContain(ILLUSION);
        expect(offered).not.toContain("Ray of Enfeeblement");
        expect(offered).toContain("Burning Hands");
      });
    });
  });

  describe("finalizing a level", () => {
    test("saves the level with its hit points, skill ranks, feats and spells", async () => {
      const ctx = await getSeedCtx();
      const characterId = await createSeedCharacter(ctx, "sorcerer");
      const level = await levelUp(session, ctx, characterId, "Sorcerer", 1, SORCERER_1);
      expect(level).toMatchObject({ characterId, position: 1 });
      expect(await findPicks("hp", [level.id])).toMatchObject([{ amount: 4 }]);
      expect(await findPicks("abilities", [level.id])).toEqual([]);

      const { skills, feats, spells } = picks(ctx, SORCERER_1);
      const saved = async <T>(rows: Promise<T[]>, key: (row: T) => string) => (await rows).map(key).sort();
      expect(await saved(findPicks("skills", [level.id]), (s) => `${s.entityId}:${s.amount}`)).toEqual(
        Object.entries(skills)
          .map(([id, rank]) => `${id}:${rank}`)
          .sort(),
      );
      expect(await saved(findPicks("feats", [level.id]), (f) => `${f.viaId}:${f.entityId}`)).toEqual(
        Object.entries(feats)
          .flatMap(([aptitude, ids]) => ids.map((id) => `${aptitude}:${id}`))
          .sort(),
      );
      expect(await saved(findPicks("spells", [level.id]), (p) => p.entityId!)).toEqual(
        Object.values(spells).flat().sort(),
      );
    });

    test("saves the ability increase of every fourth level", async () => {
      const ctx = await getSeedCtx();
      const characterId = await createSeedCharacter(ctx, "fighter", { fields: { [CHARACTER_XP]: 6000 } });
      await addFighterLevels(session, ctx, characterId, 3);
      const level = await levelUp(session, ctx, characterId, "Fighter", 4, FIGHTER_LEVELS[3]);
      expect(await findPicks("abilities", [level.id])).toMatchObject([
        { entityId: ctx.abilityMap["Strength"], amount: 1 },
      ]);
    });

    test("refuses picks the level can't take", async () => {
      const ctx = await getSeedCtx();
      const fighter = FIGHTER_LEVELS[0];
      const refusals: [string, () => Promise<unknown>][] = [
        [
          "Ability increase is not available at this level",
          async () =>
            levelUp(session, ctx, await createSeedCharacter(ctx), "Fighter", 1, { ...fighter, ability: "Strength" }),
        ],
        [
          "HP must be between 1 and 10",
          async () => levelUp(session, ctx, await createSeedCharacter(ctx), "Fighter", 1, { ...fighter, hp: 11 }),
        ],
        [
          "HP must be between 1 and 10",
          async () => levelUp(session, ctx, await createSeedCharacter(ctx), "Fighter", 1, { ...fighter, hp: 0 }),
        ],
        [
          "Feat is not linked to the specified aptitude",
          async () =>
            levelUp(session, ctx, await createSeedCharacter(ctx), "Fighter", 1, {
              ...fighter,
              feats: { "Fighter Bonus Feat": ["Great Fortitude"], General: ["Improved Initiative"] },
            }),
        ],
        [
          "Spell is not linked to the specified aptitude",
          async () =>
            levelUp(session, ctx, await createSeedCharacter(ctx, "sorcerer"), "Sorcerer", 1, {
              ...SORCERER_1,
              spells: { General: ["Magic Missile"] },
            }),
        ],
        [
          "Ability increase is required at this level",
          async () => {
            const characterId = await createSeedCharacter(ctx, "fighter", { fields: { [CHARACTER_XP]: 6000 } });
            await addFighterLevels(session, ctx, characterId, 3);
            return levelUp(session, ctx, characterId, "Fighter", 4, { ...FIGHTER_LEVELS[3], ability: undefined });
          },
        ],
        [
          'Non-stackable feat "Power Attack" is already on this character',
          async () => {
            const characterId = await createSeedCharacter(ctx, "fighter", { fields: { [CHARACTER_XP]: 1000 } });
            await addFighterLevels(session, ctx, characterId, 1);
            return levelUp(session, ctx, characterId, "Fighter", 2, {
              ...FIGHTER_LEVELS[1],
              feats: { "Fighter Bonus Feat": ["Power Attack"] },
            });
          },
        ],
      ];
      for (const [message, attempt] of refusals) {
        const outcome = await attempt().then(
          () => "saved",
          (error: Error) => error.message,
        );
        expect(outcome).toEndWith(message);
      }
    });

    test("refuses a feat or a spell its ruleset has none of, naming it: a level-up's, an edit's and a plan's answer", async () => {
      const ctx = await getSeedCtx();
      const unknown = { message: `Spell ${NIL_UUID} does not belong to the character's ruleset`, refusal: "invalid" };
      const { feats, spells, skills } = picks(ctx, SORCERER_1);
      const withUnknown = { [ctx.aptMap["Sorcerer Spells"]]: [...spells[ctx.aptMap["Sorcerer Spells"]], NIL_UUID] };
      const characterId = await createSeedCharacter(ctx, "sorcerer");
      const classId = ctx.classMap.pc["Sorcerer"];
      const levels = [{ classId, level: 1, hp: 4, abilityIncreases: [] }];
      for (const force of [false, true]) {
        const levelUp = CharacterAdvancementsService.addAdvancements(
          session,
          characterId,
          levelUpPlan(levels, { skills, feats, spells: withUnknown }),
          force,
        );
        await expect(levelUp).rejects.toMatchObject(unknown);
      }

      const level = await addOneLevel(session, characterId, classId, 1, 4, null, skills, feats, spells);
      const edit = CharacterAdvancementsService.updateSavedAdvancement(
        session,
        characterId,
        level.id,
        levelEditPlan({ hp: 4 }, { skills, feats, spells: withUnknown }),
      );
      await expect(edit).rejects.toMatchObject(unknown);

      // A feat the plan's answer would count in its pool
      const otherId = await createSeedCharacter(ctx, "sorcerer");
      const withUnknownFeat = { ...feats, [ctx.aptMap["General"]]: [NIL_UUID] };
      await expect(
        getPlanAnswer(session, otherId, levelUpPlan([planned(classId, 1)], { skills, feats: withUnknownFeat, spells })),
      ).rejects.toMatchObject({
        message: `Feat ${NIL_UUID} does not belong to the character's ruleset`,
        refusal: "invalid",
      });
    });

    test("refuses a class or a feat of an unrelated ruleset", async () => {
      const { user, session, character, klass, featAptitude } = await setupRuleset({ fork: true });
      const unrelated = await setupRuleset();
      expect(
        (await answerTo(() => addOneLevel(session, character.id, unrelated.klass.id, 1, 8, null, {}, {}, {}))).status,
      ).toBe(400);
      expect(
        (
          await answerTo(() =>
            addOneLevel(
              session,
              character.id,
              klass.id,
              1,
              8,
              null,
              {},
              { [featAptitude.id]: [unrelated.feats["Power Attack"].id] },
              {},
            ),
          )
        ).status,
      ).toBe(400);
      void user;
    });

    test("refuses a level that breaks the rules, unless forced", async () => {
      const ctx = await getSeedCtx();
      // Dodge needs DEX 13.
      const plan = {
        ...FIGHTER_LEVELS[0],
        feats: { General: ["Dodge", "Great Fortitude"], "Fighter Bonus Feat": ["Improved Initiative"] },
      };
      const refused = await answerTo(async () =>
        levelUp(
          session,
          ctx,
          await createSeedCharacter(ctx, "fighter", { abilities: { Dexterity: 8 } }),
          "Fighter",
          1,
          plan,
        ),
      );
      // Its issues come with it: what the character fails
      expect(refused).toMatchObject({
        status: 400,
        body: {
          error: "BadRequestError",
          issues: [expect.objectContaining({ message: expect.stringMatching(/dodge/i) })],
        },
      });

      const characterId = await createSeedCharacter(ctx, "fighter", { abilities: { Dexterity: 8 } });
      const level = await levelUp(session, ctx, characterId, "Fighter", 1, plan, true);
      expect((await findPicks("feats", [level.id])).map((f) => f.entityId)).toContain(ctx.featMap["Dodge"]);
    });

    test("works on a fork, with the content it inherits", async () => {
      const ctx = await getSeedCtx();
      const fork = await createTestRuleset(SEED_USER_ID, {
        rulesetId: ctx.rulesetId,
      });
      const characterId = await createSeedCharacter(ctx, "fighter", { rulesetId: fork.id });
      // The skill point ability comes from the parent: 16 points take INT's +1 into account.
      expect(await levelUp(session, ctx, characterId, "Fighter", 1, FIGHTER_LEVELS[0])).toMatchObject({ characterId });

      const wizard = await createSeedCharacter(ctx, "wizard", { rulesetId: fork.id });
      const level = await levelUp(session, ctx, wizard, "Wizard", 1, WIZARD_1);
      expect((await findPicks("feats", [level.id])).map((f) => f.entityId)).toEqual(
        expect.arrayContaining(Object.values(picks(ctx, WIZARD_1).feats).flat()),
      );
    });
  });

  describe("editing a level", () => {
    test("counts a human fighter's bonus feats at the first level", async () => {
      const ctx = await getSeedCtx();
      const characterId = await createSeedCharacter(ctx);
      const [level] = await addClassLevels(db, ctx, characterId, "Fighter", [1], [10]);
      const { pools } = stepAnswerOf(
        await getPlanAnswer(session, characterId, editPlan(level, { hp: 10 })),
        "feats",
        "pick",
      );
      // One General feat for the first level, one for being human.
      expect(pool(pools, "General")).toMatchObject({ allowed: 2 });
      expect(pool(pools, "Fighter Bonus Feat")).toMatchObject({ allowed: 1 });
    });

    test("lists the level's picks by name", async () => {
      const ctx = await getSeedCtx();
      const characterId = await createSeedCharacter(ctx);
      const [level] = await addClassLevels(db, ctx, characterId, "Fighter", [1], [10]);
      await addFeats(
        db,
        ctx,
        [level],
        [
          { levelIndex: 0, featName: "Power Attack", aptitude: "General" },
          { levelIndex: 0, featName: "Dodge", aptitude: "General" },
        ],
      );
      const general = ctx.aptMap["General"];
      const saved = await CharacterAdvancementsService.getAdvancementPlan(session, characterId, level);
      expect(savedPicksOf(saved).feats[general]).toEqual([ctx.featMap["Dodge"], ctx.featMap["Power Attack"]]);
      const answer = await getPlanAnswer(session, characterId, saved);
      expect(stepAnswerOf(answer, "feats", "pick").picked[general].map((feat) => feat.name)).toEqual([
        "Dodge",
        "Power Attack",
      ]);
      // The bounds its class's d10 sets its hit points, which Edit Level's HP step reads
      expect(stepAnswerOf(answer, "hp", "value").advancements).toEqual([{ average: 5, max: 10, min: 1, roll: "d10" }]);
    });

    describe("of a multiclass character", () => {
      test("keeps a General feat saved at a level that grants none", async () => {
        const {
          ctx,
          characterId,
          levelIds: [barbarian, fighter1],
        } = await setupMulticlass(2);
        // The second General feat comes at character level 3, but was saved at fighter 1.
        await addFeats(
          db,
          ctx,
          [barbarian, fighter1],
          [
            { levelIndex: 0, featName: "Acrobatic", aptitude: "General" },
            { levelIndex: 1, featName: "Power Attack", aptitude: "General" },
            { levelIndex: 1, featName: "Weapon Focus: Battleaxe", aptitude: "Fighter Bonus Feat" },
          ],
        );
        const { pools } = stepAnswerOf(
          await getPlanAnswer(session, characterId, editPlan(fighter1, { hp: 10 })),
          "feats",
          "pick",
        );
        expect(pool(pools, "General")!.available).toBeGreaterThanOrEqual(1);

        const { feats } = picks(ctx, {
          feats: { General: ["Power Attack"], "Fighter Bonus Feat": ["Weapon Focus: Battleaxe"] },
        });
        await CharacterAdvancementsService.updateSavedAdvancement(
          session,
          characterId,
          fighter1,
          levelEditPlan({ hp: 10 }, { feats }),
          true,
        );
        expect((await findPicks("feats", [fighter1])).map((f) => f.entityId).sort()).toEqual(
          Object.values(feats).flat().sort(),
        );
      });

      test("reports the skill budget the save validates, the first level keeping its ×4", async () => {
        // 22 points: 16 for the first (barbarian) level, 2 for each fighter level.
        const { ctx, characterId, levelIds } = await setupMulticlass(3);
        await addSkills(db, ctx, levelIds, [
          { levelIndex: 0, skillName: "Climb", rank: 2 },
          { levelIndex: 0, skillName: "Jump", rank: 2 },
          { levelIndex: 1, skillName: "Climb", rank: 4 },
          { levelIndex: 1, skillName: "Intimidate", rank: 4 },
          { levelIndex: 2, skillName: "Climb", rank: 1 },
          { levelIndex: 2, skillName: "Intimidate", rank: 1 },
          { levelIndex: 3, skillName: "Climb", rank: 4 },
          { levelIndex: 3, skillName: "Intimidate", rank: 4 },
        ]);
        const edit = async (index: number, points: Record<string, number>) => {
          const { budget, rows } = stepAnswerOf(
            await getPlanAnswer(session, characterId, editPlan(levelIds[index], { hp: 8 })),
            "skills",
            "spend",
          );
          // The most points Intimidate and Jump take at the level, the ranks the other levels give them capped
          const room = Object.fromEntries(
            rows.filter((row) => ["Intimidate", "Jump"].includes(row.name)).map((row) => [row.name, row.maxPoints]),
          );
          await CharacterAdvancementsService.updateSavedAdvancement(
            session,
            characterId,
            levelIds[index],
            levelEditPlan({ hp: 8 }, { skills: skillPoints(ctx, points) }),
            true,
          );
          const saved = await findPicks("skills", [levelIds[index]]);
          return { budget, room, saved: saved.reduce((sum, s) => sum + s.amount!, 0) };
        };

        // Editing the barbarian level: 22 less the 18 the fighter levels spent; Intimidate's 9 ranks elsewhere are past
        // the cap already
        expect(await edit(0, { Climb: 2, Jump: 2 })).toEqual({ budget: 4, room: { Intimidate: 0, Jump: 4 }, saved: 4 });
        // Editing a middle level: 22 less the 4 + 2 + 8 of the others. The rank cap is the whole character's level's
        // (4 + 3 = 7 ranks), not the level's place: Intimidate's 5 ranks elsewhere leave 2, Jump's 2 leave 5
        expect(await edit(1, { Climb: 4, Intimidate: 4 })).toEqual({
          budget: 8,
          room: { Intimidate: 2, Jump: 5 },
          saved: 8,
        });
      });

      test("keeps the spells of the character's other levels", async () => {
        const ctx = await getSeedCtx();
        const characterId = await createSeedCharacter(ctx, "sorcerer", { fields: { [CHARACTER_XP]: 3000 } });
        const levelIds = [
          ...(await addClassLevels(db, ctx, characterId, "Sorcerer", [1], [4])),
          ...(await addClassLevels(db, ctx, characterId, "Fighter", [1], [10])),
          ...(await addClassLevels(db, ctx, characterId, "Sorcerer", [2], [4])),
        ];
        await addSpells(db, ctx, levelIds, [
          { levelIndex: 0, spellName: "Light", aptitude: "Sorcerer Spells" },
          { levelIndex: 0, spellName: "Detect Magic", aptitude: "Sorcerer Spells" },
          { levelIndex: 2, spellName: "Magic Missile", aptitude: "Sorcerer Spells" },
        ]);

        await CharacterAdvancementsService.updateSavedAdvancement(
          session,
          characterId,
          levelIds[2],
          levelEditPlan({ hp: 4 }, { spells: picks(ctx, { spells: { "Sorcerer Spells": ["Magic Missile"] } }).spells }),
          true,
        );
        expect(await findPicks("spells", [levelIds[2]])).toMatchObject([{ entityId: ctx.spellMap["Magic Missile"] }]);
        expect(await findPicks("spells", [levelIds[0]])).toHaveLength(2);
      });
    });

    test("refuses to drop a feat a later level's feat needs, naming it", async () => {
      const ctx = await getSeedCtx();
      const characterId = await createSeedCharacter(ctx, "fighter", { fields: { [CHARACTER_XP]: 3000 } });
      const levelIds = await addClassLevels(db, ctx, characterId, "Fighter", [1, 2, 3], [10, 8, 7]);
      await addFeats(
        db,
        ctx,
        [levelIds[0], levelIds[2]],
        [
          { levelIndex: 0, featName: "Power Attack", aptitude: "General" },
          { levelIndex: 1, featName: "Cleave", aptitude: "General" },
        ],
      );
      const refused = await answerTo(() =>
        CharacterAdvancementsService.updateSavedAdvancement(
          session,
          characterId,
          levelIds[0],
          levelEditPlan({ hp: 10 }, { feats: { [ctx.aptMap["General"]]: [] } }),
          false,
        ),
      );
      expect(refused).toMatchObject({ status: 400, body: { message: expect.stringMatching(/cleave/i) } });
    });

    test("answers for the pools the level adds to, not another whose name begins with one of theirs", async () => {
      const ctx = await getSeedCtx();
      const fenn = await findSeededCharacter("Fenn Ashwalker");
      const ranger = ctx.classMap.pc["Ranger"];
      // Ranger 5, forced: its second favored enemy picked, the Favored Enemy Specialization its 5th level gives left unspent
      await CharacterAdvancementsService.addAdvancements(
        session,
        fenn.id,
        levelUpPlan(
          [
            { classId: ranger, level: 4, hp: 5, abilityIncreases: increasesOf(ctx.abilityMap["Wisdom"]) },
            { classId: ranger, level: 5, hp: 5 },
          ],
          picks(ctx, {
            skills: { Climb: 4, Swim: 4, Heal: 3, "Handle Animal": 3 },
            feats: { "Favored Enemy": ["Favored Enemy: Undead"] },
          }),
        ),
        true,
      );
      // Its character's activity, which opens its page
      expect(await activityTypes(session.userId, TARGET_TYPES.characters, fenn.id)).toContain("addAdvancement");
      const [first, , , , fifth] = (await CharacterAdvancements.findMany(db, { characterId: fenn.id })).toSorted(
        (a, b) => a.position - b.position,
      );
      const resave = async (level: string) =>
        CharacterAdvancementsService.updateSavedAdvancement(
          session,
          fenn.id,
          level,
          await CharacterAdvancementsService.getAdvancementPlan(session, fenn.id, level),
          false,
        );

      // The 1st level adds to Favored Enemy only; the 5th to Favored Enemy Specialization, whose slot it leaves unspent
      await resave(first.id);
      expect(await answerTo(() => resave(fifth.id))).toMatchObject({
        status: 400,
        body: { message: "Favored Enemy Specialization: 1 unspent slot(s) (0/1)" },
      });
    });

    test("answers for the spell levels of a spell list the level adds to, not its others", async () => {
      const ctx = await getSeedCtx();
      const characterId = await createSeedCharacter(ctx, "sorcerer");
      // Sorcerer 1, forced: one of its two 1st-level spells left unpicked
      const first = await levelUp(
        session,
        ctx,
        characterId,
        "Sorcerer",
        1,
        {
          ...SORCERER_1,
          spells: { "Sorcerer Spells": ["Detect Magic", "Light", "Read Magic", "Mage Hand", "Magic Missile"] },
        },
        true,
      );
      // Sorcerer 2 adds a cantrip and no 1st-level spell
      const second = await levelUp(
        session,
        ctx,
        characterId,
        "Sorcerer",
        2,
        {
          hp: 3,
          skills: { Bluff: 1, Concentration: 1, Spellcraft: 1, "Use Magic Device": 1 },
          spells: { "Sorcerer Spells": ["Prestidigitation"] },
        },
        true,
      );
      const resave = async (level: string) =>
        CharacterAdvancementsService.updateSavedAdvancement(
          session,
          characterId,
          level,
          await CharacterAdvancementsService.getAdvancementPlan(session, characterId, level),
          false,
        );

      expect(await answerTo(() => resave(first.id))).toMatchObject({
        status: 400,
        body: { message: "Sorcerer Spells (level 1): 1 unspent slot(s) (1/2)" },
      });
      await resave(second.id);
    });

    test("keeps the familiar a feat of the edited level brings", async () => {
      const ctx = await getSeedCtx();
      const characterId = await createSeedCharacter(ctx, "sorcerer");
      const level = await levelUp(session, ctx, characterId, "Sorcerer", 1, SORCERER_1);
      const familiar = await Characters.findOne(db, { parentCharacterId: characterId, kind: "familiar" });

      await CharacterAdvancementsService.updateSavedAdvancement(
        session,
        characterId,
        level.id,
        levelEditPlan({ hp: 4 }, picks(ctx, SORCERER_1)),
      );
      expect(await Characters.findOne(db, { parentCharacterId: characterId, kind: "familiar" })).toMatchObject({
        id: familiar!.id,
      });
    });

    test("counts cross-class ranks at one point each in the character's skill budget", async () => {
      // A documented choice: a level spending 6 points on 4 ranks, 2 cross-class, doesn't overspend.
      const ctx = await getSeedCtx();
      // INT 10: (2 + 0 + 1) = 3 points a level, 12 at the first: 18 in all.
      const characterId = await createSeedCharacter(ctx, "fighter", {
        abilities: { Intelligence: 10 },
        fields: { [CHARACTER_XP]: 3000 },
      });
      const levelIds = await addClassLevels(db, ctx, characterId, "Fighter", [1, 2, 3], [10, 8, 7]);
      await addSkills(db, ctx, levelIds, [
        { levelIndex: 0, skillName: "Climb", rank: 4 },
        { levelIndex: 0, skillName: "Intimidate", rank: 4 },
        { levelIndex: 0, skillName: "Jump", rank: 4 },
        { levelIndex: 1, skillName: "Swim", rank: 1 },
        { levelIndex: 1, skillName: "Spot", rank: 1 },
        { levelIndex: 2, skillName: "Climb", rank: 2 },
        { levelIndex: 2, skillName: "Spot", rank: 2 },
      ]);

      const detailed = await buildAs(DetailedCharacter, (await Characters.findOne(db, { id: characterId }))!);
      expect(detailed.components.skills.getSkillBudget()).toMatchObject({
        total: 18,
        spent: 18,
        available: 0,
      });
      expect(
        detailed.validate().issues.filter((i) => i.category === "skills" && /skill point/.test(i.message)),
      ).toEqual([]);
    });
  });

  describe("the ruleset's view", () => {
    test("each flow composes it once, and builds the character in it", async () => {
      const { session, character, klass, featAptitude, spellAptitude } = await setupRuleset();
      await withRulesetScope(db, character.rulesetId, async () => {});
      const scope = await measure(() => withRulesetScope(db, character.rulesetId, async () => {}));
      const once = scope.timing.cacheHits + scope.timing.cacheMisses;
      const plan = levelUpPlan([planned(klass.id, 1)]);
      const flows: [string, () => Promise<unknown>][] = [
        ["plan", () => getPlanAnswer(session, character.id, plan)],
        ["classes", () => getStepOptions(session, character.id, "class-plan", { steps: {} }, {}, page)],
        ["feats", () => getStepOptions(session, character.id, "feats", plan, { pool: featAptitude.id }, page)],
        ["spells", () => getStepOptions(session, character.id, "spells", plan, { pool: spellAptitude.id }, page)],
        ["finalize", () => addOneLevel(session, character.id, klass.id, 1, 8, null, {}, {}, {}, true)],
        ["remove", () => CharacterAdvancementsService.removeAdvancement(session, character.id)],
      ];
      for (const [flow, run] of flows) {
        const { timing } = await measure(run);
        expect({ flow, composed: timing.cacheHits + timing.cacheMisses }).toEqual({ flow, composed: once });
      }
    });

    test("an edited level's builds compose it once", async () => {
      const { session, character, klass } = await setupRuleset();
      const level = await addOneLevel(session, character.id, klass.id, 1, 8, null, {}, {}, {}, true);
      await withRulesetScope(db, character.rulesetId, async () => {});
      const scope = await measure(() => withRulesetScope(db, character.rulesetId, async () => {}));
      const { timing } = await measure(() =>
        CharacterAdvancementsService.updateSavedAdvancement(
          session,
          character.id,
          level.id,
          levelEditPlan({ hp: 6 }),
          true,
        ),
      );
      expect(timing.cacheHits + timing.cacheMisses).toBe(scope.timing.cacheHits + scope.timing.cacheMisses);
    });
  });

  describe("removing a level", () => {
    test("removes the last one taken, with its picks, even when an earlier one is higher", async () => {
      const ctx = await getSeedCtx();
      const characterId = await createSeedCharacter(ctx, "fighter", { fields: { [CHARACTER_XP]: 3000 } });
      const classLevel = async (klass: string, level: number) =>
        (await findClassLevel(ctx.classMap.pc[klass], level))!.id;
      const fighter2 = await createAdvancement(db, DND35_BASE_RULES, characterId, {
        entryId: await classLevel("Fighter", 2),
        picks: [{ step: "hp", amount: 10 }],
      });
      const rogue1 = await createAdvancement(db, DND35_BASE_RULES, characterId, {
        entryId: await classLevel("Rogue", 1),
        picks: [{ step: "hp", amount: 6 }],
      });
      await addSkills(db, ctx, [rogue1.id], [{ levelIndex: 0, skillName: "Hide", rank: 4 }]);
      await addFeats(db, ctx, [rogue1.id], [{ levelIndex: 0, featName: "Dodge", aptitude: "General" }]);

      expect(await CharacterAdvancementsService.removeAdvancement(session, characterId)).toMatchObject({
        success: true,
      });
      expect(await CharacterAdvancements.findMany(db, { characterId })).toMatchObject([{ id: fighter2.id }]);
      expect(await findPicks("skills", [rogue1.id])).toEqual([]);
      expect(await findPicks("feats", [rogue1.id])).toEqual([]);
    });
  });

  describe("the order of a character's levels", () => {
    test("numbers them in the order they were made, though the test's one transaction made them at one time", async () => {
      const { ctx, characterId, levelIds } = await setupMulticlass(2);
      const positions = async () =>
        (await CharacterAdvancements.findMany(db, { characterId })).map((level) => [level.id, level.position]);
      expect(await positions()).toEqual(levelIds.map((id, index) => [id, index + 1]));
      // The last one goes, and the next takes its place
      await CharacterAdvancementsService.removeAdvancement(session, characterId);
      const [fighter2] = await addClassLevels(db, ctx, characterId, "Fighter", [2], [8]);
      expect(await positions()).toEqual([...levelIds.slice(0, 2).map((id, index) => [id, index + 1]), [fighter2, 3]]);
    });

    test("runs a character's level flows one at a time: a removal waits for the flow that holds the character", async () => {
      const kael = await findSeededCharacter("Kael Stormborn");
      const levels = await CharacterAdvancements.findMany(db, { characterId: kael.id });
      await runWhileLocked(
        lockPool,
        (blockerDb) => Locks.lockCharacters(blockerDb, { ids: [kael.id] }, "update"),
        () => CharacterAdvancementsService.removeAdvancement(session, kael.id),
      );
      expect(await CharacterAdvancements.findMany(db, { characterId: kael.id })).toEqual(levels.slice(0, -1));
    });
  });
});
