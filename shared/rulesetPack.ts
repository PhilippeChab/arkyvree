/**
 * Portable, UUID-free JSON format (`schemaVersion: 1`) for exporting and importing a ruleset's own delta (added and
 * modified entities, owned entities, name-resolved links, modifiers, requirements, tombstones, and settings).
 */

import type { CHAINING_OPERATORS, MODIFIER_OPERATORS, REQUIREMENT_OPERATORS } from "./customization/operators.ts";
import type { BaseRules, RulesetKind, RulesetStatus } from "./enums.ts";

/** A versioned, self-contained portable ruleset pack (`.arkyvree.json`). */
export interface RulesetPack {
  baseRules: BaseRules;
  description: string;
  entities: RulesetPackEntity[];
  exportedAt: string;
  /** Names of published extensions subscribed by the exported ruleset (sorted A–Z). */
  extensions?: string[];
  kind: RulesetKind;
  name: string;
  /** Stable portable pack identifier shared across exports and updates of the same pack. */
  packId?: string;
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
  /** Stable per-pack entity key for rename-safe matching across pack updates. */
  key?: string;
  links: RulesetPackLink[];
  modifiers: RulesetPackModifier[];
  name: string;
  owned: RulesetPackOwnedEntity[];
  partition?: string | null;
  /** Original name of the inherited entity when `action === "override"` and the entity was renamed. */
  replaces?: string;
  requirements: RulesetPackRequirement[];
}

/** Extension subscriptions resolved from a pack's `extensions` list against this instance. */
export interface RulesetPackExtensionsPreview {
  matched: { id: string; name: string }[];
  missing: string[];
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

/** An existing editable ruleset matching an uploaded pack's `packId`. */
export interface RulesetPackMatch {
  id: string;
  name: string;
  status: RulesetStatus;
}

/** A portable modifier attached to an entity or owned entity, with any modifier-level requirements. */
export interface RulesetPackModifier {
  operator: RulesetPackModifierOperator;
  requirements?: RulesetPackRequirement[];
  target: string;
  value: string;
  valueType: RulesetPackValueType;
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
  chainingOperator: RulesetPackChainingOperator | null;
  level: string;
  operator: RulesetPackRequirementOperator | null;
  target: string | null;
  value: string | null;
  valueType: RulesetPackValueType | null;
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

/** Counts summarizing what applying a `RulesetPack` update in place onto an existing ruleset will change. */
export interface RulesetPackUpdateSummary {
  added: number;
  blocked: number;
  deleted: number;
  hasSettings: boolean;
  modifiers: number;
  owned: number;
  removed: number;
  renamed: number;
  requirements: number;
  reverted: number;
  updated: number;
}

/** Allowed chaining operators for requirement groups in a portable ruleset pack. */
export type RulesetPackChainingOperator = (typeof CHAINING_OPERATORS)[number];

/** Whether a pack entity creates a new entity or overrides an inherited one from the base ruleset. */
export type RulesetPackEntityAction = "create" | "override";

/** A primitive field value stored on an entity or ruleset setting. */
export type RulesetPackFieldPrimitive = boolean | number | string;

/** A single or multi-valued field stored in a portable ruleset pack. */
export type RulesetPackFieldValue = RulesetPackFieldPrimitive | RulesetPackFieldPrimitive[];

/** Allowed modifier operators in a portable ruleset pack. */
export type RulesetPackModifierOperator = (typeof MODIFIER_OPERATORS)[number];

/** Allowed requirement operators in a portable ruleset pack. */
export type RulesetPackRequirementOperator = (typeof REQUIREMENT_OPERATORS)[number];

/** Allowed customization value types in a portable ruleset pack. */
export type RulesetPackValueType = "boolean" | "number" | "string";

/** File extension used for exported portable ruleset packs. */
export const RULESET_PACK_EXTENSION = ".arkyvree.json";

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
