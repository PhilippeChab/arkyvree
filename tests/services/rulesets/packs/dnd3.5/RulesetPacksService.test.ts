import { describe, expect, test } from "bun:test";

import { db } from "@/server/database/index.ts";
import { ConflictError, ForbiddenError, NotFoundError, UnprocessableEntityError } from "@/server/errors/index.ts";
import { RulesetExtensions, Rulesets } from "@/server/repositories/index.ts";
import { CharactersService } from "@/server/services/characters/index.ts";
import { CharacterInventoryService } from "@/server/services/characters/inventory/index.ts";
import { ModifiersService } from "@/server/services/rulesets/customization/modifiers/index.ts";
import { RequirementsService } from "@/server/services/rulesets/customization/requirements/index.ts";
import { EntitiesService } from "@/server/services/rulesets/entities/index.ts";
import { RulesetExtensionsService } from "@/server/services/rulesets/extensions/index.ts";
import { RulesetsService } from "@/server/services/rulesets/index.ts";
import { RulesetPacksService } from "@/server/services/rulesets/packs/index.ts";
import { RulesetSettingsService } from "@/server/services/rulesets/settings/index.ts";
import { BASE_RULES_OPTIONS } from "@/shared/enums.ts";
import type { RulesetPack } from "@/shared/rulesetPack.ts";
import { addRulesetContributor } from "@/tests/support/contributors.ts";
import { createSeededTestRuleset } from "@/tests/support/rulesets.ts";
import { getSeedCtx } from "@/tests/support/seed.ts";
import { createTestUser } from "@/tests/support/users.ts";
import { createFormCharacter } from "@/tests/support/v1.ts";
import { DND35_BASE_RULES } from "@/vocabulary/dnd3.5/baseRules.ts";
import {
  CLASS_HD,
  CLASS_LEVEL_BAB,
  CLASS_LEVEL_SKILL_POINTS,
  FEAT_SELECTABLE,
  ITEM_TYPE,
} from "@/vocabulary/dnd3.5/fields/index.ts";
import { ITEM_TYPES } from "@/vocabulary/dnd3.5/itemTemplates.ts";

/** Strips export timestamp and ruleset metadata so two exported packs can be compared strictly by delta content. */
function packDeltaOf(pack: RulesetPack) {
  return {
    baseRules: pack.baseRules,
    entities: pack.entities,
    kind: pack.kind,
    schemaVersion: pack.schemaVersion,
    settings: pack.settings,
    tombstones: pack.tombstones,
  };
}

describe("RulesetPacksService", () => {
  test("round-trips added entities, owned levels, links, modifiers, requirements, overrides, tombstones, and settings", async () => {
    const { session: ownerSession, user: owner } = await createTestUser();
    const { session: importerSession } = await createTestUser();

    const source = await createSeededTestRuleset(owner.id, {
      description: "Custom spellsword homebrew pack",
      name: "Pack Source Ruleset",
      private: false,
    });
    const seed = await getSeedCtx();

    // 1. Add a custom feat linked to General with a modifier, a modifier requirement, and an entity requirement
    const generalPool = (
      await EntitiesService.getEntities(
        ownerSession,
        source.id,
        "aptitudes",
        { search: "General" },
        { limit: 10, page: 1 },
      )
    ).items.find((apt) => apt.name === "General");
    expect(generalPool).toBeDefined();

    const customFeat = await EntitiesService.createEntity(ownerSession, source.id, "feats", {
      description: "Adds +2 to Strength",
      fields: {},
      links: { listedIn: [{ toId: generalPool!.id }] },
      name: "Pack Titan Grip",
    });
    const mod = await ModifiersService.createModifier(ownerSession, source.id, "feats", customFeat.id, {
      operator: "add",
      target: "abilities.strength.misc",
      value: "2",
    });
    await RequirementsService.createRequirement(ownerSession, source.id, "modifiers", mod.id, {
      level: "1",
      operator: "greater_than_or_equal",
      target: "abilities.strength.total",
      value: "13",
    });
    await RequirementsService.createRequirement(ownerSession, source.id, "feats", customFeat.id, {
      level: "1",
      operator: "greater_than_or_equal",
      target: "abilities.strength.base",
      value: "12",
    });

    // 2. Add a custom class with an owned level 1 granting the custom feat
    const customClass = await EntitiesService.createEntity(ownerSession, source.id, "classes", {
      description: "Pack custom martial class",
      fields: { [CLASS_HD]: 10 },
      links: {},
      name: "Pack Vanguard",
    });
    await EntitiesService.createOwnedEntity(ownerSession, source.id, "classes", customClass.id, {
      fields: { [CLASS_LEVEL_BAB]: 1, [CLASS_LEVEL_SKILL_POINTS]: 4 },
      links: { grants: [{ free: true, toId: customFeat.id, viaId: generalPool!.id }] },
      position: 1,
    });

    // 3. Override an inherited skill
    const inheritedSkill = (
      await EntitiesService.getEntities(ownerSession, source.id, "skills", { search: "Climb" }, { limit: 10, page: 1 })
    ).items.find((skill) => skill.name === "Climb");
    expect(inheritedSkill).toBeDefined();
    await EntitiesService.updateEntity(ownerSession, source.id, "skills", inheritedSkill!.id, {
      description: "Edited climb description for pack test",
      fields: {},
      links: {},
      name: "Climb",
    });

    // 4. Delete (tombstone) an inherited language
    const inheritedLanguage = (
      await EntitiesService.getEntities(
        ownerSession,
        source.id,
        "languages",
        { search: "Sylvan" },
        { limit: 10, page: 1 },
      )
    ).items.find((lang) => lang.name === "Sylvan");
    expect(inheritedLanguage).toBeDefined();
    await EntitiesService.deleteEntity(ownerSession, source.id, "languages", inheritedLanguage!.id);

    // 5. Override ruleset settings
    const currentSettings = await RulesetSettingsService.getSettings(ownerSession, source.id);
    await RulesetSettingsService.updateSettings(ownerSession, source.id, {
      fields: currentSettings.fields,
      links: currentSettings.links,
    });

    // Export from owner's ruleset
    const exported = await RulesetPacksService.getPack(ownerSession, source.id);
    expect(exported.schemaVersion).toBe(1);
    expect(exported.baseRules).toBe(DND35_BASE_RULES);
    expect(exported.entities.map((e) => `${e.action}:${e.entityType}:${e.name}`)).toEqual([
      "create:classes:Pack Vanguard",
      "create:feats:Pack Titan Grip",
      "override:skills:Climb",
    ]);
    expect(exported.tombstones).toEqual([{ entityType: "languages", name: "Sylvan" }]);
    expect(exported.settings).toBeDefined();

    // Preview import as a different user (proves cross-user portability with zero raw UUID coupling)
    const preview = await RulesetPacksService.validatePack(importerSession, { pack: exported });
    expect(preview.baseRuleset.id).toBe(seed.rulesetId);
    expect(preview.warnings).toEqual([]);
    expect(preview.summary).toEqual({
      added: 2,
      deleted: 1,
      hasSettings: true,
      modified: 1,
      modifiers: 1,
      owned: 1,
      requirements: 2,
    });

    // Import into a brand-new draft ruleset owned by importer
    const imported = await RulesetPacksService.importPack(importerSession, {
      name: "Imported Pack Copy",
      pack: exported,
      private: true,
    });
    expect(imported.ruleset.name).toBe("Imported Pack Copy");
    expect(imported.ruleset.status).toBe("Draft");
    expect(imported.ruleset.rulesetId).toBe(seed.rulesetId);
    expect(imported.warnings).toEqual([]);

    // Re-export the imported ruleset and assert full lossless round-trip parity
    const reExported = await RulesetPacksService.getPack(importerSession, imported.ruleset.id);
    expect(packDeltaOf(reExported)).toEqual(packDeltaOf(exported));
  });

  test("warns and skips unresolved links, unknown fields, and missing override or tombstone targets", async () => {
    const { session } = await createTestUser();

    const pack: RulesetPack = {
      baseRules: DND35_BASE_RULES,
      description: "Pack with missing references",
      entities: [
        {
          action: "override",
          description: "Override for a feat that does not exist in base",
          entityType: "feats",
          fields: { NON_EXISTENT_FIELD: "ignored" },
          links: [{ role: "listedIn", toName: "No Such Pool", toType: "aptitudes" }],
          modifiers: [],
          name: "Ghost Feat",
          owned: [],
          requirements: [],
        },
      ],
      exportedAt: new Date().toISOString(),
      kind: "ruleset",
      name: "Warning Pack",
      schemaVersion: 1,
      tombstones: [{ entityType: "languages", name: "No Such Language" }],
    };

    const preview = await RulesetPacksService.validatePack(session, { pack });
    expect(preview.summary.added).toBe(1);
    expect(preview.summary.modified).toBe(0);
    expect(preview.summary.deleted).toBe(0);
    expect(preview.warnings.length).toBe(4);
  });

  test("refuses mismatched base rules, duplicate entities, duplicate ruleset names, and unauthorized exports", async () => {
    const { session: ownerSession, user: owner } = await createTestUser();
    const { session: strangerSession } = await createTestUser();
    const seed = await getSeedCtx();

    const privateFork = await createSeededTestRuleset(owner.id, {
      name: "Secret Pack Ruleset",
      private: true,
    });
    await expect(RulesetPacksService.getPack(strangerSession, privateFork.id)).rejects.toEqual(
      new NotFoundError("Ruleset not found"),
    );
    await expect(RulesetPacksService.getPack(ownerSession, seed.rulesetId)).rejects.toEqual(
      new UnprocessableEntityError("Only user-created forked rulesets can be exported as packs"),
    );

    const basePack = await RulesetPacksService.getPack(ownerSession, privateFork.id);
    const otherBaseRules = BASE_RULES_OPTIONS.find((rules) => rules !== DND35_BASE_RULES)!;

    // Mismatched base rules against explicit 3.5 base ruleset
    await expect(
      RulesetPacksService.validatePack(ownerSession, {
        baseRulesetId: seed.rulesetId,
        pack: { ...basePack, baseRules: otherBaseRules },
      }),
    ).rejects.toEqual(
      new UnprocessableEntityError(
        `Pack targets "${otherBaseRules}", which does not match base ruleset "${DND35_BASE_RULES}"`,
      ),
    );

    // Duplicate entity in pack
    const dupEntity = {
      action: "create" as const,
      description: null,
      entityType: "feats",
      fields: {},
      links: [],
      modifiers: [],
      name: "Duplicate Feat",
      owned: [],
      requirements: [],
    };
    await expect(
      RulesetPacksService.validatePack(ownerSession, {
        pack: { ...basePack, entities: [dupEntity, dupEntity] },
      }),
    ).rejects.toEqual(new UnprocessableEntityError('Pack contains duplicate feats named "Duplicate Feat"'));

    // Duplicate packKey across distinct entity names
    const sharedKey = crypto.randomUUID();
    await expect(
      RulesetPacksService.validatePack(ownerSession, {
        pack: {
          ...basePack,
          entities: [
            { ...dupEntity, key: sharedKey, name: "Keyed Feat A" },
            { ...dupEntity, key: sharedKey, name: "Keyed Feat B" },
          ],
        },
      }),
    ).rejects.toEqual(new UnprocessableEntityError(`Pack contains duplicate key "${sharedKey}" on feats`));

    // Duplicate ruleset name on import
    await expect(
      RulesetPacksService.importPack(ownerSession, {
        name: "Secret Pack Ruleset",
        pack: basePack,
      }),
    ).rejects.toEqual(new ConflictError("A ruleset with this name already exists"));
  });

  test("auto-detects matching rulesets by packId and updates in place, preserving UUIDs across edits and renames", async () => {
    const { session: authorSession, user: author } = await createTestUser();
    const { session: playerSession } = await createTestUser();

    const source = await createSeededTestRuleset(author.id, { name: "Pack Author V1", private: false });
    const generalPool = (
      await EntitiesService.getEntities(
        authorSession,
        source.id,
        "aptitudes",
        { search: "General" },
        { limit: 10, page: 1 },
      )
    ).items.find((apt) => apt.name === "General")!;

    const keptFeat = await EntitiesService.createEntity(authorSession, source.id, "feats", {
      description: "V1 description",
      fields: {},
      links: { listedIn: [{ toId: generalPool.id }] },
      name: "Shield Bash",
    });
    const droppedFeat = await EntitiesService.createEntity(authorSession, source.id, "feats", {
      description: "Will be removed in v2",
      fields: {},
      links: { listedIn: [{ toId: generalPool.id }] },
      name: "Temporary Trick",
    });
    expect(droppedFeat.id).toBeDefined();

    // Export v1 and import as another user
    const v1 = await RulesetPacksService.getPack(authorSession, source.id);
    expect(v1.packId).toBe(source.id);
    const imported = await RulesetPacksService.importPack(playerSession, {
      name: "Player Homebrew Copy",
      pack: v1,
      private: true,
    });
    const v1FeatInCopy = (
      await EntitiesService.getEntities(
        playerSession,
        imported.ruleset.id,
        "feats",
        { search: "Shield Bash" },
        { limit: 10, page: 1 },
      )
    ).items.find((feat) => feat.name === "Shield Bash")!;
    expect(v1FeatInCopy).toBeDefined();

    // Author evolves the ruleset: renames Shield Bash -> Heavy Shield Bash, removes Temporary Trick, adds Bulwark
    await EntitiesService.updateEntity(authorSession, source.id, "feats", keptFeat.id, {
      description: "V2 improved description",
      name: "Heavy Shield Bash",
    });
    await EntitiesService.deleteEntity(authorSession, source.id, "feats", droppedFeat.id);
    await EntitiesService.createEntity(authorSession, source.id, "feats", {
      description: "Brand new in v2",
      fields: {},
      links: { listedIn: [{ toId: generalPool.id }] },
      name: "Bulwark Stance",
    });

    const v2 = await RulesetPacksService.getPack(authorSession, source.id);
    expect(v2.packId).toBe(v1.packId);

    // Preview on importer's side auto-detects the existing copy by packId
    const importPreview = await RulesetPacksService.validatePack(playerSession, { pack: v2 });
    expect(importPreview.matchingRulesets).toEqual([
      { id: imported.ruleset.id, name: "Player Homebrew Copy", status: "Draft" },
    ]);

    // Update preview reports exact diff counts
    const updatePreview = await RulesetPacksService.validatePackUpdate(playerSession, imported.ruleset.id, {
      pack: v2,
    });
    expect(updatePreview.packIdMatches).toBe(true);
    expect(updatePreview.summary.added).toBe(1);
    expect(updatePreview.summary.updated).toBe(1);
    expect(updatePreview.summary.renamed).toBe(1);
    expect(updatePreview.summary.removed).toBe(1);
    expect(updatePreview.summary.blocked).toBe(0);

    // Apply update in place and verify Shield Bash kept its EXACT entity UUID after rename!
    const updated = await RulesetPacksService.updatePack(playerSession, imported.ruleset.id, { pack: v2 });
    expect(updated.summary).toEqual(updatePreview.summary);
    const renamedInCopy = await EntitiesService.getEntity(playerSession, imported.ruleset.id, "feats", v1FeatInCopy.id);
    expect(renamedInCopy.name).toBe("Heavy Shield Bash");
    expect(renamedInCopy.description).toBe("V2 improved description");
    const bulwark = (
      await EntitiesService.getEntities(
        playerSession,
        imported.ruleset.id,
        "feats",
        { search: "Bulwark Stance" },
        { limit: 10, page: 1 },
      )
    ).items.find((feat) => feat.name === "Bulwark Stance");
    expect(bulwark).toBeDefined();
    const gone = (
      await EntitiesService.getEntities(
        playerSession,
        imported.ruleset.id,
        "feats",
        { search: "Temporary Trick" },
        { limit: 10, page: 1 },
      )
    ).items.find((feat) => feat.name === "Temporary Trick");
    expect(gone).toBeUndefined();
  });

  test("protects characters during in-place pack updates by keeping in-use entities instead of breaking references", async () => {
    const { session: ownerSession, user: owner } = await createTestUser();
    const source = await createSeededTestRuleset(owner.id, { name: "Character Guard Pack", private: false });

    await EntitiesService.createEntity(ownerSession, source.id, "items", {
      description: "Custom item carried by a character",
      fields: { [ITEM_TYPE]: ITEM_TYPES[0] },
      links: {},
      name: "Aether Lantern",
    });

    const v1 = await RulesetPacksService.getPack(ownerSession, source.id);
    const copy = (
      await RulesetPacksService.importPack(ownerSession, { name: "Playable Campaign Fork", pack: v1, private: true })
    ).ruleset;
    const itemInCopy = (
      await EntitiesService.getEntities(
        ownerSession,
        copy.id,
        "items",
        { search: "Aether Lantern" },
        { limit: 10, page: 1 },
      )
    ).items.find((item) => item.name === "Aether Lantern")!;
    expect(itemInCopy).toBeDefined();

    // Create a character on the imported ruleset and place the pack's custom item in their inventory
    const character = await createFormCharacter(owner.id, copy.id, "Protected Hero");
    await CharacterInventoryService.addItem(ownerSession, character.id, itemInCopy.id, 1, null, null, null, [], true);

    // Apply an empty v2 pack that drops Aether Lantern
    const v2: RulesetPack = { ...v1, entities: [] };
    const preview = await RulesetPacksService.validatePackUpdate(ownerSession, copy.id, { pack: v2 });
    expect(preview.summary.blocked).toBe(1);
    expect(preview.summary.removed).toBe(0);
    expect(preview.warnings.some((warning) => warning.includes("Aether Lantern"))).toBe(true);

    const applied = await RulesetPacksService.updatePack(ownerSession, copy.id, { pack: v2 });
    expect(applied.summary.blocked).toBe(1);

    // Aether Lantern is still intact and the character sheet still loads cleanly!
    const kept = await EntitiesService.getEntity(ownerSession, copy.id, "items", itemInCopy.id);
    expect(kept.name).toBe("Aether Lantern");
    const sheet = await CharactersService.getCharacter(ownerSession, character.id);
    expect(sheet.name).toBe("Protected Hero");
  });

  test("exports subscribed published extensions and auto-subscribes them on import", async () => {
    const { session: ownerSession, user: owner } = await createTestUser();
    const { session: importerSession } = await createTestUser();
    const seed = await getSeedCtx();

    const systemExtensions = (await Rulesets.findMany(db, { system: true })).filter(
      (ruleset) => ruleset.kind === "extension" && ruleset.rulesetId === seed.rulesetId,
    );
    expect(systemExtensions.length).toBeGreaterThan(0);
    const ext = systemExtensions[0];

    const source = await createSeededTestRuleset(owner.id, { name: "Extension Pack Source", private: false });
    await RulesetExtensionsService.subscribeExtension(ownerSession, source.id, [ext.id]);

    const pack = await RulesetPacksService.getPack(ownerSession, source.id);
    expect(pack.extensions).toEqual([ext.name]);

    const imported = await RulesetPacksService.importPack(importerSession, {
      name: "Extension Pack Copy",
      pack,
      private: true,
    });
    expect(imported.extensions.matched).toEqual([{ id: ext.id, name: ext.name }]);
    expect(imported.extensions.missing).toEqual([]);
    const subscribed = await RulesetExtensions.findMany(db, { rulesetId: imported.ruleset.id });
    expect(subscribed.map((row) => row.extensionId)).toEqual([ext.id]);
  });

  test("handles circular name swaps on update and restores write-always default fields", async () => {
    const { session, user } = await createTestUser();
    const source = await createSeededTestRuleset(user.id, { name: "Swap Pack Source", private: false });
    const generalPool = (
      await EntitiesService.getEntities(session, source.id, "aptitudes", { search: "General" }, { limit: 10, page: 1 })
    ).items.find((apt) => apt.name === "General")!;

    await EntitiesService.createEntity(session, source.id, "feats", {
      description: "First feat",
      fields: {},
      links: { listedIn: [{ toId: generalPool.id }] },
      name: "Swap Alpha",
    });
    await EntitiesService.createEntity(session, source.id, "feats", {
      description: "Second feat",
      fields: {},
      links: { listedIn: [{ toId: generalPool.id }] },
      name: "Swap Beta",
    });

    const v1 = await RulesetPacksService.getPack(session, source.id);
    const copy = (await RulesetPacksService.importPack(session, { name: "Swap Pack Copy", pack: v1 })).ruleset;
    const copyFeats = (
      await EntitiesService.getEntities(session, copy.id, "feats", { search: "Swap " }, { limit: 10, page: 1 })
    ).items;
    const alphaInCopy = copyFeats.find((feat) => feat.name === "Swap Alpha")!;
    const betaInCopy = copyFeats.find((feat) => feat.name === "Swap Beta")!;

    // Swap names via packKey AND omit FEAT_SELECTABLE so replaceParts must restore the write-always default
    const v2: RulesetPack = {
      ...v1,
      entities: v1.entities.map((entity) => ({
        ...entity,
        fields: {},
        name: entity.name === "Swap Alpha" ? "Swap Beta" : "Swap Alpha",
      })),
    };
    const updated = await RulesetPacksService.updatePack(session, copy.id, { pack: v2 });
    expect(updated.summary.renamed).toBe(2);
    expect(updated.summary.updated).toBe(2);

    const alphaAfter = await EntitiesService.getEntity(session, copy.id, "feats", alphaInCopy.id);
    const betaAfter = await EntitiesService.getEntity(session, copy.id, "feats", betaInCopy.id);
    expect(alphaAfter.name).toBe("Swap Beta");
    expect(betaAfter.name).toBe("Swap Alpha");
    expect((alphaAfter.fields as Record<string, unknown>)[FEAT_SELECTABLE]).toBe(true);
  });

  test("reverts dropped base overrides and restores dropped tombstones on update", async () => {
    const { session, user } = await createTestUser();
    const source = await createSeededTestRuleset(user.id, { name: "Revert Pack Source", private: false });

    const spot = (
      await EntitiesService.getEntities(session, source.id, "skills", { search: "Spot" }, { limit: 10, page: 1 })
    ).items.find((skill) => skill.name === "Spot")!;
    const baseSpotDescription = spot.description;
    await EntitiesService.updateEntity(session, source.id, "skills", spot.id, {
      description: "Overridden Spot in v1",
      name: "Spot",
    });

    const abyssal = (
      await EntitiesService.getEntities(session, source.id, "languages", { search: "Abyssal" }, { limit: 10, page: 1 })
    ).items.find((lang) => lang.name === "Abyssal")!;
    await EntitiesService.deleteEntity(session, source.id, "languages", abyssal.id);

    const v1 = await RulesetPacksService.getPack(session, source.id);
    const copy = (await RulesetPacksService.importPack(session, { name: "Revert Pack Copy", pack: v1 })).ruleset;

    const spotV1 = (
      await EntitiesService.getEntities(session, copy.id, "skills", { search: "Spot" }, { limit: 10, page: 1 })
    ).items.find((skill) => skill.name === "Spot")!;
    expect(spotV1.description).toBe("Overridden Spot in v1");
    const abyssalV1 = (
      await EntitiesService.getEntities(session, copy.id, "languages", { search: "Abyssal" }, { limit: 10, page: 1 })
    ).items.find((lang) => lang.name === "Abyssal");
    expect(abyssalV1).toBeUndefined();

    // v2 drops both the Spot override and the Abyssal tombstone
    const v2: RulesetPack = { ...v1, entities: [], tombstones: [] };
    const updated = await RulesetPacksService.updatePack(session, copy.id, { pack: v2 });
    expect(updated.summary.reverted).toBe(1);
    expect(updated.summary.blocked).toBe(0);

    const spotV2 = (
      await EntitiesService.getEntities(session, copy.id, "skills", { search: "Spot" }, { limit: 10, page: 1 })
    ).items.find((skill) => skill.name === "Spot")!;
    expect(spotV2.description).toBe(baseSpotDescription);
    const abyssalV2 = (
      await EntitiesService.getEntities(session, copy.id, "languages", { search: "Abyssal" }, { limit: 10, page: 1 })
    ).items.find((lang) => lang.name === "Abyssal");
    expect(abyssalV2).toBeDefined();
  });

  test("preserves owned entity UUIDs on update, removes unused owned rows, and adds new owned rows", async () => {
    const { session, user } = await createTestUser();
    const source = await createSeededTestRuleset(user.id, { name: "Owned Update Source", private: false });

    const cls = await EntitiesService.createEntity(session, source.id, "classes", {
      description: "Custom martial class",
      fields: { [CLASS_HD]: 10 },
      links: {},
      name: "Runeblade",
    });
    await EntitiesService.createOwnedEntity(session, source.id, "classes", cls.id, {
      fields: { [CLASS_LEVEL_BAB]: 1, [CLASS_LEVEL_SKILL_POINTS]: 4 },
      links: {},
      position: 1,
    });
    await EntitiesService.createOwnedEntity(session, source.id, "classes", cls.id, {
      fields: { [CLASS_LEVEL_BAB]: 2, [CLASS_LEVEL_SKILL_POINTS]: 4 },
      links: {},
      position: 2,
    });

    const v1 = await RulesetPacksService.getPack(session, source.id);
    const copy = (await RulesetPacksService.importPack(session, { name: "Owned Update Copy", pack: v1 })).ruleset;
    const copyClass = (
      await EntitiesService.getEntities(session, copy.id, "classes", { search: "Runeblade" }, { limit: 10, page: 1 })
    ).items.find((row) => row.name === "Runeblade")!;
    const levelsV1 = await EntitiesService.getOwnedEntities(session, copy.id, "classes", copyClass.id);
    expect(levelsV1).toHaveLength(2);
    const level1Id = levelsV1.find((lvl) => lvl.position === 1)!.id;

    // v2 updates level 1 BAB (1 -> 2) and drops unused level 2
    const v2: RulesetPack = {
      ...v1,
      entities: v1.entities.map((entity) => ({
        ...entity,
        owned: entity.owned
          .filter((lvl) => lvl.position === 1)
          .map((lvl) => ({ ...lvl, fields: { ...lvl.fields, [CLASS_LEVEL_BAB]: 2 } })),
      })),
    };
    await RulesetPacksService.updatePack(session, copy.id, { pack: v2 });
    const levelsV2 = await EntitiesService.getOwnedEntities(session, copy.id, "classes", copyClass.id);
    expect(levelsV2).toHaveLength(1);
    expect(levelsV2[0].id).toBe(level1Id);
    expect((levelsV2[0].fields as Record<string, unknown>)[CLASS_LEVEL_BAB]).toBe(2);

    // v3 re-adds level 2 alongside existing level 1
    await RulesetPacksService.updatePack(session, copy.id, { pack: v1 });
    const levelsV3 = await EntitiesService.getOwnedEntities(session, copy.id, "classes", copyClass.id);
    expect(levelsV3).toHaveLength(2);
    expect(levelsV3.find((lvl) => lvl.position === 1)!.id).toBe(level1Id);
  });

  test("resolves unsorted forward single-links on import, settings links to pack entities, and single-links to brand-new v2 entities", async () => {
    const { session } = await createTestUser();
    const skillKey = crypto.randomUUID();
    const ability1Key = crypto.randomUUID();
    const ability2Key = crypto.randomUUID();

    // Unsorted: skill appears BEFORE the custom ability it single-links to, and settings also single-links to it
    const v1: RulesetPack = {
      baseRules: DND35_BASE_RULES,
      description: "Forward single-link pack",
      entities: [
        {
          action: "create",
          description: "Skill linked to custom ability",
          entityType: "skills",
          fields: {},
          key: skillKey,
          links: [{ role: "keyAbility", toName: "Aether", toType: "abilities" }],
          modifiers: [],
          name: "Aetherology",
          owned: [],
          requirements: [],
        },
        {
          action: "create",
          description: "Custom ability",
          entityType: "abilities",
          fields: {},
          key: ability1Key,
          links: [],
          modifiers: [],
          name: "Aether",
          owned: [],
          requirements: [],
        },
      ],
      exportedAt: new Date().toISOString(),
      kind: "ruleset",
      name: "Forward Link Pack",
      packId: crypto.randomUUID(),
      schemaVersion: 1,
      settings: {
        fields: {},
        links: [{ role: "skillPointAbility", toName: "Aether", toType: "abilities" }],
      },
    };

    const imported = await RulesetPacksService.importPack(session, { name: "Forward Link Copy", pack: v1 });
    expect(imported.warnings).toEqual([]);
    const copyId = imported.ruleset.id;
    const skillV1 = (
      await EntitiesService.getEntities(session, copyId, "skills", { search: "Aetherology" }, { limit: 10, page: 1 })
    ).items.find((row) => row.name === "Aetherology")!;
    expect(skillV1).toBeDefined();

    // v2 adds brand-new ability Resonance and updates existing Aetherology to single-link to Resonance
    const v2: RulesetPack = {
      ...v1,
      entities: [
        {
          ...v1.entities[0],
          links: [{ role: "keyAbility", toName: "Resonance", toType: "abilities" }],
        },
        v1.entities[1],
        {
          action: "create",
          description: "Second custom ability added in v2",
          entityType: "abilities",
          fields: {},
          key: ability2Key,
          links: [],
          modifiers: [],
          name: "Resonance",
          owned: [],
          requirements: [],
        },
      ],
      settings: {
        fields: {},
        links: [{ role: "skillPointAbility", toName: "Resonance", toType: "abilities" }],
      },
    };
    const updated = await RulesetPacksService.updatePack(session, copyId, { pack: v2 });
    expect(updated.warnings).toEqual([]);
    const reexported = await RulesetPacksService.getPack(session, copyId);
    const reSkill = reexported.entities.find((entity) => entity.name === "Aetherology")!;
    expect(reSkill.links).toEqual([{ role: "keyAbility", toName: "Resonance", toType: "abilities" }]);
    expect(reexported.settings?.links).toEqual([
      { role: "skillPointAbility", toName: "Resonance", toType: "abilities" },
    ]);
  });

  test("refuses blocked-entity name collisions, protects in-use base tombstones, enforces contributor/archive guards, and warns on packId mismatch", async () => {
    const { session: ownerSession, user: owner } = await createTestUser();
    const { session: editorSession, user: editor } = await createTestUser();
    const { session: viewerSession, user: viewer } = await createTestUser();
    const seed = await getSeedCtx();

    const source = await createSeededTestRuleset(owner.id, { name: "Guard Matrix Source", private: false });
    await EntitiesService.createEntity(ownerSession, source.id, "items", {
      description: "Carried item",
      fields: { [ITEM_TYPE]: ITEM_TYPES[0] },
      links: {},
      name: "Guard Amulet",
    });

    const v1 = await RulesetPacksService.getPack(ownerSession, source.id);
    const copy = (await RulesetPacksService.importPack(ownerSession, { name: "Guard Matrix Copy", pack: v1 })).ruleset;
    const itemInCopy = (
      await EntitiesService.getEntities(
        ownerSession,
        copy.id,
        "items",
        { search: "Guard Amulet" },
        { limit: 10, page: 1 },
      )
    ).items.find((item) => item.name === "Guard Amulet")!;

    // Character on copy uses Guard Amulet AND its creation race
    const character = await createFormCharacter(owner.id, copy.id, "Matrix Guard Hero");
    await CharacterInventoryService.addItem(ownerSession, character.id, itemInCopy.id, 1, null, null, null, [], true);
    const sheet = await CharactersService.getCharacter(ownerSession, character.id);
    const identityBlock = sheet.blocks.find((block) => block.key === "identity");
    const charRaceName =
      identityBlock?.kind === "fields"
        ? (identityBlock as { fields?: { key: string; value: unknown }[] }).fields?.find((f) => f.key === "race")?.value
        : undefined;

    // 1. Blocked-entity name collision: Backup Charm renamed to "Guard Amulet" while in-use Guard Amulet stays
    const otherItem = await EntitiesService.createEntity(ownerSession, copy.id, "items", {
      description: "Second item",
      fields: { [ITEM_TYPE]: ITEM_TYPES[0] },
      links: {},
      name: "Backup Charm",
    });
    expect(otherItem.id).toBeDefined();
    const copyPack = await RulesetPacksService.getPack(ownerSession, copy.id);
    const backupEntity = copyPack.entities.find((entity) => entity.name === "Backup Charm")!;
    const trueCollisionPack: RulesetPack = {
      ...copyPack,
      entities: [{ ...backupEntity, name: "Guard Amulet" }],
    };
    await expect(
      RulesetPacksService.validatePackUpdate(ownerSession, copy.id, { pack: trueCollisionPack }),
    ).rejects.toEqual(
      new ConflictError(
        'Cannot name items "Guard Amulet" because an in-use entity with that name must stay in this ruleset',
      ),
    );

    // 2. Blocked tombstone on character's base race + packId mismatch warning
    const tombstonePack: RulesetPack = {
      ...copyPack,
      packId: crypto.randomUUID(),
      tombstones: typeof charRaceName === "string" ? [{ entityType: "races", name: charRaceName }] : [],
    };
    const mismatchPreview = await RulesetPacksService.validatePackUpdate(ownerSession, copy.id, {
      pack: tombstonePack,
    });
    expect(mismatchPreview.packIdMatches).toBe(false);
    expect(mismatchPreview.warnings.some((w) => w.includes("different Pack ID"))).toBe(true);
    if (typeof charRaceName === "string") expect(mismatchPreview.summary.blocked).toBeGreaterThanOrEqual(1);

    // 3. Non-owner Editor contributor skips subscribing new extensions with a warning; Viewer is forbidden
    await addRulesetContributor(copy.id, editor, owner.id, "Editor");
    await addRulesetContributor(copy.id, viewer, owner.id, "Viewer");
    const sysExt = (await Rulesets.findMany(db, { system: true })).find(
      (ruleset) => ruleset.kind === "extension" && ruleset.rulesetId === seed.rulesetId,
    )!;
    const editorUpdate = await RulesetPacksService.updatePack(editorSession, copy.id, {
      pack: { ...copyPack, extensions: [sysExt.name] },
    });
    expect(editorUpdate.warnings.some((w) => w.includes("Skipped subscribing new extension"))).toBe(true);
    expect(await RulesetExtensions.findMany(db, { rulesetId: copy.id })).toEqual([]);
    await expect(RulesetPacksService.validatePackUpdate(viewerSession, copy.id, { pack: copyPack })).rejects.toEqual(
      new ForbiddenError("Cannot edit another user's ruleset"),
    );

    // 4. Archived ruleset refuses pack updates with 409 ConflictError
    await RulesetsService.archiveRuleset(ownerSession, copy.id);
    await expect(RulesetPacksService.validatePackUpdate(ownerSession, copy.id, { pack: copyPack })).rejects.toEqual(
      new ConflictError("This ruleset is archived"),
    );
  });
});
