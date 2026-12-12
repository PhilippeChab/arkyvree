import { z } from "zod";

import { rulesetKind } from "@/drizzle/schema.ts";
import { rulesetName } from "@/server/routers/api/validation.ts";
import { BASE_RULES_OPTIONS } from "@/shared/enums.ts";
import { RULESET_PACK_LIMITS, RULESET_PACK_VERSION } from "@/shared/rulesetPack.ts";

const packFieldPrimitive = z.union([z.boolean(), z.number(), z.string()]);

const packFieldValue = z.union([packFieldPrimitive, z.array(packFieldPrimitive).max(200)]);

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

const packRequirement = z.object({
  chainingOperator: z.string().nullable(),
  level: z.string().min(1).max(100),
  operator: z.string().nullable(),
  target: z.string().nullable(),
  value: z.string().nullable(),
  valueType: z.string().nullable(),
});

const packModifier = z.object({
  operator: z.string().min(1).max(50),
  requirements: z.array(packRequirement).max(RULESET_PACK_LIMITS.maxRequirementsPerEntity).optional(),
  target: z.string().min(1).max(255),
  value: z.string().max(1000),
  valueType: z.string().min(1).max(50),
});

const packOwnedEntity = z.object({
  description: z.string().nullable().optional(),
  entityType: z.string().min(1).max(100),
  fields: z.record(z.string().min(1).max(100), packFieldValue),
  links: z.array(packLink).max(RULESET_PACK_LIMITS.maxLinksPerEntity),
  modifiers: z.array(packModifier).max(RULESET_PACK_LIMITS.maxModifiersPerEntity),
  name: z.string().max(255).nullable().optional(),
  position: z.number().int().nullable(),
  requirements: z.array(packRequirement).max(RULESET_PACK_LIMITS.maxRequirementsPerEntity),
});

const packEntity = z.object({
  action: z.enum(["create", "override"]),
  description: z.string().nullable(),
  entityType: z.string().min(1).max(100),
  fields: z.record(z.string().min(1).max(100), packFieldValue),
  links: z.array(packLink).max(RULESET_PACK_LIMITS.maxLinksPerEntity),
  modifiers: z.array(packModifier).max(RULESET_PACK_LIMITS.maxModifiersPerEntity),
  name: z.string().min(1).max(255),
  owned: z.array(packOwnedEntity).max(RULESET_PACK_LIMITS.maxOwnedPerEntity),
  partition: z.string().max(100).nullable().optional(),
  replaces: z.string().min(1).max(255).optional(),
  requirements: z.array(packRequirement).max(RULESET_PACK_LIMITS.maxRequirementsPerEntity),
});

const packSettings = z.object({
  fields: z.record(z.string().min(1).max(100), packFieldValue),
  links: z
    .array(
      z.object({
        role: z.string().min(1).max(100),
        toName: z.string().min(1).max(255),
        toType: z.string().min(1).max(100),
      }),
    )
    .max(50),
});

const packTombstone = z.object({
  entityType: z.string().min(1).max(100),
  name: z.string().min(1).max(255),
});

/** Validated portable ruleset pack payload (`schemaVersion: 1`). */
export const packBody = z.object({
  baseRules: z.enum(BASE_RULES_OPTIONS),
  description: z.string().max(5000),
  entities: z.array(packEntity).max(RULESET_PACK_LIMITS.maxEntities),
  exportedAt: z.string().min(1).max(100),
  kind: z.enum(rulesetKind.enumValues),
  name: rulesetName,
  schemaVersion: z.literal(RULESET_PACK_VERSION),
  settings: packSettings.optional(),
  tombstones: z.array(packTombstone).max(RULESET_PACK_LIMITS.maxTombstones).optional(),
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
