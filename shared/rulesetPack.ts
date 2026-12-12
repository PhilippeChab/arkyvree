/**
 * Portable, UUID-free JSON format (`schemaVersion: 1`) for exporting and importing a ruleset's own delta (added and
 * modified entities, owned entities, name-resolved links, modifiers, requirements, tombstones, and settings).
 */

import type { BaseRules, RulesetKind } from "./enums.ts";

/** A versioned, self-contained portable ruleset pack (`.arkyvree.json`). */
export interface RulesetPack {
  baseRules: BaseRules;
  description: string;
  entities: RulesetPackEntity[];
  exportedAt: string;
  kind: RulesetKind;
  name: string;
  schemaVersion: 1;
  settings?: RulesetPackSettings;
  tombstones?: RulesetPackTombstone[];
}

/** A portable standalone entity (added or overriding an inherited entity) in a ruleset pack. */
export interface RulesetPackEntity {
  action: RulesetPackEntityAction;
  description: string | null;
  entityType: string;
  fields: Record<string, RulesetPackFieldValue>;
  links: RulesetPackLink[];
  modifiers: RulesetPackModifier[];
  name: string;
  owned: RulesetPackOwnedEntity[];
  partition?: string | null;
  /** Original name of the inherited entity when `action === "override"` and the entity was renamed. */
  replaces?: string;
  requirements: RulesetPackRequirement[];
}

/** A portable link referencing its target (and optional `via` pool) by entity name and type. */
export interface RulesetPackLink {
  amount?: number | null;
  free?: boolean;
  role: string;
  tier?: number | null;
  toName: string;
  toType: string;
  viaName?: string | null;
  viaType?: string | null;
}

/** A portable modifier attached to an entity or owned entity, with any modifier-level requirements. */
export interface RulesetPackModifier {
  operator: string;
  requirements?: RulesetPackRequirement[];
  target: string;
  value: string;
  valueType: string;
}

/** A portable owned entity (e.g. a class level) belonging to a standalone entity. */
export interface RulesetPackOwnedEntity {
  description?: string | null;
  entityType: string;
  fields: Record<string, RulesetPackFieldValue>;
  links: RulesetPackLink[];
  modifiers: RulesetPackModifier[];
  name?: string | null;
  position: number | null;
  requirements: RulesetPackRequirement[];
}

/** A portable requirement condition or group node. */
export interface RulesetPackRequirement {
  chainingOperator: string | null;
  level: string;
  operator: string | null;
  target: string | null;
  value: string | null;
  valueType: string | null;
}

/** Portable ruleset-level settings (fields and single links resolved by target name). */
export interface RulesetPackSettings {
  fields: Record<string, RulesetPackFieldValue>;
  links: { role: string; toName: string; toType: string }[];
}

/** Counts summarizing what importing a `RulesetPack` will write. */
export interface RulesetPackSummary {
  added: number;
  deleted: number;
  hasSettings: boolean;
  modified: number;
  modifiers: number;
  owned: number;
  requirements: number;
}

/** An inherited entity deleted (tombstoned) by the exported ruleset. */
export interface RulesetPackTombstone {
  entityType: string;
  name: string;
}

/** Whether a pack entity creates a new entity or overrides an inherited one from the base ruleset. */
export type RulesetPackEntityAction = "create" | "override";

/** A primitive field value stored on an entity or ruleset setting. */
export type RulesetPackFieldPrimitive = boolean | number | string;

/** A single or multi-valued field stored in a portable ruleset pack. */
export type RulesetPackFieldValue = RulesetPackFieldPrimitive | RulesetPackFieldPrimitive[];

/** File extension used for exported portable ruleset packs. */
export const RULESET_PACK_EXTENSION = ".arkyvree.json";

/** Bounds protecting import endpoints from oversized packs. */
export const RULESET_PACK_LIMITS = {
  maxEntities: 500,
  maxLinksPerEntity: 200,
  maxModifiersPerEntity: 200,
  maxOwnedPerEntity: 100,
  maxRequirementsPerEntity: 200,
  maxTombstones: 500,
} as const;

/** Current supported `RulesetPack.schemaVersion`. */
export const RULESET_PACK_VERSION = 1 as const;

/** Builds a safe download filename for a ruleset pack (`<slug>.arkyvree.json`). */
export function formatPackFilename(name: string): string {
  const slug = name
    .normalize("NFKD")
    .replaceAll(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, "-")
    .replaceAll(/^-+|-+$/g, "");
  return `${slug || "ruleset"}${RULESET_PACK_EXTENSION}`;
}
