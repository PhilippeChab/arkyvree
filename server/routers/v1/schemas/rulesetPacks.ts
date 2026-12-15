/** Portable ruleset pack responses as v1 answers them: exports, previews, imports, and in-place updates. */

import { z } from "zod";

import { CHAINING_OPERATORS, MODIFIER_OPERATORS, REQUIREMENT_OPERATORS } from "@/shared/customization/operators.ts";
import { BASE_RULES_OPTIONS } from "@/shared/enums.ts";
import { RULESET_PACK_VERSION } from "@/shared/rulesetPack.ts";

import { v1Id } from "./references.ts";
import { v1Ruleset, v1RulesetKind, v1RulesetStatus } from "./rulesets.ts";

const V1_PACK_VALUE_TYPES = ["boolean", "number", "string"] as const;

const v1PackFieldPrimitive = z.union([z.boolean(), z.number(), z.string()]);

const v1PackFieldValue = z.union([v1PackFieldPrimitive, z.array(v1PackFieldPrimitive)]);

const v1PackLink = z.strictObject({
  amount: z.number().nullable().optional(),
  free: z.boolean().optional(),
  role: z.string(),
  tier: z.number().int().nullable().optional(),
  toName: z.string(),
  toType: z.string(),
  viaName: z.string().nullable().optional(),
  viaType: z.string().nullable().optional(),
});

const v1PackRequirement = z.strictObject({
  chainingOperator: z.enum(CHAINING_OPERATORS).nullable(),
  level: z.string(),
  operator: z.enum(REQUIREMENT_OPERATORS).nullable(),
  target: z.string().nullable(),
  value: z.string().nullable(),
  valueType: z.enum(V1_PACK_VALUE_TYPES).nullable(),
});

const v1PackModifier = z.strictObject({
  operator: z.enum(MODIFIER_OPERATORS),
  requirements: z.array(v1PackRequirement).optional(),
  target: z.string(),
  value: z.string(),
  valueType: z.enum(V1_PACK_VALUE_TYPES),
});

const v1PackOwnedEntity = z.strictObject({
  description: z.string().nullable().optional(),
  entityType: z.string(),
  fields: z.record(z.string(), v1PackFieldValue),
  links: z.array(v1PackLink),
  modifiers: z.array(v1PackModifier),
  name: z.string().nullable().optional(),
  position: z.number().int().nullable(),
  requirements: z.array(v1PackRequirement),
});

const v1PackEntity = z.strictObject({
  action: z.enum(["create", "override"]),
  description: z.string().nullable(),
  entityType: z.string(),
  fields: z.record(z.string(), v1PackFieldValue),
  key: v1Id.optional(),
  links: z.array(v1PackLink),
  modifiers: z.array(v1PackModifier),
  name: z.string(),
  owned: z.array(v1PackOwnedEntity),
  partition: z.string().nullable().optional(),
  replaces: z.string().optional(),
  requirements: z.array(v1PackRequirement),
});

const v1PackExtensions = z.strictObject({
  matched: z.array(z.strictObject({ id: v1Id, name: z.string() })),
  missing: z.array(z.string()),
});

const v1PackMatch = z.strictObject({
  id: v1Id,
  name: z.string(),
  status: v1RulesetStatus,
});

const v1PackSettings = z.strictObject({
  fields: z.record(z.string(), v1PackFieldValue),
  links: z.array(
    z.strictObject({
      role: z.string(),
      toName: z.string(),
      toType: z.string(),
    }),
  ),
});

const v1PackSummary = z.strictObject({
  added: z.number().int(),
  deleted: z.number().int(),
  hasSettings: z.boolean(),
  modified: z.number().int(),
  modifiers: z.number().int(),
  owned: z.number().int(),
  requirements: z.number().int(),
});

const v1PackTombstone = z.strictObject({
  entityType: z.string(),
  name: z.string(),
});

const v1PackUpdateSummary = z.strictObject({
  added: z.number().int(),
  blocked: z.number().int(),
  deleted: z.number().int(),
  hasSettings: z.boolean(),
  modifiers: z.number().int(),
  owned: z.number().int(),
  removed: z.number().int(),
  renamed: z.number().int(),
  requirements: z.number().int(),
  reverted: z.number().int(),
  updated: z.number().int(),
});

/** A portable UUID-free ruleset pack exported from a user-created fork. */
export const v1RulesetPack = z
  .strictObject({
    baseRules: z.enum(BASE_RULES_OPTIONS),
    description: z.string(),
    entities: z.array(v1PackEntity),
    exportedAt: z.string(),
    extensions: z.array(z.string()).optional(),
    kind: v1RulesetKind,
    name: z.string(),
    packId: v1Id.optional(),
    schemaVersion: z.literal(RULESET_PACK_VERSION),
    settings: v1PackSettings.optional(),
    tombstones: z.array(v1PackTombstone).optional(),
  })
  .meta({ description: "Portable UUID-free ruleset pack", id: "RulesetPack" });

/** Imported draft ruleset with extension matches, summary counts, and any non-fatal warnings. */
export const v1RulesetPackImport = z
  .strictObject({
    extensions: v1PackExtensions,
    ruleset: v1Ruleset,
    summary: v1PackSummary,
    warnings: z.array(z.string()),
  })
  .meta({
    description: "Imported draft ruleset with extension matches, summary counts, and any non-fatal warnings",
    id: "RulesetPackImport",
  });

/** Dry-run preview of importing a portable ruleset pack. */
export const v1RulesetPackPreview = z
  .strictObject({
    baseRuleset: z.strictObject({
      baseRules: z.enum(BASE_RULES_OPTIONS),
      id: v1Id,
      name: z.string(),
    }),
    extensions: v1PackExtensions,
    matchingRulesets: z.array(v1PackMatch),
    summary: v1PackSummary,
    warnings: z.array(z.string()),
  })
  .meta({ description: "Dry-run preview of importing a portable ruleset pack", id: "RulesetPackPreview" });

/** Updated ruleset with diff summary counts and any non-fatal warnings. */
export const v1RulesetPackUpdate = z
  .strictObject({
    extensions: v1PackExtensions,
    ruleset: v1Ruleset,
    summary: v1PackUpdateSummary,
    warnings: z.array(z.string()),
  })
  .meta({
    description: "Updated ruleset with diff summary counts and any non-fatal warnings",
    id: "RulesetPackUpdate",
  });

/** Dry-run diff preview of applying a portable ruleset pack onto an existing ruleset. */
export const v1RulesetPackUpdatePreview = z
  .strictObject({
    extensions: v1PackExtensions,
    packIdMatches: z.boolean(),
    ruleset: v1PackMatch,
    summary: v1PackUpdateSummary,
    warnings: z.array(z.string()),
  })
  .meta({
    description: "Dry-run diff preview of applying a portable ruleset pack onto an existing ruleset",
    id: "RulesetPackUpdatePreview",
  });
