import { describe, expect, test } from "bun:test";

import { eq } from "drizzle-orm";

import * as r from "@/content/core/builders/customization/requirements.ts";
import type { ClassSeed } from "@/content/dnd3.5/builders/classes/types.ts";
import { feat } from "@/content/dnd3.5/builders/feats/possession.ts";
import type { Dnd35ItemSeed } from "@/content/dnd3.5/builders/items/types.ts";
import type { RaceSeed } from "@/content/dnd3.5/builders/races/types.ts";
import type { LeveledSpellSeed } from "@/content/dnd3.5/builders/spells/types.ts";
import { ALL_CLASSES as SRD_CLASSES } from "@/content/dnd3.5/generated/srd/classes/index.ts";
import type { Dnd35SeedContext as SeedContext } from "@/database/seeders/dnd3.5/Dnd35ContentSeeder.ts";
import { findSpellcastingClass } from "@/database/seeders/dnd3.5/spellTable.ts";
import { requirementsInCustomization } from "@/drizzle/schema.ts";
import { type Feat, type Item, type Klass, type Race, type Spell } from "@/engine/rulesets/dnd3.5/index.ts";
import { db } from "@/server/database/index.ts";
import { Entities, EntityLinks, EntitySnapshots } from "@/server/repositories/index.ts";
import {
  CLASS_CASTER_TYPE,
  CLASS_HD,
  CLASS_LEVEL_BAB,
  CLASS_LEVEL_SKILL_POINTS,
  FEAT_FAMILY,
  FEAT_SELECTABLE,
  FEAT_STACKABLE,
  ITEM_COST_GP,
  ITEM_IS_TEMPLATE,
  ITEM_SLOT,
  ITEM_TYPE,
  ITEM_WEIGHT,
  RACE_BASE_SPEED,
  RACE_SIZE,
  SPELL_SAVE_EFFECT,
  SPELL_SCHOOL,
  WEAPON_BASE_DAMAGE,
} from "@/vocabulary/dnd3.5/fields/index.ts";

import { describeCustomizations, freshExtensionSeeder, freshSeeder, namesOf } from "./freshSeed.ts";

/**
 * The class level each spell level opens at, the first at the first: 1, 3, 5…
 *
 * Full casters, whose spell level N opens at class level 2N - 1: a domain's spells open with the cleric's, a school's
 * slots with the wizard's.
 */
const CLERIC = findSpellcastingClass(SRD_CLASSES, "Cleric");
const WIZARD = findSpellcastingClass(SRD_CLASSES, "Wizard");

function feats(...names: string[]) {
  return names.map((name) => ({ name, description: "", aptitudes: [] }));
}

/**
 * A spell list's spells known at each spell level, as `describeCustomizations` reads it, gated from the second on by
 * `classTarget`.
 */
function gatedKnown(list: string, classTarget: string) {
  return Array.from({ length: 9 }, (_, i) => {
    const gate = i === 0 ? "" : `\n  if 1 ${classTarget} greater_than_or_equal ${2 * i + 1}`;
    return `aptitudes.${list}.${i + 1}.allowed set -1 number${gate}`;
  });
}

/**
 * A spell list's slot at each spell level, cantrips too, as `describeCustomizations` reads it, gated from the second on
 * by `classTarget`.
 */
function gatedSlots(list: string, classTarget: string) {
  return Array.from({ length: 10 }, (_, level) => {
    const gate = level <= 1 ? "" : `\n  if 1 ${classTarget} greater_than_or_equal ${2 * level - 1}`;
    return [
      `aptitudes.${list}.${level}.allowed set -1 number${gate}`,
      `aptitudes.${list}.${level}.uses add 1 number${gate}`,
    ];
  }).flat();
}

function item(name: string, seed: Partial<Dnd35ItemSeed> = {}): Dnd35ItemSeed {
  return {
    name,
    description: "",
    ...seed,
    fields: { [ITEM_WEIGHT]: 1, [ITEM_COST_GP]: 1, [ITEM_TYPE]: "Gear", ...seed.fields },
  };
}

function klass(name: string, fields: Partial<ClassSeed> = {}): ClassSeed {
  return {
    name,
    description: "",
    fields: { [CLASS_HD]: 8 },
    levels: 1,
    skillPoints: 2,
    bab: "poor",
    saves: { fortitude: "poor", reflex: "poor", will: "poor" },
    classSkills: [],
    ...fields,
  };
}

/** A level's fields: its base attack and skill points. */
function levelFields(bab: number, skillPoints: number) {
  return [`${CLASS_LEVEL_BAB} ${bab}`, `${CLASS_LEVEL_SKILL_POINTS} ${skillPoints}`];
}

function race(name: string, seed: Partial<RaceSeed> = {}): RaceSeed {
  return {
    name,
    description: "",
    ...seed,
    fields: { [RACE_SIZE]: "Medium", [RACE_BASE_SPEED]: 30, ...seed.fields },
  };
}

function spell(name: string, level: number, fields: Partial<LeveledSpellSeed> = {}): LeveledSpellSeed {
  return {
    name,
    description: "",
    level,
    aptitudes: [],
    fields: {},
    ...fields,
  };
}

async function aptitudesOfFeat(ctx: SeedContext, featId: string) {
  const aptitudes = namesOf(ctx.aptMap);
  return (await EntityLinks.findMany(db, { fromIds: [featId], role: "listedIn" }))
    .map((link) => aptitudes[link.toId])
    .sort();
}

/** Each level's fields (base attack, skill points), saves, modifiers, requirements and granted feats. */
async function levelsOf(ctx: SeedContext, levelIds: Record<number, string>) {
  const saves = namesOf(ctx.saveMap);
  const feats = namesOf(ctx.featMap);
  const aptitudes = namesOf(ctx.aptMap);
  const ids = Object.values(levelIds);
  const levelSaves = await EntityLinks.findMany(db, { fromIds: ids, role: "baseBonus" });
  const granted = await EntityLinks.findMany(db, { fromIds: ids, role: "grants" });
  const levels = [];
  for (const [level, id] of Object.entries(levelIds)) {
    const { fields, modifiers, requirements } = await describeCustomizations(id);
    levels.push({
      level: Number(level),
      fields,
      saves: Object.fromEntries(levelSaves.filter((s) => s.fromId === id).map((s) => [saves[s.toId], s.amount])),
      modifiers,
      requirements,
      feats: granted
        .filter((g) => g.fromId === id && g.toType === "feats")
        .map((g) => `${feats[g.toId]} in ${aptitudes[g.viaId!]}${g.free ? ", free" : ""}`)
        .sort(),
    });
  }
  return levels;
}

/** A kind's records (`type`), as its repository reads them: an entity's (`id`), or a ruleset's own (`rulesetId`). */
async function rowsOf<R extends { id: string }>(type: string, where: { id: string } | { rulesetId: string }) {
  return await Entities.findMany<R>(
    db,
    "id" in where ? { entityType: type, ids: [where.id] } : { entityType: type, rulesetIds: [where.rulesetId] },
  );
}

/** The spell lists a spell is in, "aptitude level" each. */
async function spellListsOf(ctx: SeedContext, spellId: string) {
  const aptitudes = namesOf(ctx.aptMap);
  return (await EntityLinks.findMany(db, { fromIds: [spellId], role: "listedIn" }))
    .map((link) => `${aptitudes[link.toId]} ${link.tier}`)
    .sort();
}

describe("Seeding", () => {
  test("numbers an entity's requirements by their place in the tree", async () => {
    const seeder = await freshSeeder();
    await seeder.seedFeats([
      {
        name: "Test Spring Attack",
        description: "",
        aptitudes: [],
        requirements: [
          r.eq(feat("Dodge")),
          r.or(r.gte("combat.bab", 4), r.and(r.eq(feat("Mobility")), r.gte("skills.tumble.ranks", 5))),
        ],
      },
    ]);
    const rows = await db
      .select()
      .from(requirementsInCustomization)
      .where(eq(requirementsInCustomization.entityId, seeder.ctx.featMap["Test Spring Attack"]));
    expect(rows.map((row) => `${row.entityType} ${row.level} ${row.target ?? row.chainingOperator}`).sort()).toEqual([
      "feats 1 feats.dodge.possessed",
      "feats 2 or",
      "feats 2.1 combat.bab",
      "feats 2.2 and",
      "feats 2.2.1 feats.mobility.possessed",
      "feats 2.2.2 skills.tumble.ranks",
    ]);
  });

  describe("abilities", () => {
    test("seeds them and names them", async () => {
      const seeder = await freshSeeder();
      await seeder.seedAbilities([
        { name: "Strength", description: "" },
        { name: "Force Points", description: "" },
      ]);
      expect(Object.keys(seeder.ctx.abilityMap).sort()).toEqual(["Force Points", "Strength"]);
    });

    test("refuses two whose names share a slug, or one whose name has none, seeding none of them", async () => {
      const seeder = await freshSeeder();
      const seed = (...names: string[]) => seeder.seedAbilities(names.map((name) => ({ name, description: "" })));
      await expect(seed("Force Points", "Strength", "Force-Points")).rejects.toThrow(
        "The abilities Force Points and Force-Points share the slug forcepoints",
      );
      await expect(seed("½ ★")).rejects.toThrow("The ability ½ ★ has no slug");
      expect(seeder.ctx.abilityMap).toEqual({});
    });

    test("refuses one whose slug an ability the ruleset has already takes", async () => {
      const seeder = await freshSeeder({ named: true });
      await expect(seeder.seedAbilities([{ name: "STRENGTH", description: "" }])).rejects.toThrow(
        "The abilities Strength and STRENGTH share the slug strength",
      );
    });
  });

  describe("feats", () => {
    test("seeds them with their defaults, aptitudes and customizations, a modifier's requirements its own, and names them", async () => {
      const seeder = await freshSeeder();
      const ctx = seeder.ctx;
      await seeder.seedAptitudes(["General", "Fighter Bonus Feat"]);
      await seeder.seedFeats([
        {
          name: "Test Dodge",
          description: "Dodge",
          aptitudes: ["General", "Fighter Bonus Feat"],
          requirements: [r.gte("abilities.dexterity.score", 13)],
          modifiers: [
            { target: "combat.ac.dodge", operator: "add", value: "1", valueType: "number" },
            {
              target: "combat.ac.dodge",
              operator: "add",
              value: "4",
              valueType: "number",
              requirements: [r.or(r.eq(feat("Mobility")), r.gte("combat.bab", 6))],
            },
          ],
          fields: { [FEAT_FAMILY]: ["Dodge"] },
        },
        {
          name: "Test Toughness",
          description: "",
          aptitudes: [],
          fields: { [FEAT_STACKABLE]: true, [FEAT_SELECTABLE]: false },
        },
      ]);

      const rows = await rowsOf<Feat>("feats", { rulesetId: ctx.rulesetId });
      expect(
        rows
          .map(({ id, name, description, fields }) => ({
            named: ctx.featMap[name] === id,
            name,
            description,
            fields: { [FEAT_STACKABLE]: fields[FEAT_STACKABLE], [FEAT_SELECTABLE]: fields[FEAT_SELECTABLE] },
          }))
          .sort((a, b) => a.name.localeCompare(b.name)),
      ).toEqual([
        {
          named: true,
          name: "Test Dodge",
          description: "Dodge",
          fields: { [FEAT_STACKABLE]: false, [FEAT_SELECTABLE]: true },
        },
        {
          named: true,
          name: "Test Toughness",
          description: "",
          fields: { [FEAT_STACKABLE]: true, [FEAT_SELECTABLE]: false },
        },
      ]);
      expect(await aptitudesOfFeat(ctx, ctx.featMap["Test Dodge"])).toEqual(["Fighter Bonus Feat", "General"]);
      expect(await describeCustomizations(ctx.featMap["Test Dodge"])).toEqual({
        requirements: ["1 abilities.dexterity.score greater_than_or_equal 13"],
        modifiers: [
          "combat.ac.dodge add 1 number",
          "combat.ac.dodge add 4 number\n  if 1 or\n  if 1.1 feats.mobility.possessed equal true\n  if 1.2 combat.bab greater_than_or_equal 6",
        ],
        fields: ["FEAT_FAMILY Dodge", "FEAT_STACKABLE false"],
      });
      expect(await describeCustomizations(ctx.featMap["Test Toughness"])).toEqual({
        requirements: [],
        modifiers: [],
        fields: ["FEAT_STACKABLE true"],
      });
    });

    test("refuses an aptitude that isn't seeded", async () => {
      const seeder = await freshSeeder();
      await expect(seeder.seedFeats([{ name: "Test Feat", description: "", aptitudes: ["Nope"] }])).rejects.toThrow(
        `Test Feat's aptitude: "Nope" isn't seeded`,
      );
    });
  });

  describe("a class", () => {
    test("seeds its levels: base attack, saves, skill points, spell slots, picks, modifiers, granted feats, and what it takes to reach the first", async () => {
      const seeder = await freshSeeder({ named: true });
      const ctx = seeder.ctx;
      await seeder.seedAptitudes(["Test Class Feature", "Test Bonus Feat"]);
      await seeder.seedFeats(feats("Test Evasion", "Test Proficiency", "Test Bonus"));
      const { classId, levelIds } = await seeder.seedClass(
        klass("Test Mage", {
          description: "A mage",
          fields: { [CLASS_HD]: 6, [CLASS_CASTER_TYPE]: "Arcane" },
          links: { bonusSpellAbility: "Charisma" },
          levels: 3,
          skillPoints: 4,
          bab: "medium",
          saves: { fortitude: "good", reflex: "poor", will: "good" },
          classSkills: ["Climb", "Spot"],
          requirements: [r.or(r.gte("combat.bab", 2), r.gte("skills.spot.ranks", 4))],
          classFeatureAptitude: "Test Class Feature",
          classFeatures: [[2, "Test Evasion"]],
          proficiencies: ["Test Proficiency"],
          freeFeats: [[3, "Test Bonus", "Test Bonus Feat"]],
          aptitudePicks: [{ levels: [1, 3], target: "aptitudes.testbonusfeat.allowed" }],
          modifiers: [{ level: 2, target: "combat.ac.misc", operator: "add", value: "1", valueType: "number" }],
          spells: {
            slug: "testmagespells",
            perDay: [
              [3, 1],
              [4, 2],
              [4, 2, 1],
            ],
            known: [
              [4, 2],
              [5, 2],
              [5, 3, 1],
            ],
          },
          casterLevelAdvancement: { type: "dual", levels: [2] },
        }),
      );

      const [row] = await rowsOf<Klass>("classes", { id: classId });
      expect(row).toMatchObject({
        rulesetId: ctx.rulesetId,
        name: "Test Mage",
        description: "A mage",
        fields: { [CLASS_HD]: 6 },
        partition: "pc",
      });
      expect(await describeCustomizations(classId)).toEqual({
        requirements: [],
        modifiers: [],
        fields: [`bonusSpellAbility ${ctx.abilityMap["Charisma"]}`, `${CLASS_CASTER_TYPE} Arcane`].sort(),
      });
      const skills = namesOf(ctx.skillMap);
      expect(
        (await EntityLinks.findMany(db, { fromIds: [classId], role: "classSkill" })).map((s) => skills[s.toId]).sort(),
      ).toEqual(["Climb", "Spot"]);

      const slot = (spellLevel: number, kind: string, operator: string, value: number) =>
        `aptitudes.testmagespells.${spellLevel}.${kind} ${operator} ${value} number`;
      expect(await levelsOf(ctx, levelIds)).toEqual([
        {
          level: 1,
          fields: levelFields(0, 4),
          saves: { Fortitude: 2, Reflex: 0, Will: 2 },
          modifiers: [
            "aptitudes.testbonusfeat.allowed add 1 number",
            slot(0, "allowed", "add", 4),
            slot(0, "uses", "add", 3),
            slot(1, "allowed", "add", 2),
            slot(1, "uses", "add", 1),
          ].sort(),
          requirements: [
            "1 or",
            "1.1 combat.bab greater_than_or_equal 2",
            "1.2 skills.spot.ranks greater_than_or_equal 4",
          ],
          feats: ["Test Proficiency in General, free"],
        },
        {
          level: 2,
          fields: levelFields(1, 4),
          saves: { Fortitude: 3, Reflex: 0, Will: 3 },
          modifiers: [
            "aptitudes.bonusarcanecasterlevel.allowed add 1 number",
            "aptitudes.bonusdivinecasterlevel.allowed add 1 number",
            "combat.ac.misc add 1 number",
            slot(0, "allowed", "add", 1),
            slot(0, "uses", "add", 1),
            slot(1, "uses", "add", 1),
          ].sort(),
          requirements: [],
          feats: ["Test Evasion in Test Class Feature, free"],
        },
        {
          level: 3,
          fields: levelFields(2, 4),
          saves: { Fortitude: 3, Reflex: 1, Will: 3 },
          modifiers: [
            "aptitudes.testbonusfeat.allowed add 1 number",
            slot(1, "allowed", "add", 1),
            slot(2, "allowed", "add", 1),
            slot(2, "uses", "add", 1),
          ].sort(),
          requirements: [],
          feats: ["Test Bonus in Test Bonus Feat, free"],
        },
      ]);
    });

    test("that gives no base attack, saves or skill points, a bonded creature's: its levels hold their fields' defaults and no saves", async () => {
      const seeder = await freshSeeder({ named: true });
      const { classId, levelIds } = await seeder.seedClass({
        name: "Test Companion",
        description: "",
        fields: { [CLASS_HD]: 8 },
        levels: 2,
        classSkills: [],
        partition: "animalcompanion",
      });
      expect((await rowsOf<Klass>("classes", { id: classId }))[0].partition).toBe("animalcompanion");
      const levels = await levelsOf(seeder.ctx, levelIds);
      expect(levels.map(({ level, fields, saves }) => ({ level, fields, saves }))).toEqual([
        { level: 1, fields: levelFields(0, 0), saves: {} },
        { level: 2, fields: levelFields(0, 0), saves: {} },
      ]);
    });

    test("that knows every spell it casts can prepare any at each spell level it opens, from the first when it has no cantrips", async () => {
      const seeder = await freshSeeder({ named: true });
      const ctx = seeder.ctx;
      const { classId, levelIds } = await seeder.seedClass(
        klass("Test Healer", {
          levels: 3,
          bab: "good",
          partition: "npc",
          spells: { slug: "testhealerspells", perDay: [[1], [2], [2, 1]], knowAll: true, noCantrips: true },
        }),
      );
      expect((await rowsOf<Klass>("classes", { id: classId }))[0].partition).toBe("npc");
      expect(await describeCustomizations(classId)).toEqual({ requirements: [], modifiers: [], fields: [] });
      const levels = await levelsOf(ctx, levelIds);
      expect(levels.map(({ level, fields, modifiers }) => ({ level, fields, modifiers }))).toEqual([
        {
          level: 1,
          fields: levelFields(1, 2),
          modifiers: [
            "aptitudes.testhealerspells.1.allowed set -1 number",
            "aptitudes.testhealerspells.1.uses add 1 number",
          ],
        },
        { level: 2, fields: levelFields(2, 2), modifiers: ["aptitudes.testhealerspells.1.uses add 1 number"] },
        {
          level: 3,
          fields: levelFields(3, 2),
          modifiers: [
            "aptitudes.testhealerspells.2.allowed set -1 number",
            "aptitudes.testhealerspells.2.uses add 1 number",
          ],
        },
      ]);
    });

    test("refuses a class skill or a granted feat that isn't seeded", async () => {
      const seeder = await freshSeeder({ named: true });
      await seeder.seedAptitudes(["Test Class Feature"]);
      await expect(seeder.seedClass(klass("Test Skilled", { classSkills: ["Nope"] }))).rejects.toThrow(
        `Test Skilled's class skill: "Nope" isn't seeded`,
      );
      await expect(
        seeder.seedClass(
          klass("Test Featured", {
            levels: 2,
            classFeatureAptitude: "Test Class Feature",
            classFeatures: [[2, "Nope"]],
          }),
        ),
      ).rejects.toThrow(`Test Featured's class feature at level 2: "Nope" isn't seeded`);
    });
  });

  test("seeds items as stored, each made from the template its link names, wherever it stands among them", async () => {
    const seeder = await freshSeeder();
    const ctx = seeder.ctx;
    expect(await seeder.seedItems("items", [])).toEqual({});
    const ids = await seeder.seedItems("items", [
      item("Test Flaming Blade", {
        fields: { [ITEM_TYPE]: "Weapon", [ITEM_SLOT]: "Main Hand" },
        links: { madeFrom: "Test Blade" },
        modifiers: [{ target: "weapon.tohit.misc", operator: "add", value: "1", valueType: "number" }],
      }),
      item("Test Blade", {
        fields: {
          [ITEM_TYPE]: "Weapon",
          [ITEM_SLOT]: "Main Hand",
          [ITEM_IS_TEMPLATE]: true,
          [WEAPON_BASE_DAMAGE]: "1d8",
        },
        requirements: [r.eq(feat("Martial Weapon Proficiency"))],
      }),
      item("Test Rope"),
    ]);

    const names = namesOf(ids);
    const rows = await rowsOf<Item>("items", { rulesetId: ctx.rulesetId });
    expect(
      rows
        .map(({ name, fields, links }) => ({
          name,
          fields: { [ITEM_IS_TEMPLATE]: fields[ITEM_IS_TEMPLATE], [ITEM_SLOT]: fields[ITEM_SLOT] },
          // Its template by name, as the seed names it
          links: { madeFrom: links.madeFrom ? names[links.madeFrom] : null },
        }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    ).toEqual([
      { name: "Test Blade", fields: { [ITEM_IS_TEMPLATE]: true, [ITEM_SLOT]: "Main Hand" }, links: { madeFrom: null } },
      {
        name: "Test Flaming Blade",
        fields: { [ITEM_IS_TEMPLATE]: false, [ITEM_SLOT]: "Main Hand" },
        links: { madeFrom: "Test Blade" },
      },
      { name: "Test Rope", fields: { [ITEM_IS_TEMPLATE]: false, [ITEM_SLOT]: "Other" }, links: { madeFrom: null } },
    ]);
    expect(await describeCustomizations(ids["Test Blade"])).toEqual({
      requirements: ["1 feats.martialweaponproficiency.possessed equal true"],
      modifiers: [],
      fields: ["WEAPON_BASE_DAMAGE 1d8"],
    });
    expect(await describeCustomizations(ids["Test Flaming Blade"])).toEqual({
      requirements: [],
      modifiers: ["weapon.tohit.misc add 1 number"],
      fields: [],
    });
  });

  test("refuses an item made from one it doesn't seed, from one that isn't a template or a template of another type, and a template made from any", async () => {
    const seed = async (...items: Dnd35ItemSeed[]) => await (await freshSeeder()).seedItems("items", items);
    const blade = item("Test Blade", { fields: { [ITEM_TYPE]: "Weapon", [ITEM_IS_TEMPLATE]: true } });
    await expect(seed(item("Test Lost", { links: { madeFrom: "Test Nothing" } }))).rejects.toThrow(
      `Test Lost's madeFrom: "Test Nothing" isn't seeded`,
    );
    await expect(seed(item("Test Rope"), item("Test Knot", { links: { madeFrom: "Test Rope" } }))).rejects.toThrow(
      `Test Knot's madeFrom: "Test Rope" isn't a template`,
    );
    await expect(seed(blade, item("Test Gear", { links: { madeFrom: "Test Blade" } }))).rejects.toThrow(
      `Test Gear: item type Gear can't be based on the Weapon template "Test Blade"`,
    );
    const copy = item("Test Copy", { fields: { [ITEM_TYPE]: "Weapon", [ITEM_IS_TEMPLATE]: true } });
    await expect(seed(blade, { ...copy, links: { madeFrom: "Test Blade" } })).rejects.toThrow(
      "Test Copy: a template item can't be made from another (its madeFrom)",
    );
  });

  test("refuses a name its ruleset doesn't seed: a save's or a skill's ability, a class's, a spell's save", async () => {
    const seeder = await freshSeeder();
    const nothing = "Test Nothing";
    await expect(
      seeder.seedSaves([{ name: "Test Save", description: "", links: { keyAbility: nothing } }]),
    ).rejects.toThrow(`Test Save's key ability: "${nothing}" isn't seeded`);
    await expect(
      seeder.seedSkills([{ name: "Test Skill", description: "", links: { keyAbility: nothing } }]),
    ).rejects.toThrow(`Test Skill's key ability: "${nothing}" isn't seeded`);
    await expect(seeder.seedClass(klass("Test Class", { links: { bonusSpellAbility: nothing } }))).rejects.toThrow(
      `Test Class's bonusSpellAbility: "${nothing}" isn't seeded`,
    );
    await expect(seeder.seedSpells([spell("Test Bolt", 1, { links: { resistedBy: nothing } })])).rejects.toThrow(
      `Test Bolt's save: "${nothing}" isn't seeded`,
    );
  });

  test("seeds spells with their saving throw, once in each spell list the ruleset has, and adds them to more", async () => {
    const seeder = await freshSeeder({ named: true });
    const ctx = seeder.ctx;
    await seeder.seedAptitudes(["Test Arcane Spells", "Test Divine Spells"]);
    await seeder.seedSpells([
      spell("Test Bolt", 3, {
        aptitudes: ["Test Arcane Spells", "Test Divine Spells", "Test Unknown Spells"],
        aptitudeLevels: { "Test Divine Spells": 4 },
        fields: { [SPELL_SCHOOL]: "Evocation", [SPELL_SAVE_EFFECT]: "half" },
        links: { resistedBy: "Reflex" },
      }),
      spell("Test Charm", 1, {
        aptitudes: ["Test Arcane Spells", "Test Arcane Spells"],
        fields: { [SPELL_SAVE_EFFECT]: "negates" },
        links: { resistedBy: "Will" },
      }),
      // A saving throw of None: no save, nor its effect
      spell("Test Ward", 0),
      spell("Test Wish", 9, { fields: { [SPELL_SAVE_EFFECT]: "See text" } }),
      spell("Test Light", 0),
    ]);

    const saves = namesOf(ctx.saveMap);
    const spells = await rowsOf<Spell>("spells", { rulesetId: ctx.rulesetId });
    expect(
      spells
        .map(({ id, name, fields, links }) => ({
          named: ctx.spellMap[name] === id,
          name,
          fields: { [SPELL_SAVE_EFFECT]: fields[SPELL_SAVE_EFFECT] ?? null },
          // Its save by name, as the seed names it
          links: { resistedBy: links.resistedBy ? saves[links.resistedBy] : null },
        }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    ).toEqual([
      { named: true, name: "Test Bolt", fields: { [SPELL_SAVE_EFFECT]: "half" }, links: { resistedBy: "Reflex" } },
      { named: true, name: "Test Charm", fields: { [SPELL_SAVE_EFFECT]: "negates" }, links: { resistedBy: "Will" } },
      { named: true, name: "Test Light", fields: { [SPELL_SAVE_EFFECT]: null }, links: { resistedBy: null } },
      { named: true, name: "Test Ward", fields: { [SPELL_SAVE_EFFECT]: null }, links: { resistedBy: null } },
      { named: true, name: "Test Wish", fields: { [SPELL_SAVE_EFFECT]: "See text" }, links: { resistedBy: null } },
    ]);
    expect(await spellListsOf(ctx, ctx.spellMap["Test Bolt"])).toEqual([
      "Test Arcane Spells 3",
      "Test Divine Spells 4",
    ]);
    expect(await spellListsOf(ctx, ctx.spellMap["Test Charm"])).toEqual(["Test Arcane Spells 1"]);
    expect((await describeCustomizations(ctx.spellMap["Test Bolt"])).fields).toEqual([`${SPELL_SCHOOL} Evocation`]);

    await seeder.linkSpell(ctx.spellMap["Test Charm"], [
      { toId: ctx.aptMap["Test Arcane Spells"], tier: 5 },
      { toId: ctx.aptMap["Test Divine Spells"], tier: 2 },
      { toId: ctx.aptMap["Test Divine Spells"], tier: 7 },
    ]);
    expect(await spellListsOf(ctx, ctx.spellMap["Test Charm"])).toEqual([
      "Test Arcane Spells 1",
      "Test Divine Spells 2",
    ]);
  });

  test("seeds races as stored, each in its partition, else a character's", async () => {
    const seeder = await freshSeeder();
    const ctx = seeder.ctx;
    const dexterity = { target: "abilities.dexterity.score", operator: "add", value: "2", valueType: "number" };
    await seeder.seedRaces([
      race("Test Elf", { modifiers: [dexterity] }),
      race("Test Hawk", { fields: { [RACE_SIZE]: "Tiny", [RACE_BASE_SPEED]: 10 }, partition: "familiar" }),
      race("Test Steed", { fields: { [RACE_SIZE]: "Large" }, partition: "mount" }),
    ]);

    const rows = await rowsOf<Race>("races", { rulesetId: ctx.rulesetId });
    expect(
      rows
        .map(({ name, fields, partition }) => ({
          name,
          fields: { [RACE_SIZE]: fields[RACE_SIZE], [RACE_BASE_SPEED]: fields[RACE_BASE_SPEED] },
          partition,
        }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    ).toEqual([
      { name: "Test Elf", fields: { [RACE_SIZE]: "Medium", [RACE_BASE_SPEED]: 30 }, partition: "pc" },
      { name: "Test Hawk", fields: { [RACE_SIZE]: "Tiny", [RACE_BASE_SPEED]: 10 }, partition: "familiar" },
      { name: "Test Steed", fields: { [RACE_SIZE]: "Large", [RACE_BASE_SPEED]: 30 }, partition: "mount" },
    ]);
    expect((await describeCustomizations(rows.find((row) => row.name === "Test Elf")!.id)).modifiers).toEqual([
      "abilities.dexterity.score add 2 number",
    ]);
  });

  test("seeds a cleric domain: a feat in Cleric Domain whose spell list is known as the cleric casts each level and joins the cleric's, with the domain's spells", async () => {
    const seeder = await freshSeeder();
    const ctx = seeder.ctx;
    await seeder.seedAptitudes(["Cleric Domain"]);
    await seeder.seedSpells([spell("Test Bless", 1), spell("Test Aid", 2)]);
    const classSkill = { target: "skills.spot.innate", operator: "set", value: "true", valueType: "boolean" };
    await seeder.seedDomains(
      [
        {
          name: "Test Luck",
          description: "Luck",
          modifiers: [classSkill],
          spells: [
            { name: "Test Bless", level: 1 },
            { name: "Test Aid", level: 2 },
            { name: "Test Aid", level: 2 },
            { name: "Test Missing", level: 3 },
          ],
        },
      ],
      CLERIC,
    );

    const featId = ctx.featMap["Test Luck Domain"];
    const [feat] = await rowsOf<Feat>("feats", { id: featId });
    expect(feat.description).toBe("Luck");
    expect(await aptitudesOfFeat(ctx, featId)).toEqual(["Cleric Domain"]);
    expect(await describeCustomizations(featId)).toEqual({
      requirements: [],
      modifiers: [
        ...gatedKnown("testluckdomainspells", "classes.cleric.level"),
        "aptitudes.testluckdomainspells.joinsclasslist set true boolean",
        "skills.spot.innate set true boolean",
      ].sort(),
      fields: ["FEAT_STACKABLE false"],
    });
    expect(await spellListsOf(ctx, ctx.spellMap["Test Bless"])).toEqual(["Test Luck Domain Spells 1"]);
    expect(await spellListsOf(ctx, ctx.spellMap["Test Aid"])).toEqual(["Test Luck Domain Spells 2"]);
  });

  test("gives a wizard school's specialist feat its spell list, of the school's wizard spells", async () => {
    const seeder = await freshSeeder();
    const ctx = seeder.ctx;
    await seeder.seedAptitudes([
      "Wizard Spells",
      "Wizard Specialization",
      "Evocation Specialist Spells",
      "Universal Specialist Spells",
    ]);
    await seeder.seedFeats([{ name: "Evocation Specialist", description: "", aptitudes: ["Wizard Specialization"] }]);
    await seeder.seedSpells([
      spell("Test Bolt", 3, { aptitudes: ["Wizard Spells"], fields: { [SPELL_SCHOOL]: "Evocation" } }),
      spell("Test Flame", 2, { fields: { [SPELL_SCHOOL]: "Evocation" } }),
      spell("Test Mirror", 2, { aptitudes: ["Wizard Spells"], fields: { [SPELL_SCHOOL]: "Illusion" } }),
      spell("Test Detect", 0, { aptitudes: ["Wizard Spells"], fields: { [SPELL_SCHOOL]: "Universal" } }),
    ]);
    await seeder.seedWizardSchools(
      [
        { name: "Evocation", description: "", prohibitedSchoolCount: 1 },
        { name: "Illusion", description: "", prohibitedSchoolCount: 1 },
      ],
      WIZARD,
    );

    expect((await describeCustomizations(ctx.featMap["Evocation Specialist"])).modifiers).toEqual(
      gatedSlots("evocationspecialistspells", "classes.wizard.level").sort(),
    );
    expect({
      bolt: await spellListsOf(ctx, ctx.spellMap["Test Bolt"]),
      flame: await spellListsOf(ctx, ctx.spellMap["Test Flame"]),
      mirror: await spellListsOf(ctx, ctx.spellMap["Test Mirror"]),
      detect: await spellListsOf(ctx, ctx.spellMap["Test Detect"]),
    }).toEqual({
      bolt: ["Evocation Specialist Spells 3", "Wizard Spells 3"],
      flame: [],
      mirror: ["Wizard Spells 2"],
      detect: ["Wizard Spells 0"],
    });
  });

  test("seeds a bonded creature: its aptitudes, feats, races and class, each in its partition", async () => {
    const seeder = await freshSeeder({ named: true });
    const ctx = seeder.ctx;
    await seeder.seedBond({
      aptitudes: ["Test Familiar Feature"],
      feats: [{ name: "Test Alertness", description: "", aptitudes: ["Test Familiar Feature"] }],
      races: [{ ...race("Test Cat", { fields: { [RACE_SIZE]: "Tiny" } }), partition: "familiar" }],
      klass: {
        ...klass("Test Familiar", {
          classFeatureAptitude: "Test Familiar Feature",
          classFeatures: [[1, "Test Alertness"]],
        }),
        partition: "familiar",
      },
    });

    expect(await aptitudesOfFeat(ctx, ctx.featMap["Test Alertness"])).toEqual(["Test Familiar Feature"]);
    expect(await rowsOf<Race>("races", { rulesetId: ctx.rulesetId })).toMatchObject([
      { name: "Test Cat", partition: "familiar" },
    ]);
    expect(await rowsOf<Klass>("classes", { rulesetId: ctx.rulesetId })).toMatchObject([
      { name: "Test Familiar", partition: "familiar" },
    ]);
    expect(
      await EntityLinks.findMany(db, {
        fromType: "class-levels",
        role: "grants",
        toIds: [ctx.featMap["Test Alertness"]],
      }),
    ).toMatchObject([{ viaId: ctx.aptMap["Test Familiar Feature"], free: true }]);
  });

  describe("an extension", () => {
    test("copies the inherited feats it changes, each recorded, and adds its class levels to their `or` of requirements", async () => {
      const coreSeeder = await freshSeeder();
      const core = coreSeeder.ctx;
      await coreSeeder.seedAptitudes(["General"]);
      const dodge = r.eq(feat("Dodge"));
      await coreSeeder.seedFeats([
        {
          name: "Test Grouped",
          description: "Grouped",
          aptitudes: ["General"],
          requirements: [r.or(r.gte("classes.fighter.level", 4), r.gte("combat.bab", 6)), dodge],
          modifiers: [
            { target: "combat.ac.misc", operator: "add", value: "1", valueType: "number", requirements: [dodge] },
          ],
          fields: { [FEAT_FAMILY]: ["Test"] },
        },
        { name: "Test Single", description: "", aptitudes: ["General"], requirements: [r.gte("combat.bab", 1)] },
        { name: "Test Open", description: "", aptitudes: ["General"] },
      ]);
      const original = { ...core.featMap };
      const before = await describeCustomizations(original["Test Grouped"]);

      const seeder = await freshExtensionSeeder(core);
      const ctx = seeder.ctx;
      await seeder.seedAptitudes(["Test Class Feature"]);
      await seeder.cowFeatsIntoExtension([
        {
          feat: "Test Grouped",
          requirements: [
            { className: "ranger", level: 4 },
            { className: "rogue", level: 6 },
          ],
          aptitudes: ["Test Class Feature", "Nope"],
        },
        { feat: "Test Single", requirements: [{ className: "ranger", level: 2 }], aptitudes: [] },
        { feat: "Test Open", requirements: [{ className: "ranger", level: 2 }], aptitudes: ["Test Class Feature"] },
        { feat: "Test Unseeded", requirements: [{ className: "ranger", level: 2 }], aptitudes: [] },
      ]);

      const copies = await rowsOf<Feat>("feats", { rulesetId: ctx.rulesetId });
      expect(
        copies
          .map(({ id, name }) => ({ named: ctx.featMap[name] === id, name }))
          .sort((a, b) => a.name.localeCompare(b.name)),
      ).toEqual([
        { named: true, name: "Test Grouped" },
        { named: true, name: "Test Open" },
        { named: true, name: "Test Single" },
      ]);
      const snapshots = await EntitySnapshots.findMany(db, { rulesetId: ctx.rulesetId });
      expect(
        snapshots
          .map(({ sourceEntityId, forkedEntityId }) => ({ sourceEntityId, forkedEntityId }))
          .sort((a, b) => a.sourceEntityId.localeCompare(b.sourceEntityId)),
      ).toEqual(
        ["Test Grouped", "Test Single", "Test Open"]
          .map((name) => ({
            sourceEntityId: original[name],
            forkedEntityId: ctx.featMap[name],
          }))
          .sort((a, b) => a.sourceEntityId.localeCompare(b.sourceEntityId)),
      );

      const classLevel = (className: string, level: number, at: string) =>
        `${at} classes.${className}.level greater_than_or_equal ${level}`;
      expect(await describeCustomizations(ctx.featMap["Test Grouped"])).toEqual({
        requirements: [
          "1 or",
          "1.1 classes.fighter.level greater_than_or_equal 4",
          "1.2 combat.bab greater_than_or_equal 6",
          classLevel("ranger", 4, "1.3"),
          classLevel("rogue", 6, "1.4"),
          "2 feats.dodge.possessed equal true",
        ],
        modifiers: before.modifiers,
        fields: before.fields,
      });
      expect((await describeCustomizations(ctx.featMap["Test Single"])).requirements).toEqual([
        "1 or",
        "1.1 combat.bab greater_than_or_equal 1",
        classLevel("ranger", 2, "1.2"),
      ]);
      expect((await describeCustomizations(ctx.featMap["Test Open"])).requirements).toEqual([]);
      expect(await aptitudesOfFeat(ctx, ctx.featMap["Test Grouped"])).toEqual(["General", "Test Class Feature"]);
      expect(await aptitudesOfFeat(ctx, ctx.featMap["Test Single"])).toEqual(["General"]);
      expect(await aptitudesOfFeat(ctx, ctx.featMap["Test Open"])).toEqual(["General", "Test Class Feature"]);

      // The originals are as they were, and the core rules' context too
      expect(await describeCustomizations(original["Test Grouped"])).toEqual(before);
      expect(await aptitudesOfFeat(ctx, original["Test Grouped"])).toEqual(["General"]);
      expect(core.featMap).toEqual(original);
      expect(Object.keys(core.aptMap)).toEqual(["General"]);
    });

    test("copies the inherited spells it adds to its spell lists, which keep the originals' spell lists", async () => {
      const coreSeeder = await freshSeeder();
      const core = coreSeeder.ctx;
      await coreSeeder.seedAptitudes(["Wizard Spells", "Cleric Spells", "Test Source"]);
      await coreSeeder.seedSpells([
        spell("Test Bolt", 3, {
          aptitudes: ["Wizard Spells", "Test Source"],
          fields: { [SPELL_SCHOOL]: "Evocation", [SPELL_SAVE_EFFECT]: "See text" },
        }),
        spell("Test Ward", 1, { aptitudes: ["Cleric Spells"] }),
        spell("Test Light", 0, { aptitudes: ["Cleric Spells"] }),
      ]);

      const seeder = await freshExtensionSeeder(core);
      const ctx = seeder.ctx;
      await seeder.seedAptitudes(["Arcane Spells"]);
      await seeder.seedSpells([spell("Test Ward", 2, { aptitudes: ["Arcane Spells"] })]);
      const ownWard = ctx.spellMap["Test Ward"];
      await seeder.cowSpellsIntoExtension([
        {
          spell: "Test Bolt",
          aptitudes: [
            { aptitude: "Arcane Spells", level: 2 },
            { aptitude: "Wizard Spells", level: 9 },
            { aptitude: "Nope Spells", level: 1 },
          ],
        },
        { spell: "Test Ward", aptitudes: [{ aptitude: "Arcane Spells", level: 5 }] },
        { spell: "Test Unseeded", aptitudes: [{ aptitude: "Arcane Spells", level: 1 }] },
      ]);

      const boltId = ctx.spellMap["Test Bolt"];
      const [bolt] = await rowsOf<Spell>("spells", { id: boltId });
      expect(bolt).toMatchObject({
        rulesetId: ctx.rulesetId,
        name: "Test Bolt",
        fields: { [SPELL_SAVE_EFFECT]: "See text" },
      });
      expect(await spellListsOf(ctx, boltId)).toEqual(["Arcane Spells 2", "Wizard Spells 3"]);
      expect((await describeCustomizations(boltId)).fields).toEqual([`${SPELL_SCHOOL} Evocation`]);
      // Its own spell keeps the inherited one's lists, and isn't copied
      expect(ctx.spellMap["Test Ward"]).toBe(ownWard);
      expect(await spellListsOf(ctx, ownWard)).toEqual(["Arcane Spells 2", "Cleric Spells 1"]);
      const snapshots = await EntitySnapshots.findMany(db, { rulesetId: ctx.rulesetId });
      expect(snapshots).toMatchObject([
        {
          sourceEntityId: core.spellMap["Test Bolt"],
          forkedEntityId: boltId,
        },
      ]);
      expect(await spellListsOf(ctx, core.spellMap["Test Bolt"])).toEqual(["Test Source 3", "Wizard Spells 3"]);

      // An extension of the extension copies the core's spells too
      const grandchildSeeder = await freshExtensionSeeder(ctx);
      const grandchild = grandchildSeeder.ctx;
      await grandchildSeeder.cowSpellsIntoExtension([
        { spell: "Test Light", aptitudes: [{ aptitude: "Arcane Spells", level: 1 }] },
      ]);
      const light = grandchild.spellMap["Test Light"];
      expect(light).not.toBe(core.spellMap["Test Light"]);
      expect((await rowsOf<Spell>("spells", { id: light }))[0]).toMatchObject({
        rulesetId: grandchild.rulesetId,
        name: "Test Light",
      });
      expect(await spellListsOf(grandchild, light)).toEqual(["Arcane Spells 1", "Cleric Spells 0"]);
    });
  });
});
