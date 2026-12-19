import { expect, test } from "bun:test";

import { and, eq, inArray, notInArray, sql } from "drizzle-orm";

import { ANIMAL_COMPANIONS } from "@/content/dnd3.5/data/bonds/animalCompanions.ts";
import { FAMILIARS } from "@/content/dnd3.5/data/bonds/familiars.ts";
import { SPECIAL_MOUNTS } from "@/content/dnd3.5/data/bonds/mounts.ts";
import { ALL_CLASSES } from "@/content/dnd3.5/generated/srd/classes/index.ts";
import { ALL_DOMAINS } from "@/content/dnd3.5/generated/srd/domains.ts";
import {
  GOODS,
  MAGIC_ARMOR,
  MAGIC_SHIELDS,
  MAGIC_WEAPONS,
  RINGS,
  RODS,
  STAFFS,
  WONDROUS_ITEMS,
} from "@/content/dnd3.5/generated/srd/items/index.ts";
import { ALL_RACES } from "@/content/dnd3.5/generated/srd/races.ts";
import { ALL_SPELLS } from "@/content/dnd3.5/generated/srd/spells/index.ts";
import { CORE, TEMPLATE_ITEMS } from "@/content/dnd3.5/packages/core.ts";
import { DND35_RULESET_NAME } from "@/content/dnd3.5/rulesetNames.ts";
import { CONTENT_PACKAGES, RULESET_CONTENT } from "@/database/packages/registry.ts";
import { entitiesInRules, entitySnapshotsInRules, rulesetsInRules } from "@/drizzle/schema.ts";
import type { Item } from "@/engine/rulesets/dnd3.5/index.ts";
import { db } from "@/server/database/index.ts";
import { Entities } from "@/server/repositories/index.ts";
import { invalidateSeededRuleset } from "@/tests/support/rulesets.ts";
import { DND35_BASE_RULES } from "@/vocabulary/dnd3.5/baseRules.ts";
import { ITEM_IS_TEMPLATE } from "@/vocabulary/dnd3.5/fields/index.ts";

const BONDS = [FAMILIARS, ANIMAL_COMPANIONS, SPECIAL_MOUNTS];
const DND35_PACKAGE_NAMES = new Set(
  [RULESET_CONTENT[DND35_BASE_RULES].core, ...RULESET_CONTENT[DND35_BASE_RULES].extensions].map(({ name }) => name),
);
/** 3.5's packages, as the runner applies them: its core rules', then its extensions'. */
const DND35_PACKAGES = CONTENT_PACKAGES.filter(({ name }) => DND35_PACKAGE_NAMES.has(name));
function sortedNames(rows: { name: string }[]) {
  return rows.map((row) => row.name).sort();
}

/** Renames the seeded system rulesets (the seeds find the core rules by the name their package gives them, and a system ruleset's name is its own). Returns their ids. */
async function renameSeeded() {
  const ids = (
    await db
      .update(rulesetsInRules)
      .set({ name: sql`${rulesetsInRules.name} || ' (seeded)'` })
      .where(eq(rulesetsInRules.system, true))
      .returning({ id: rulesetsInRules.id })
  ).map(({ id }) => id);
  for (const id of ids) invalidateSeededRuleset(id);
  return ids;
}

test("An extension doesn't seed without the core rules", async () => {
  await renameSeeded();
  const extension = DND35_PACKAGES.find((pkg) => pkg.type === "extension")!;
  await expect(extension.seeds[0](db)).rejects.toThrow(`needs ${DND35_RULESET_NAME}, which isn't seeded`);
});

test("Every 3.5 content package seeds into a database without them, its extensions extending the core rules it seeds", async () => {
  const seeded = await renameSeeded();
  for (const pkg of DND35_PACKAGES) for (const seed of pkg.seeds) await seed(db);

  const rulesets = await db
    .select()
    .from(rulesetsInRules)
    .where(
      and(
        eq(rulesetsInRules.system, true),
        eq(rulesetsInRules.baseRules, DND35_BASE_RULES),
        notInArray(rulesetsInRules.id, seeded),
      ),
    );
  const core = rulesets.find((ruleset) => ruleset.name === DND35_RULESET_NAME)!;
  const extensions = rulesets.filter((ruleset) => ruleset !== core);
  expect(extensions.length).toBe(DND35_PACKAGES.length - 1);
  for (const extension of extensions)
    expect({ name: extension.name, base: extension.rulesetId }).toEqual({ name: extension.name, base: core.id });

  // The core rules have all their content
  const own = async (type: string) =>
    (await db
      .select({ id: entitiesInRules.id, name: entitiesInRules.name })
      .from(entitiesInRules)
      .where(and(eq(entitiesInRules.type, type), eq(entitiesInRules.rulesetId, core.id)))) as {
      id: string;
      name: string;
    }[];
  const coreFeats = await own("feats");
  const coreSpells = await own("spells");
  expect(sortedNames(coreFeats)).toEqual(
    [
      ...CORE.feats.map((feat) => feat.name),
      ...ALL_DOMAINS.map((domain) => `${domain.name} Domain`),
      ...BONDS.flatMap((bond) => bond.feats.map((feat) => feat.name)),
    ].sort(),
  );
  expect(sortedNames(await own("classes"))).toEqual(
    [...ALL_CLASSES, ...BONDS.map((bond) => bond.klass)].map((klass) => klass.name).sort(),
  );
  expect(sortedNames(coreSpells)).toEqual(ALL_SPELLS.map((spell) => spell.name).sort());
  expect(sortedNames(await own("races"))).toEqual(
    [...ALL_RACES, ...BONDS.flatMap((bond) => bond.races)].map((race) => race.name).sort(),
  );
  expect(sortedNames(await own("items"))).toEqual(
    [
      ...TEMPLATE_ITEMS,
      ...GOODS,
      ...MAGIC_ARMOR,
      ...MAGIC_SHIELDS,
      ...MAGIC_WEAPONS,
      ...WONDROUS_ITEMS,
      ...RINGS,
      ...RODS,
      ...STAFFS,
    ]
      .map((item) => item.name)
      .sort(),
  );

  // Every base a package seeds holds the template items (its magic armor adds one), which its forks read through their
  // chain: a fork makes none
  const bases = rulesets.filter((ruleset) => ruleset.rulesetId === null);
  expect(bases.map((base) => base.name)).toEqual([DND35_RULESET_NAME]);
  for (const base of bases) {
    const items = await Entities.findMany<Item>(db, { entityType: "items", rulesetIds: [base.id] });
    const templates = items.filter((item) => item.fields[ITEM_IS_TEMPLATE]);
    expect({ base: base.name, templates: sortedNames(templates) }).toEqual({
      base: base.name,
      templates: expect.arrayContaining(sortedNames(TEMPLATE_ITEMS)),
    });
  }

  // What the extensions copy is the new core's: its feats and spells, and the classes the epic book adds levels to
  const coreClasses = await own("classes");
  const snapshots = await db
    .select()
    .from(entitySnapshotsInRules)
    .where(
      inArray(
        entitySnapshotsInRules.rulesetId,
        extensions.map(({ id }) => id),
      ),
    );
  expect(snapshots.length).toBeGreaterThan(0);
  const coreIds = new Set([...coreFeats, ...coreSpells, ...coreClasses].map(({ id }) => id));
  expect(snapshots.filter((snapshot) => !coreIds.has(snapshot.sourceEntityId))).toEqual([]);
}, 60_000);
