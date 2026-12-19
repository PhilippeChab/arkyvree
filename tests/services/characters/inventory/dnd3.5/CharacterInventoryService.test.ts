import { describe, expect, test } from "bun:test";

import RulesError from "@/engine/core/RulesError.ts";
import type { EntityWrite, FieldValue } from "@/engine/index.ts";
import type { Race } from "@/engine/rulesets/dnd3.5/index.ts";
import { SEED_USER_ID } from "@/scripts/db/seeds/users.ts";
import { RulesetViews } from "@/server/cow/index.ts";
import { db } from "@/server/database/index.ts";
import { ConflictError, NotFoundError } from "@/server/errors/index.ts";
import { CharacterInventory, Entities, Modifiers, Requirements } from "@/server/repositories/index.ts";
import { CharactersService } from "@/server/services/characters/index.ts";
import { CharacterInventoryService } from "@/server/services/characters/inventory/index.ts";
import { EntitiesService } from "@/server/services/rulesets/entities/index.ts";
import { TARGET_TYPES } from "@/shared/activityTargets.ts";
import type { Session } from "@/shared/relations.ts";
import { activityTypes } from "@/tests/support/activities.ts";
import { createCharacterAs } from "@/tests/support/dnd3.5/characters.ts";
import { createTestItem, findPlainItem } from "@/tests/support/dnd3.5/items.ts";
import { writeValues } from "@/tests/support/ownerValues.ts";
import { createSeededTestRuleset, createTestRuleset } from "@/tests/support/rulesets.ts";
import { findSeededCharacter, getSeedCtx, NIL_UUID, uniqueId } from "@/tests/support/seed.ts";
import { createTestUser, makeSession } from "@/tests/support/users.ts";
import { DND35_BASE_RULES } from "@/vocabulary/dnd3.5/baseRules.ts";
import type { ItemLocation } from "@/vocabulary/dnd3.5/equipment.ts";
import {
  ITEM_COST_GP,
  ITEM_HAS_CHARGES,
  ITEM_IS_TEMPLATE,
  ITEM_TYPE,
  ITEM_WEIGHT,
  RACE_BASE_SPEED,
  RACE_SIZE,
  WEAPON_PROFICIENCY,
  WEAPON_SIZE,
} from "@/vocabulary/dnd3.5/fields/index.ts";
import type { SizeType } from "@/vocabulary/dnd3.5/sizes.ts";

interface Placement {
  charges?: [number | null, number | null];
  force?: boolean;
  groups?: number[];
  location?: ItemLocation | null;
  quantity?: number;
}

/** What the test's items weigh and cost, unless a test says otherwise. */
const ITEM_VALUES = { [ITEM_WEIGHT]: 5, [ITEM_COST_GP]: 10 };

function add(
  session: Session,
  characterId: string,
  itemId: string,
  { quantity = 1, location = null, groups = [], charges = [null, null], force = false }: Placement = {},
) {
  return CharacterInventoryService.addItem(
    session,
    characterId,
    itemId,
    quantity,
    location,
    charges[0],
    charges[1],
    groups,
    force,
  );
}

function equipped(location: ItemLocation, ...groups: number[]): Placement {
  return { location, groups };
}

/** The character's entry of the item, by the item: a test carries each item once. An id it doesn't carry is its own. */
async function entryOf(characterId: string, itemId: string) {
  const entries = await CharacterInventory.findMany(db, { characterId });
  return entries.find((entry) => entry.itemId === itemId)?.id ?? itemId;
}

/** A character holding a helm, two rings, a longsword in set 1 and a greatsword in set 2. */
async function placed() {
  const { session, character, newItem } = await setup();
  const items = {
    helm: await newItem({ name: "Helm" }),
    protection: await newItem({ name: "Ring of Protection" }),
    wizardry: await newItem({ name: "Ring of Wizardry" }),
    longsword: await newItem({ name: "Longsword" }, { [ITEM_TYPE]: "Weapon" }),
    greatsword: await newItem({ name: "Greatsword" }, { [ITEM_TYPE]: "Weapon" }),
  };
  await add(session, character.id, items.helm.id, equipped("Head"));
  await add(session, character.id, items.protection.id, equipped("Finger"));
  await add(session, character.id, items.wizardry.id, equipped("Finger"));
  await add(session, character.id, items.longsword.id, equipped("Main Hand", 0));
  await add(session, character.id, items.greatsword.id, equipped("Two Handed", 1));
  const warning = async (location: ItemLocation, groups: number[], entryId: string | null = null) =>
    (await CharacterInventoryService.getPlacement(session, character.id, entryId, location, groups)).warning;
  return { character, items, warning };
}

/** Removes the character's entry of the item. */
async function remove(session: Session, characterId: string, itemId: string) {
  return CharacterInventoryService.removeItem(session, characterId, await entryOf(characterId, itemId));
}

/** A new user's character on their fork of the seeded ruleset, whose items the test makes. */
async function setup(race?: { size: SizeType }) {
  const { user, session } = await createTestUser();
  const ruleset = await createSeededTestRuleset(user.id);
  const raceId =
    race &&
    (
      await Entities.create<Race>(db, DND35_BASE_RULES, "races", {
        name: `Test Race ${uniqueId()}`,
        rulesetId: ruleset.id,
        fields: { [RACE_BASE_SPEED]: 30, [RACE_SIZE]: race.size },
      })
    )[0].id;
  RulesetViews.invalidate(ruleset.id);
  const character = await createCharacterAs(
    session,
    raceId ? { rulesetId: ruleset.id, links: { race: raceId } } : { rulesetId: ruleset.id },
  );
  const newItem = (values?: EntityWrite, fields?: Record<string, FieldValue>) =>
    createTestItem({ rulesetId: ruleset.id, ...values }, { ...ITEM_VALUES, ...fields });
  return { session, character, newItem, item: await newItem() };
}

async function update(
  session: Session,
  characterId: string,
  itemId: string,
  { quantity = 1, location = null, groups = [], charges = [null, null], force = false }: Placement = {},
  updatedAt?: string,
) {
  return CharacterInventoryService.updateItem(
    session,
    characterId,
    await entryOf(characterId, itemId),
    quantity,
    location,
    charges[0],
    charges[1],
    groups,
    force,
    updatedAt,
  );
}

describe("InventoryService", () => {
  test("lists what the character carries with each item's customizations, removed items gone, archived characters included", async () => {
    const { session, character, item, newItem } = await setup();
    expect(await CharacterInventoryService.getInventory(session, character.id)).toEqual([]);
    await writeValues("items", item.id, { fields: { [WEAPON_PROFICIENCY]: ["Martial"] }, links: {} });
    await Modifiers.create(db, {
      sourceId: item.id,
      sourceType: "items",
      target: "combat.bab",
      value: "1",
      valueType: "number",
      operator: "add",
    });
    await Requirements.create(db, {
      entityId: item.id,
      entityType: "items",
      level: "1",
      target: "abilities.strength.misc",
      value: "13",
      valueType: "number",
      operator: "greater_than_or_equal",
    });
    RulesetViews.invalidate(character.rulesetId);
    const removed = await newItem();
    await add(session, character.id, item.id, { quantity: 3 });
    await add(session, character.id, removed.id);
    expect(await remove(session, character.id, removed.id)).toEqual({ success: true });

    const expected = [
      {
        itemId: item.id,
        quantity: 3,
        location: null,
        item: {
          name: item.name,
          fields: { [WEAPON_PROFICIENCY]: "Martial" },
          modifiers: [{ target: "combat.bab" }],
          requirements: [{ target: "abilities.strength.misc" }],
        },
      },
    ];
    expect(await CharacterInventoryService.getInventory(session, character.id)).toMatchObject(expected);
    await CharactersService.archiveCharacter(session, character.id);
    expect(await CharacterInventoryService.getInventory(session, character.id)).toMatchObject(expected);
  });

  test("reads one entry as the inventory lists it: another character's, or an id it carries none of, is not found", async () => {
    const { session, character, item } = await setup();
    const other = await createCharacterAs(session, { rulesetId: character.rulesetId });
    const added = await add(session, character.id, item.id, { quantity: 2 });

    const [listed] = await CharacterInventoryService.getInventory(session, character.id);
    expect(await CharacterInventoryService.getEntry(session, character.id, added.id)).toEqual(listed!);
    for (const [characterId, entryId] of [
      [other.id, added.id],
      [character.id, NIL_UUID],
    ]) {
      await expect(CharacterInventoryService.getEntry(session, characterId, entryId)).rejects.toEqual(
        new NotFoundError("Inventory entry not found"),
      );
    }
  });

  test("lists each entry with where its item can go and where it's worn", async () => {
    const { session, character, item, newItem } = await setup();
    const sword = await newItem({}, { [ITEM_TYPE]: "Weapon" });
    await add(session, character.id, sword.id, equipped("Main Hand", 0));
    await add(session, character.id, item.id);

    const inventory = await CharacterInventoryService.getInventory(session, character.id);
    expect(inventory.find((entry) => entry.itemId === sword.id)).toMatchObject({
      slotLabel: "Main Hand (Set 1)",
      placement: { charges: null, locationFieldLabel: "Hand Slot", slot: null },
    });
    expect(inventory.find((entry) => entry.itemId === item.id)).toMatchObject({
      slotLabel: null,
      placement: {
        locationFieldLabel: "Equipment Slot",
        slot: "Other",
        locations: [{ location: "Other", grouped: false }],
      },
    });
  });

  describe("a slot's warning", () => {
    test("names what takes the slot, with the weapon set from 1, as the save refuses it", async () => {
      const { warning } = await placed();
      expect(await warning("Head", [0])).toBe("Head slot is occupied by Helm");
      expect(await warning("Finger", [0])).toBe("Both finger slots are occupied");
      expect(await warning("Two Handed", [0])).toBe("Cannot equip two-handed: Longsword is in Main Hand (Set 1)");
      expect(await warning("Off Hand", [1])).toBe("Cannot equip: Greatsword is two-handed in Set 2");
      expect(await warning("Main Hand", [0])).toBe("Main Hand is occupied by Longsword (Set 1)");
    });

    test("names every item in the hands a two-handed one needs, a weapon's and a shield's, as the save refuses it", async () => {
      const { session, character, newItem } = await setup();
      const [sword, shield, greatsword] = [
        await newItem({ name: "Longsword" }, { [ITEM_TYPE]: "Weapon" }),
        await newItem({ name: "Heavy Steel Shield" }, { [ITEM_TYPE]: "Shield" }),
        await newItem({ name: "Greatsword" }, { [ITEM_TYPE]: "Weapon" }),
      ];
      await add(session, character.id, shield.id, equipped("Off Hand", 0));
      await add(session, character.id, sword.id, equipped("Main Hand", 0));

      const { warning } = await CharacterInventoryService.getPlacement(session, character.id, null, "Two Handed", [0]);
      expect(warning).toBe(
        "Cannot equip two-handed: Longsword is in Main Hand and Heavy Steel Shield is in Off Hand (Set 1)",
      );
      await expect(add(session, character.id, greatsword.id, equipped("Two Handed", 0))).rejects.toThrow(warning!);
    });

    test("names the first of an entry's weapon sets whose hand can't take it, as the save refuses it", async () => {
      const { character, items, warning } = await placed();
      expect(await warning("Off Hand", [0, 1])).toBe("Cannot equip: Greatsword is two-handed in Set 2");
      expect(await warning("Main Hand", [2, 0])).toBe("Main Hand is occupied by Longsword (Set 1)");
      expect(await warning("Off Hand", [0, 2])).toBeNull();
      // The edited entry aside, in each set it's in
      const longsword = await entryOf(character.id, items.longsword.id);
      expect(await warning("Main Hand", [0, 2], longsword)).toBeNull();
    });

    test("is none for a free slot, another weapon set, or the entry being edited", async () => {
      const { character, items, warning } = await placed();
      expect(await warning("Neck", [0])).toBeNull();
      expect(await warning("Off Hand", [0])).toBeNull();
      expect(await warning("Main Hand", [2])).toBeNull();
      expect(await warning("Head", [0], await entryOf(character.id, items.helm.id))).toBeNull();
    });
  });

  describe("an entry held in several weapon sets", () => {
    test("stores each set once, in order, refused when any set's hand can't take it, and is in each set's way", async () => {
      const { session, character, newItem } = await setup();
      const [shield, otherShield, greatsword] = [
        await newItem({ name: "Heavy Steel Shield" }, { [ITEM_TYPE]: "Shield" }),
        await newItem({ name: "Light Steel Shield" }, { [ITEM_TYPE]: "Shield" }),
        await newItem({ name: "Greatsword" }, { [ITEM_TYPE]: "Weapon" }),
      ];
      await add(session, character.id, greatsword.id, equipped("Two Handed", 1));
      await expect(add(session, character.id, shield.id, equipped("Off Hand", 0, 1))).rejects.toThrow(
        "Cannot equip: Greatsword is two-handed in Set 2",
      );
      expect(await add(session, character.id, shield.id, equipped("Off Hand", 2, 0, 2))).toMatchObject({
        location: "Off Hand",
        groups: [0, 2],
      });
      await expect(add(session, character.id, otherShield.id, equipped("Off Hand", 2))).rejects.toThrow(
        "Off Hand is occupied by Heavy Steel Shield (Set 3)",
      );
      const inventory = await CharacterInventoryService.getInventory(session, character.id);
      expect(inventory.find((entry) => entry.itemId === shield.id)?.slotLabel).toBe("Off Hand (Sets 1, 3)");

      // Carried, or worn outside the hands, it's in no set
      expect(await update(session, character.id, shield.id, { location: null, groups: [0, 2] })).toMatchObject({
        groups: [],
      });
    });

    test("needs a weapon set in a hand", async () => {
      const { session, character, newItem } = await setup();
      const sword = await newItem({ name: "Longsword" }, { [ITEM_TYPE]: "Weapon" });
      await expect(add(session, character.id, sword.id, equipped("Main Hand"))).rejects.toThrow(
        "A weapon set is required when equipping to a hand slot",
      );
    });
  });

  describe("adding and changing an item", () => {
    test("carries it or equips it in a slot, with charges; only equipped items have a slot", async () => {
      const { session, character, item, newItem } = await setup();
      // A wand comes with charges; the ring and the item don't, and keep none they're sent
      const [ring, wand] = [await newItem(), await newItem({}, { [ITEM_HAS_CHARGES]: 50 })];
      expect(await add(session, character.id, item.id, { quantity: 5 })).toMatchObject({
        characterId: character.id,
        itemId: item.id,
        quantity: 5,
        location: null,
      });
      expect(await add(session, character.id, ring.id, { ...equipped("Trinket"), charges: [5, 3] })).toMatchObject({
        location: "Trinket",
        totalCharges: null,
        remainingCharges: null,
      });
      expect(await add(session, character.id, wand.id, { charges: [50, 50] })).toMatchObject({
        totalCharges: 50,
        remainingCharges: 50,
      });

      expect(await update(session, character.id, item.id, { quantity: 10 })).toMatchObject({ quantity: 10 });
      expect(await update(session, character.id, item.id, equipped("Waist"))).toMatchObject({ location: "Waist" });
      expect(await update(session, character.id, ring.id)).toMatchObject({ location: null });
      expect(await update(session, character.id, wand.id, { charges: [50, 30] })).toMatchObject({
        totalCharges: 50,
        remainingCharges: 30,
      });
      // Each is its character's activity, which opens its page
      const types = await activityTypes(session.userId, TARGET_TYPES.characters, character.id);
      expect(types.filter((type) => type.endsWith("Item"))).toEqual([
        "addItem",
        "addItem",
        "addItem",
        "updateItem",
        "updateItem",
        "updateItem",
        "updateItem",
      ]);
    });

    test("keeps charges an item comes with by its template's field too, and drops them on an edit once it has none", async () => {
      const { session, character, newItem } = await setup();
      const template = await newItem({}, { [ITEM_IS_TEMPLATE]: true, [ITEM_HAS_CHARGES]: 7 });
      const wand = await newItem({ links: { madeFrom: template.id } });
      expect(await add(session, character.id, wand.id, { charges: [7, 3] })).toMatchObject({
        totalCharges: 7,
        remainingCharges: 3,
      });
      // A plain item's entry, its charges stored as an earlier write left them: an edit keeps none, whatever it's sent
      const plain = await newItem();
      const { id } = await add(session, character.id, plain.id);
      await CharacterInventory.update(
        db,
        DND35_BASE_RULES,
        { totalCharges: 10, remainingCharges: 5 },
        { characterId: character.id, id },
      );
      expect(await update(session, character.id, plain.id, { quantity: 2, charges: [10, 50] })).toMatchObject({
        quantity: 2,
        totalCharges: null,
        remainingCharges: null,
      });
    });

    test("refuses charges without both counts, or with more left than in all", async () => {
      const { session, character, newItem } = await setup();
      const item = await newItem({}, { [ITEM_HAS_CHARGES]: 10 });
      for (const charges of [
        [10, 20],
        [10, null],
        [null, 5],
      ] as [number | null, number | null][])
        await expect(add(session, character.id, item.id, { charges })).rejects.toMatchObject({ refusal: "invalid" });

      await add(session, character.id, item.id, { charges: [10, 10] });
      await expect(update(session, character.id, item.id, { charges: [10, 20] })).rejects.toMatchObject({
        refusal: "invalid",
      });
    });

    test("refuses a missing item and changes to an entry the character doesn't have", async () => {
      const { session, character } = await setup();
      await expect(add(session, character.id, NIL_UUID)).rejects.toMatchObject({
        message: `Item ${NIL_UUID} does not belong to the character's ruleset`,
        refusal: "invalid",
      });
      await expect(update(session, character.id, NIL_UUID)).rejects.toThrow(NotFoundError);
      await expect(remove(session, character.id, NIL_UUID)).rejects.toThrow(NotFoundError);
    });

    test("refuses a missing character, another user's, and changes to an archived one", async () => {
      const { session, character, item, newItem } = await setup();
      const { session: other } = await createTestUser();
      await add(session, character.id, item.id);
      const calls = (s: Session, characterId: string) => [
        () => CharacterInventoryService.getInventory(s, characterId),
        () => add(s, characterId, item.id),
        () => update(s, characterId, item.id),
        () => remove(s, characterId, item.id),
      ];
      // One at a time: the test's transaction has a single connection.
      for (const call of [...calls(session, NIL_UUID), ...calls(other, character.id)])
        await expect(call()).rejects.toThrow(NotFoundError);

      // An archived one's changes are refused on its state (a 409), its list still read
      await CharactersService.archiveCharacter(session, character.id);
      const archived = new ConflictError("This character is archived");
      await expect(add(session, character.id, (await newItem()).id)).rejects.toEqual(archived);
      await expect(update(session, character.id, item.id, { quantity: 2 })).rejects.toEqual(archived);
      await expect(remove(session, character.id, item.id)).rejects.toEqual(archived);
      expect(await CharacterInventoryService.getInventory(session, character.id)).toBeDefined();
    });

    test("refuses an edit started from a stale copy", async () => {
      const { session, character, item } = await setup();
      const added = await add(session, character.id, item.id);
      await update(session, character.id, item.id, { quantity: 2 }, added.updatedAt);
      await expect(update(session, character.id, item.id, { quantity: 3 }, added.updatedAt)).rejects.toThrow(
        ConflictError,
      );
    });

    test("takes an item the character's ruleset inherits from its parent, and not one of an unrelated ruleset", async () => {
      const { user, session } = await createTestUser();
      const { user: author } = await createTestUser();
      const parent = await createTestRuleset(author.id, { status: "Published" });
      const [race] = await Entities.create<Race>(db, DND35_BASE_RULES, "races", {
        name: "Test Race",
        rulesetId: parent.id,
        fields: { [RACE_SIZE]: "Medium", [RACE_BASE_SPEED]: 30 },
      });
      const inherited = await createTestItem({ rulesetId: parent.id }, ITEM_VALUES);
      const fork = await createTestRuleset(user.id, { rulesetId: parent.id });
      const character = await createCharacterAs(session, { rulesetId: fork.id, links: { race: race.id } });
      expect(await add(session, character.id, inherited.id)).toMatchObject({ itemId: inherited.id });

      // A character of the seeded ruleset: the item's ruleset is unrelated to it.
      const onSeed = await createCharacterAs(session);
      await expect(add(session, onSeed.id, inherited.id)).rejects.toMatchObject({
        message: `Item ${inherited.id} does not belong to the character's ruleset`,
        refusal: "invalid",
      });
    });

    test("adds an item by the id of what its fork copied as the copy, placed as the copy is, and not one it deleted", async () => {
      const session = makeSession();
      const plain = await findPlainItem((await getSeedCtx()).rulesetId);
      // The fork makes the item a weapon: a hand holds it, the torso no longer does
      const fork = await createSeededTestRuleset(SEED_USER_ID);
      const copy = await EntitiesService.updateEntity(session, fork.id, "items", plain.id, {
        name: plain.name,
        fields: { [ITEM_TYPE]: "Weapon" },
      });
      const character = await createCharacterAs(session, { rulesetId: fork.id });
      await expect(add(session, character.id, plain.id, equipped("Torso"))).rejects.toThrow(
        "Weapons can only be equipped in hand slots",
      );
      expect(await add(session, character.id, plain.id, equipped("Main Hand", 0))).toMatchObject({ itemId: copy.id });

      // A fork that deleted it shows none of it: its entry would be listed nowhere
      const deleting = await createSeededTestRuleset(SEED_USER_ID);
      await EntitiesService.deleteEntity(session, deleting.id, "items", plain.id);
      const onDeleting = await createCharacterAs(session, { rulesetId: deleting.id });
      await expect(add(session, onDeleting.id, plain.id)).rejects.toMatchObject({
        message: `Item ${plain.id} does not belong to the character's ruleset`,
        refusal: "invalid",
      });
    });
  });

  describe("equipping", () => {
    test("puts weapons in hands, body armor on the torso and shields in the off hand", async () => {
      const { session, character, newItem } = await setup();
      const [weapon, armor, shield] = [
        await newItem({}, { [ITEM_TYPE]: "Weapon" }),
        await newItem({}, { [ITEM_TYPE]: "Armor" }),
        await newItem({}, { [ITEM_TYPE]: "Shield" }),
      ];
      await expect(add(session, character.id, weapon.id, equipped("Trinket"))).rejects.toThrow(
        "Weapons can only be equipped in hand slots",
      );
      await expect(add(session, character.id, armor.id, equipped("Head"))).rejects.toThrow(
        "Body armor can only be equipped in the Torso slot",
      );
      await expect(add(session, character.id, shield.id, equipped("Head"))).rejects.toThrow(
        "Shields can only be equipped in the Off Hand slot",
      );
      // A hand holds weapons and shields only, and a shield only the off hand
      await expect(add(session, character.id, armor.id, equipped("Main Hand", 0))).rejects.toThrow(
        "Body armor can only be equipped in the Torso slot",
      );
      await expect(add(session, character.id, shield.id, equipped("Main Hand", 0))).rejects.toThrow(
        "Shields can only be equipped in the Off Hand slot",
      );

      expect(await add(session, character.id, armor.id, equipped("Torso"))).toMatchObject({
        location: "Torso",
      });
      expect(await add(session, character.id, shield.id, equipped("Off Hand", 0))).toMatchObject({
        location: "Off Hand",
      });
    });

    test("needs a weapon set for a hand slot", async () => {
      const { session, character, item, newItem } = await setup();
      const shield = await newItem({}, { [ITEM_TYPE]: "Shield" });
      const message = "A weapon set is required when equipping to a hand slot";
      await expect(add(session, character.id, item.id, equipped("Main Hand"))).rejects.toThrow(message);
      await expect(add(session, character.id, shield.id, equipped("Off Hand"))).rejects.toThrow(message);
      await add(session, character.id, item.id);
      await expect(update(session, character.id, item.id, equipped("Main Hand"))).rejects.toThrow(message);
    });

    test("fills each slot once per weapon set, a two-handed weapon taking both hands, and two rings", async () => {
      const { session, character, newItem } = await setup();
      const items = [];
      for (let i = 0; i < 9; i++) items.push((await newItem()).id);
      const [helm, otherHelm, sword, greatsword, otherGreatsword, dagger, ...rings] = items;
      const equip = (itemId: string, placement: Placement) => add(session, character.id, itemId, placement);

      await equip(helm, equipped("Head"));
      await expect(equip(otherHelm, equipped("Head"))).rejects.toMatchObject({ refusal: "invalid" });

      await equip(sword, equipped("Main Hand", 0));
      await expect(equip(greatsword, equipped("Two Handed", 0))).rejects.toMatchObject({ refusal: "invalid" });
      expect(await equip(greatsword, equipped("Two Handed", 1))).toMatchObject({
        location: "Two Handed",
        groups: [1],
      });
      await expect(equip(otherGreatsword, equipped("Two Handed", 1))).rejects.toThrow(
        /^Two Handed is occupied by Test Item .* \(Set 2\)$/,
      );
      await expect(equip(dagger, equipped("Main Hand", 1))).rejects.toMatchObject({ refusal: "invalid" });
      expect(await equip(otherGreatsword, equipped("Two Handed", 2))).toMatchObject({ groups: [2] });
      // A weapon doesn't block its own slot.
      expect(await update(session, character.id, greatsword, equipped("Two Handed", 1))).toMatchObject({
        location: "Two Handed",
        groups: [1],
      });

      await equip(dagger, equipped("Off Hand", 0));
      const [first, second, third] = rings;
      await equip(first, equipped("Finger"));
      await equip(second, equipped("Finger"));
      await expect(equip(third, equipped("Finger"))).rejects.toMatchObject({ refusal: "invalid" });
      await expect(update(session, character.id, dagger, equipped("Off Hand", 0))).resolves.toMatchObject({
        location: "Off Hand",
      });
    });

    test("wears as many of an item as its place has room for: one in a slot or a hand, two rings in all, any number elsewhere", async () => {
      const { session, character, newItem } = await setup();
      const [amulet, ring, otherRing, javelin, rations] = [
        await newItem(),
        await newItem(),
        await newItem(),
        await newItem({}, { [ITEM_TYPE]: "Weapon" }),
        await newItem(),
      ];
      const wear = (itemId: string, placement: Placement, quantity: number) =>
        add(session, character.id, itemId, { ...placement, quantity });
      const room = (message: string) => new RulesError("invalid", message);

      await expect(wear(amulet.id, equipped("Neck"), 2)).rejects.toEqual(room("Neck slot has room for 1 item, not 2"));
      await expect(wear(javelin.id, equipped("Main Hand", 0), 10)).rejects.toEqual(
        room("Main Hand slot has room for 1 item, not 10"),
      );
      await expect(wear(ring.id, equipped("Finger"), 3)).rejects.toEqual(
        room("Finger slot has room for 2 items, not 3"),
      );
      // Two rings worn as one entry take both fingers: the fingers count rings, not entries
      expect(await wear(ring.id, equipped("Finger"), 2)).toMatchObject({ location: "Finger", quantity: 2 });
      await expect(wear(otherRing.id, equipped("Finger"), 1)).rejects.toEqual(room("Both finger slots are occupied"));
      expect(await wear(rations.id, equipped("Other"), 5)).toMatchObject({ location: "Other", quantity: 5 });
      expect(await wear(amulet.id, { location: null }, 2)).toMatchObject({ location: null, quantity: 2 });

      // An edit keeps to its place's room too, the entry's own items aside
      await expect(update(session, character.id, amulet.id, { ...equipped("Neck"), quantity: 2 })).rejects.toEqual(
        room("Neck slot has room for 1 item, not 2"),
      );
      expect(await update(session, character.id, amulet.id, { ...equipped("Neck"), quantity: 1 })).toMatchObject({
        location: "Neck",
        quantity: 1,
      });
      expect(await update(session, character.id, ring.id, { ...equipped("Finger"), quantity: 1 })).toMatchObject({
        quantity: 1,
      });
      expect(await wear(otherRing.id, equipped("Finger"), 1)).toMatchObject({ location: "Finger", quantity: 1 });
    });

    test("keeps an entry saved past its place's room while an edit adds it no item there: the same or fewer, or carried", async () => {
      const { session, character, newItem } = await setup();
      const javelin = await newItem({}, { [ITEM_TYPE]: "Weapon" });
      // Ten javelins in one hand, as saved before the room was counted
      const wornBefore = async () =>
        (
          await CharacterInventory.create(db, DND35_BASE_RULES, {
            characterId: character.id,
            itemId: javelin.id,
            quantity: 10,
            location: "Main Hand",
            groups: [0],
          })
        )[0].id;
      const edit = (entryId: string, location: ItemLocation | null, quantity: number, groups = [0]) =>
        CharacterInventoryService.updateItem(session, character.id, entryId, quantity, location, null, null, groups);
      const refused = (quantity: number) =>
        new RulesError("invalid", `Main Hand slot has room for 1 item, not ${quantity}`);

      const tenInHand = await wornBefore();
      expect(await edit(tenInHand, "Main Hand", 10)).toMatchObject({ location: "Main Hand", quantity: 10 });
      await expect(edit(tenInHand, "Main Hand", 11)).rejects.toEqual(refused(11));
      // Moved, to another hand or another weapon set, it's checked against the room there
      await expect(edit(tenInHand, "Off Hand", 10)).rejects.toEqual(
        new RulesError("invalid", "Off Hand slot has room for 1 item, not 10"),
      );
      await expect(edit(tenInHand, "Main Hand", 10, [0, 1])).rejects.toEqual(refused(10));
      expect(await edit(tenInHand, null, 10)).toMatchObject({ location: null, quantity: 10 });

      const another = await wornBefore();
      expect(await edit(another, "Main Hand", 9)).toMatchObject({ location: "Main Hand", quantity: 9 });
      await expect(edit(another, "Main Hand", 10)).rejects.toEqual(refused(10));
    });

    // A weapon is sized for its wielder: the table's Large (two-handed) needs both hands whatever the character's size.
    test.each([
      ["Medium", "Medium", "Main Hand", "allowed"],
      ["Large", "Medium", "Off Hand", "allowed"],
      ["Medium", "Large", "Two Handed", "allowed"],
      ["Medium", "Large", "Main Hand", "This weapon requires two hands"],
      ["Medium", "Large", "Off Hand", "This weapon requires two hands"],
      ["Small", "Medium", "Main Hand", "allowed"],
      ["Small", "Large", "Two Handed", "allowed"],
      ["Large", "Large", "Off Hand", "This weapon requires two hands"],
      ["Medium", "unsized", "Main Hand", "allowed"],
    ] as const)(
      "lets a %s character wield a weapon the table makes %s in the %s: %s",
      async (characterSize, weaponSize, slot, outcome) => {
        const { session, character, newItem } = await setup({ size: characterSize });
        const weapon = await newItem(
          {},
          weaponSize === "unsized" ? {} : { [WEAPON_PROFICIENCY]: "Martial", [WEAPON_SIZE]: weaponSize },
        );

        const attempt = add(session, character.id, weapon.id, equipped(slot, 0));
        if (outcome === "allowed") expect(await attempt).toMatchObject({ location: slot });
        else await expect(attempt).rejects.toThrow(outcome);
      },
    );

    test("needs both hands for a bow, whatever its size", async () => {
      const { session, character } = await setup();
      const shortbow = (await getSeedCtx()).itemMap["Shortbow"];
      await expect(add(session, character.id, shortbow, equipped("Main Hand", 0))).rejects.toThrow(
        "This weapon requires two hands",
      );
      // Forced past the martial proficiency the character lacks.
      expect(await add(session, character.id, shortbow, { ...equipped("Two Handed", 0), force: true })).toMatchObject({
        location: "Two Handed",
      });
    });

    test("lets a character proficient with light armor wear elven chain and celestial armor, light armor, not chain mail", async () => {
      // An elf rogue, proficient with light armor only, out of her studded leather
      const lyra = await findSeededCharacter("Lyra Shadowstep");
      const session = makeSession();
      const { itemMap } = await getSeedCtx();
      await remove(session, lyra.id, itemMap["Studded Leather"]);
      await expect(add(session, lyra.id, itemMap["Chain Mail"], equipped("Torso"))).rejects.toThrow(
        "Character does not meet the requirements to equip this item",
      );
      for (const armor of ["Elven Chain", "Celestial Armor"]) {
        expect(await add(session, lyra.id, itemMap[armor], equipped("Torso"))).toMatchObject({ location: "Torso" });
        await remove(session, lyra.id, itemMap[armor]);
      }
    });

    test("holds the same weapon twice, a dagger in each hand, as two entries; not twice in one hand", async () => {
      const { session, character } = await setup();
      const dagger = (await getSeedCtx()).itemMap["Dagger"];
      const first = await add(session, character.id, dagger, equipped("Main Hand", 0));
      const second = await add(session, character.id, dagger, equipped("Off Hand", 0));
      expect(second.id).not.toBe(first.id);
      // The other dagger takes the main hand: the second can't go there, but moving the first within its hand is fine,
      // one dagger in it
      await expect(
        CharacterInventoryService.updateItem(session, character.id, second.id, 1, "Main Hand", null, null, [0]),
      ).rejects.toThrow("Main Hand is occupied by Dagger (Set 1)");
      await expect(
        CharacterInventoryService.updateItem(session, character.id, first.id, 2, "Main Hand", null, null, [0]),
      ).rejects.toEqual(new RulesError("invalid", "Main Hand slot has room for 1 item, not 2"));
      expect(
        await CharacterInventoryService.updateItem(session, character.id, first.id, 1, "Main Hand", null, null, [1]),
      ).toMatchObject({ id: first.id, groups: [1] });
      expect(await CharacterInventoryService.removeItem(session, character.id, first.id)).toEqual({ success: true });
      expect((await CharacterInventoryService.getInventory(session, character.id)).map((entry) => entry.id)).toEqual([
        second.id,
      ]);
    });

    test("refuses a bastard sword in one hand without its proficiency, unless forced, and a dwarf's waraxe in one hand", async () => {
      const session = makeSession();
      const { itemMap } = await getSeedCtx();
      // A human fighter, proficient with martial weapons but no exotic one: the sword in two hands only
      const bjorn = await findSeededCharacter("Bjorn Ironhand");
      const sword = itemMap["Bastard Sword"];
      // Refused with an issue, which the form shows and can force
      const refusal = await add(session, bjorn.id, sword, equipped("Main Hand", 1)).catch((error: unknown) => error);
      expect(refusal).toMatchObject({
        refusal: "invalid",
        issues: [
          {
            category: "requirements",
            message: "Bastard Sword is too large to use in one hand without its proficiency",
            entityName: "Bastard Sword",
            entityType: "items",
          },
        ],
      });
      expect(await add(session, bjorn.id, sword, equipped("Two Handed", 1))).toMatchObject({ location: "Two Handed" });
      await remove(session, bjorn.id, sword);
      expect(await add(session, bjorn.id, sword, { ...equipped("Main Hand", 1), force: true })).toMatchObject({
        location: "Main Hand",
      });
      // A dwarf fighter treats the waraxe as a martial weapon, in one hand too
      const kael = await findSeededCharacter("Kael Stormborn");
      expect(await add(session, kael.id, itemMap["Dwarven Waraxe"], equipped("Main Hand", 1))).toMatchObject({
        location: "Main Hand",
      });
    });

    test("checks a variant's own requirements beside its template's, each starting at level 1", async () => {
      const { session, character, newItem } = await setup();
      const template = await newItem({}, { [ITEM_TYPE]: "Armor", [ITEM_IS_TEMPLATE]: true });
      const variant = await newItem({ links: { madeFrom: template.id } }, { [ITEM_TYPE]: "Armor" });
      const strengthAtLeast = (entityId: string, value: string) =>
        Requirements.create(db, {
          entityId,
          entityType: "items",
          level: "1",
          target: "abilities.strength.misc",
          value,
          valueType: "number",
          operator: "greater_than_or_equal",
        });
      // The template's met, the variant's own unmet: the variant can't be worn
      await strengthAtLeast(template.id, "0");
      await strengthAtLeast(variant.id, "30");
      RulesetViews.invalidate(character.rulesetId);

      await expect(add(session, character.id, variant.id, equipped("Torso"))).rejects.toMatchObject({
        refusal: "invalid",
      });
    });

    test("refuses an item whose requirements the character doesn't meet, unless forced", async () => {
      const { session, character, newItem } = await setup();
      const armor = await newItem({}, { [ITEM_TYPE]: "Armor" });
      await Requirements.create(db, {
        entityId: armor.id,
        entityType: "items",
        level: "1",
        target: "abilities.strength.misc",
        value: "30",
        valueType: "number",
        operator: "greater_than_or_equal",
      });
      RulesetViews.invalidate(character.rulesetId);

      await expect(add(session, character.id, armor.id, equipped("Torso"))).rejects.toMatchObject({
        refusal: "invalid",
      });
      expect(await add(session, character.id, armor.id, { ...equipped("Torso"), force: true })).toMatchObject({
        location: "Torso",
      });
    });
  });
});
