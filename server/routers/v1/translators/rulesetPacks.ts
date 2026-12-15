/** Portable ruleset pack answers as v1 translates them from `RulesetPacksService`. */

import type { z } from "zod";

import type {
  v1RulesetPack,
  v1RulesetPackImport,
  v1RulesetPackPreview,
  v1RulesetPackUpdate,
  v1RulesetPackUpdatePreview,
} from "@/server/routers/v1/schemas/rulesetPacks.ts";
import type { RulesetsService } from "@/server/services/rulesets/index.ts";
import type { RulesetPacksService } from "@/server/services/rulesets/packs/index.ts";

import type { Answer } from "./answers.ts";
import { toV1Ruleset } from "./rulesets.ts";

/** Translates an exported portable ruleset pack into v1's shape. */
export function toV1RulesetPack(pack: Answer<typeof RulesetPacksService.getPack>): z.infer<typeof v1RulesetPack> {
  return {
    baseRules: pack.baseRules,
    description: pack.description,
    entities: pack.entities,
    exportedAt: pack.exportedAt,
    ...(pack.extensions !== undefined && { extensions: pack.extensions }),
    kind: pack.kind,
    name: pack.name,
    ...(pack.packId !== undefined && { packId: pack.packId }),
    schemaVersion: pack.schemaVersion,
    ...(pack.settings !== undefined && { settings: pack.settings }),
    ...(pack.tombstones !== undefined && { tombstones: pack.tombstones }),
  };
}

/** Translates a completed pack import and its newly read ruleset into v1's shape. */
export function toV1RulesetPackImport(
  imported: Answer<typeof RulesetPacksService.importPack>,
  ruleset: Answer<typeof RulesetsService.getRuleset>,
): z.infer<typeof v1RulesetPackImport> {
  return {
    extensions: imported.extensions,
    ruleset: toV1Ruleset(ruleset),
    summary: imported.summary,
    warnings: imported.warnings,
  };
}

/** Translates a pack import preview into v1's shape. */
export function toV1RulesetPackPreview(
  preview: Answer<typeof RulesetPacksService.validatePack>,
): z.infer<typeof v1RulesetPackPreview> {
  return {
    baseRuleset: preview.baseRuleset,
    extensions: preview.extensions,
    matchingRulesets: preview.matchingRulesets.map((match) => ({
      id: match.id,
      name: match.name,
      status: match.status,
    })),
    summary: preview.summary,
    warnings: preview.warnings,
  };
}

/** Translates a completed in-place pack update and its refreshed ruleset into v1's shape. */
export function toV1RulesetPackUpdate(
  updated: Answer<typeof RulesetPacksService.updatePack>,
  ruleset: Answer<typeof RulesetsService.getRuleset>,
): z.infer<typeof v1RulesetPackUpdate> {
  return {
    extensions: updated.extensions,
    ruleset: toV1Ruleset(ruleset),
    summary: updated.summary,
    warnings: updated.warnings,
  };
}

/** Translates an in-place pack update preview into v1's shape. */
export function toV1RulesetPackUpdatePreview(
  preview: Answer<typeof RulesetPacksService.validatePackUpdate>,
): z.infer<typeof v1RulesetPackUpdatePreview> {
  return {
    extensions: preview.extensions,
    packIdMatches: preview.packIdMatches,
    ruleset: {
      id: preview.ruleset.id,
      name: preview.ruleset.name,
      status: preview.ruleset.status,
    },
    summary: preview.summary,
    warnings: preview.warnings,
  };
}
