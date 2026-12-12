import { describe, expect, test } from "bun:test";

import { ConflictError, NotFoundError, UnprocessableEntityError } from "@/server/errors/index.ts";
import { ModifiersService } from "@/server/services/rulesets/customization/modifiers/index.ts";
import { RequirementsService } from "@/server/services/rulesets/customization/requirements/index.ts";
import { EntitiesService } from "@/server/services/rulesets/entities/index.ts";
import { RulesetPacksService } from "@/server/services/rulesets/packs/index.ts";
import { RulesetSettingsService } from "@/server/services/rulesets/settings/index.ts";
import { BASE_RULES_OPTIONS } from "@/shared/enums.ts";
import type { RulesetPack } from "@/shared/rulesetPack.ts";
import { createSeededTestRuleset } from "@/tests/support/rulesets.ts";
import { getSeedCtx } from "@/tests/support/seed.ts";
import { createTestUser } from "@/tests/support/users.ts";
import { DND35_BASE_RULES } from "@/vocabulary/dnd3.5/baseRules.ts";
import { CLASS_HD, CLASS_LEVEL_BAB, CLASS_LEVEL_SKILL_POINTS } from "@/vocabulary/dnd3.5/fields/index.ts";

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
    expect(RulesetPacksService.getPack(strangerSession, privateFork.id)).rejects.toEqual(
      new NotFoundError("Ruleset not found"),
    );

    const basePack = await RulesetPacksService.getPack(ownerSession, privateFork.id);
    const otherBaseRules = BASE_RULES_OPTIONS.find((rules) => rules !== DND35_BASE_RULES)!;

    // Mismatched base rules against explicit 3.5 base ruleset
    expect(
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
    expect(
      RulesetPacksService.validatePack(ownerSession, {
        pack: { ...basePack, entities: [dupEntity, dupEntity] },
      }),
    ).rejects.toEqual(new UnprocessableEntityError('Pack contains duplicate feats named "Duplicate Feat"'));

    // Duplicate ruleset name on import
    expect(
      RulesetPacksService.importPack(ownerSession, {
        name: "Secret Pack Ruleset",
        pack: basePack,
      }),
    ).rejects.toEqual(new ConflictError("A ruleset with this name already exists"));
  });
});
