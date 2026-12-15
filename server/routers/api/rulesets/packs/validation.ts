import { z } from "zod";

import { rulesetKind } from "@/drizzle/schema.ts";
import { rulesetName } from "@/server/routers/api/validation.ts";
import { CHAINING_OPERATORS, MODIFIER_OPERATORS, REQUIREMENT_OPERATORS } from "@/shared/customization/operators.ts";
import { BASE_RULES_OPTIONS } from "@/shared/enums.ts";
import { RULESET_PACK_VERSION } from "@/shared/rulesetPack.ts";

const CUSTOMIZATION_VALUE_TYPES = ["number", "string", "boolean"] as const;

const packFieldPrimitive = z.union([z.boolean(), z.number(), z.string()]);

const packFieldValue = z.union([packFieldPrimitive, z.array(packFieldPrimitive)]);

const packLink = z.object({
  amount: z.number().nullable().optional(),
  free: z.boolean().optional(),
  role: z.string().min(1).max(100),
  tier: z.number().int().nullable().optional(),
  toName: z.string().min(1).max(255),
  toType: z.string().min(1).max(100),
  viaName: z.string().min(1).max(255).nullable().optional(),
  viaType: z.string().min(1).max(100).nullable().optional(),
});

const packRequirement = z
  .object({
    chainingOperator: z.enum(CHAINING_OPERATORS).nullable(),
    level: z.string().min(1).max(100),
    operator: z.enum(REQUIREMENT_OPERATORS).nullable(),
    target: z.string().min(1).max(255).nullable(),
    value: z.string().max(1000).nullable(),
    valueType: z.enum(CUSTOMIZATION_VALUE_TYPES).nullable(),
  })
  .refine(
    (req) =>
      req.chainingOperator === null
        ? req.operator !== null && req.target !== null && req.value !== null && req.valueType !== null
        : req.operator === null && req.target === null && req.value === null && req.valueType === null,
    { message: "Requirement must be either a condition or a chaining group" },
  );

const packRequirements = z
  .array(packRequirement)
  .refine((reqs) => new Set(reqs.map((req) => req.level)).size === reqs.length, {
    message: "Duplicate requirement level on the same entity",
  });

const packModifier = z.object({
  operator: z.enum(MODIFIER_OPERATORS),
  requirements: packRequirements.optional(),
  target: z.string().min(1).max(255),
  value: z.string().max(1000),
  valueType: z.enum(CUSTOMIZATION_VALUE_TYPES),
});

const packOwnedEntity = z.object({
  description: z.string().nullable().optional(),
  entityType: z.string().min(1).max(100),
  fields: z.record(z.string().min(1).max(100), packFieldValue),
  links: z.array(packLink),
  modifiers: z.array(packModifier),
  name: z.string().max(255).nullable().optional(),
  position: z.number().int().nullable(),
  requirements: packRequirements,
});

const packEntity = z.object({
  action: z.enum(["create", "override"]),
  description: z.string().nullable(),
  entityType: z.string().min(1).max(100),
  fields: z.record(z.string().min(1).max(100), packFieldValue),
  key: z.string().uuid().optional(),
  links: z.array(packLink),
  modifiers: z.array(packModifier),
  name: z.string().min(1).max(255),
  owned: z.array(packOwnedEntity),
  partition: z.string().max(100).nullable().optional(),
  replaces: z.string().min(1).max(255).optional(),
  requirements: packRequirements,
});

const packSettings = z.object({
  fields: z.record(z.string().min(1).max(100), packFieldValue),
  links: z.array(
    z.object({
      role: z.string().min(1).max(100),
      toName: z.string().min(1).max(255),
      toType: z.string().min(1).max(100),
    }),
  ),
});

const packTombstone = z.object({
  entityType: z.string().min(1).max(100),
  name: z.string().min(1).max(255),
});

/** Validated portable ruleset pack payload (`schemaVersion: 1`). */
export const packBody = z.object({
  baseRules: z.enum(BASE_RULES_OPTIONS),
  description: z.string().max(5000),
  entities: z.array(packEntity),
  exportedAt: z.string().min(1).max(100),
  extensions: z.array(z.string().min(1).max(255)).optional(),
  kind: z.enum(rulesetKind.enumValues),
  name: rulesetName,
  packId: z.string().uuid().optional(),
  schemaVersion: z.literal(RULESET_PACK_VERSION),
  settings: packSettings.optional(),
  tombstones: z.array(packTombstone).optional(),
});

/** Extension resolution summary returned by pack preview and import/update endpoints. */
export const packExtensionsPreview = z.object({
  matched: z.array(z.object({ id: z.string().uuid(), name: z.string() })),
  missing: z.array(z.string()),
});

/** Existing editable ruleset matching a pack's `packId`. */
export const packMatch = z.object({
  id: z.string().uuid(),
  name: z.string(),
  status: z.string(),
});

/** Summary counts returned by pack preview and pack import. */
export const packSummary = z.object({
  added: z.number().int(),
  deleted: z.number().int(),
  hasSettings: z.boolean(),
  modified: z.number().int(),
  modifiers: z.number().int(),
  owned: z.number().int(),
  requirements: z.number().int(),
});

/** Diff counts returned by in-place pack update preview and apply. */
export const packUpdateSummary = z.object({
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
