import type { Db } from "@/drizzle/database.ts";
import { Engine, type FieldValue } from "@/engine/index.ts";
import { UnprocessableEntityError } from "@/server/errors/index.ts";
import { RulesetEntities, Rulesets } from "@/server/repositories/index.ts";
import type { BaseRules } from "@/shared/enums.ts";
import type {
  RulesetPack,
  RulesetPackEntity,
  RulesetPackExtensionsPreview,
  RulesetPackFieldValue,
  RulesetPackLink,
  RulesetPackModifier,
  RulesetPackOwnedEntity,
  RulesetPackRequirement,
  RulesetPackSummary,
} from "@/shared/rulesetPack.ts";

/** Full dry-run / import plan produced by `planPackImport`. */
export interface PackImportPlan {
  entities: PlannedEntity[];
  extensions: RulesetPackExtensionsPreview;
  settings?: PlannedSettings;
  summary: RulesetPackSummary;
  tombstoneSourceIds: string[];
  warnings: string[];
}

/** A standalone entity prepared for insertion, with pre-assigned id and resolved base source id (for overrides). */
export interface PlannedEntity {
  action: "create" | "override";
  description: string | null;
  entityType: string;
  fields: Record<string, FieldValue | readonly FieldValue[]>;
  id: string;
  links: PlannedLink[];
  modifiers: RulesetPackModifier[];
  name: string;
  owned: PlannedOwnedEntity[];
  packKey: string | null;
  partition: string | undefined;
  requirements: RulesetPackRequirement[];
  sourceEntityId?: string;
}

/** A resolved link ready for `EntityLinks.createMany`. */
export interface PlannedLink {
  amount?: number | null;
  free?: boolean;
  role: string;
  tier?: number | null;
  toId: string;
  toType: string;
  viaId?: string | null;
}

/** A prepared owned entity ready for insertion under its parent. */
export interface PlannedOwnedEntity {
  description: string | null;
  entityType: string;
  fields: Record<string, FieldValue | readonly FieldValue[]>;
  id: string;
  links: PlannedLink[];
  modifiers: RulesetPackModifier[];
  name: string | null;
  ownerId: string;
  position: number | null;
  requirements: RulesetPackRequirement[];
}

/** Prepared ruleset-level settings ready for `RulesetSettings.update`. */
export interface PlannedSettings {
  fields: Record<string, readonly FieldValue[]>;
  links: Record<string, string | null>;
}

/** Validates and resolves all owned entities belonging to a single standalone entity. */
function planOwnedEntities(
  baseRules: BaseRules,
  parent: RulesetPackEntity,
  ownerId: string,
  idByKey: ReadonlyMap<string, string>,
  warnings: string[],
): PlannedOwnedEntity[] {
  const storage = Engine.forRules(baseRules).storage();
  const out: PlannedOwnedEntity[] = [];
  for (const owned of parent.owned as readonly RulesetPackOwnedEntity[]) {
    if (storage.ownerOf(owned.entityType) !== parent.entityType) {
      throw new UnprocessableEntityError(
        `Owned entity type "${owned.entityType}" does not belong to "${parent.entityType}" in ${baseRules}`,
      );
    }
    const label = `${owned.entityType} #${owned.position ?? "?"} of ${parent.entityType} "${parent.name}"`;
    const fields = planFields(baseRules, owned.entityType, label, owned.fields, warnings);
    const links = planLinks(baseRules, owned.entityType, label, owned.links, idByKey, warnings);
    out.push({
      description: owned.description ?? null,
      entityType: owned.entityType,
      fields,
      id: crypto.randomUUID(),
      links,
      modifiers: owned.modifiers,
      name: owned.name ?? null,
      ownerId,
      position: owned.position,
      requirements: owned.requirements,
    });
  }
  return out;
}

/** Plans one standalone entity, resolving override/create action, fields, links, and owned entities. */
function planStandaloneEntity(
  baseRules: BaseRules,
  entity: RulesetPackEntity,
  id: string,
  baseIdByKey: ReadonlyMap<string, string>,
  idByKey: ReadonlyMap<string, string>,
  warnings: string[],
): PlannedEntity {
  const storage = Engine.forRules(baseRules).storage();
  const partition = entity.partition ?? storage.partitionOf(entity.entityType);
  let action: "create" | "override" = entity.action;
  let sourceEntityId: string | undefined;
  if (entity.action === "override") {
    const targetName = entity.replaces ?? entity.name;
    sourceEntityId =
      baseIdByKey.get(toPartitionedKey(entity.entityType, partition, targetName)) ??
      baseIdByKey.get(toEntityKey(entity.entityType, targetName));
    if (!sourceEntityId) {
      action = "create";
      warnings.push(
        `Override target ${entity.entityType} "${targetName}" was not found in base ruleset; will create as new`,
      );
    }
  } else {
    const existingBaseId = baseIdByKey.get(toPartitionedKey(entity.entityType, partition, entity.name));
    if (existingBaseId) {
      sourceEntityId = existingBaseId;
      action = "override";
      warnings.push(`${entity.entityType} "${entity.name}" already exists in base ruleset; will import as an override`);
    }
  }

  const label = `${entity.entityType} "${entity.name}"`;
  const fields = planFields(baseRules, entity.entityType, label, entity.fields, warnings);
  const links = planLinks(baseRules, entity.entityType, label, entity.links, idByKey, warnings);
  const owned = planOwnedEntities(baseRules, entity, id, idByKey, warnings);
  return {
    action,
    description: entity.description,
    entityType: entity.entityType,
    fields,
    id,
    links,
    modifiers: entity.modifiers,
    name: entity.name,
    owned,
    packKey: entity.key ?? null,
    partition: entity.partition ?? undefined,
    requirements: entity.requirements,
    sourceEntityId,
  };
}

/** Counts modifiers and requirements (including modifier-level requirements) across planned entities. */
export function countCustomizations(
  entities: readonly {
    modifiers: RulesetPackModifier[];
    owned: readonly { modifiers: RulesetPackModifier[]; requirements: RulesetPackRequirement[] }[];
    requirements: RulesetPackRequirement[];
  }[],
) {
  let modifiers = 0;
  let owned = 0;
  let requirements = 0;
  for (const entity of entities) {
    modifiers += entity.modifiers.length;
    requirements += entity.requirements.length;
    for (const mod of entity.modifiers) requirements += mod.requirements?.length ?? 0;
    owned += entity.owned.length;
    for (const child of entity.owned) {
      modifiers += child.modifiers.length;
      requirements += child.requirements.length;
      for (const mod of child.modifiers) requirements += mod.requirements?.length ?? 0;
    }
  }
  return { modifiers, owned, requirements };
}

/** Filters a field map down to fields declared on `ownerType`, warning on unknown fields rather than failing. */
export function planFields(
  baseRules: BaseRules,
  ownerType: string,
  ownerLabel: string,
  fields: Record<string, RulesetPackFieldValue>,
  warnings: string[],
): Record<string, FieldValue | readonly FieldValue[]> {
  const storage = Engine.forRules(baseRules).storage();
  const out: Record<string, FieldValue | readonly FieldValue[]> = {};
  for (const [field, value] of Object.entries(fields)) {
    const def = storage.field(ownerType, field);
    if (!def) {
      warnings.push(`Skipped unknown field "${field}" on ${ownerLabel}`);
      continue;
    }
    out[field] = value;
  }
  return out;
}

/** Resolves portable links (both single-valued and multi-valued) for deferred insertion via `EntityLinks.createMany`. */
export function planLinks(
  baseRules: BaseRules,
  fromType: string,
  ownerLabel: string,
  links: readonly RulesetPackLink[],
  idByKey: ReadonlyMap<string, string>,
  warnings: string[],
): PlannedLink[] {
  const roles = Engine.forRules(baseRules).storage().registries().linkRoles;
  const singleByRole = new Map<string, PlannedLink>();
  const multiLinks: PlannedLink[] = [];

  for (const link of links) {
    const def = roles.find(
      (role) => role.role === link.role && role.fromType === fromType && role.toType === link.toType,
    );
    if (!def) {
      warnings.push(`Skipped unknown link role "${link.role}" (${fromType} → ${link.toType}) on ${ownerLabel}`);
      continue;
    }
    const toId = idByKey.get(toEntityKey(link.toType, link.toName));
    if (!toId) {
      warnings.push(`Skipped unresolved link "${link.role}" → ${link.toType} "${link.toName}" on ${ownerLabel}`);
      continue;
    }
    if (def.single) {
      singleByRole.set(link.role, { role: link.role, toId, toType: link.toType });
      continue;
    }
    let viaId: string | null = null;
    if (link.viaName && link.viaType) {
      const resolvedVia = idByKey.get(toEntityKey(link.viaType, link.viaName));
      if (resolvedVia) viaId = resolvedVia;
      else warnings.push(`Cleared unresolved via reference ${link.viaType} "${link.viaName}" on ${ownerLabel}`);
    }
    multiLinks.push({
      amount: link.amount ?? null,
      free: link.free ?? false,
      role: link.role,
      tier: link.tier ?? null,
      toId,
      toType: link.toType,
      viaId,
    });
  }

  return [...singleByRole.values(), ...multiLinks];
}

/** Resolves ruleset-level settings fields and single links against the base ruleset and pack entities. */
export function planSettings(
  baseRules: BaseRules,
  pack: RulesetPack,
  idByKey: ReadonlyMap<string, string>,
  warnings: string[],
): PlannedSettings | undefined {
  if (!pack.settings) return undefined;
  const storage = Engine.forRules(baseRules).storage();
  const rawFields = planFields(
    baseRules,
    storage.settingsOwnerType,
    "ruleset settings",
    pack.settings.fields,
    warnings,
  );
  const fields: Record<string, readonly FieldValue[]> = {};
  for (const [key, value] of Object.entries(rawFields)) fields[key] = Array.isArray(value) ? value : [value];
  const rulesetRoles = storage.registries().rulesetRoles;
  const links: Record<string, string | null> = {};
  for (const link of pack.settings.links) {
    const def = rulesetRoles.find((role) => role.role === link.role && role.toType === link.toType);
    if (!def) {
      warnings.push(`Skipped unknown settings link role "${link.role}"`);
      continue;
    }
    const toId = idByKey.get(toEntityKey(link.toType, link.toName));
    if (!toId) {
      warnings.push(`Skipped unresolved settings link "${link.role}" → ${link.toType} "${link.toName}"`);
      continue;
    }
    links[link.role] = toId;
  }
  if (Object.keys(fields).length === 0 && Object.keys(links).length === 0) return undefined;
  return { fields, links };
}

/** Composite lookup key `(entityType, name)` for resolving portable links to UUIDs. */
export function toEntityKey(entityType: string, name: string): string {
  return `${entityType}\0${name}`;
}

/** Composite lookup key `(entityType, partition, name)` matching `entities_name_unique_idx`. */
export function toPartitionedKey(entityType: string, partition: string, name: string): string {
  return `${entityType}\0${partition}\0${name}`;
}

/** Loads inherited entity ids by both partitioned and unpartitioned keys across base + subscribed extensions. */
export async function loadInheritedNames(
  database: Db,
  baseRulesetId: string,
  extensionIds: readonly string[],
): Promise<Map<string, string>> {
  const byKey = new Map<string, string>();
  for (const rulesetId of [baseRulesetId, ...extensionIds]) {
    const rows = await RulesetEntities.findNames(database, { rulesetId });
    for (const row of rows) {
      byKey.set(toPartitionedKey(row.entityType, row.partition, row.name), row.id);
      byKey.set(toEntityKey(row.entityType, row.name), row.id);
    }
  }
  return byKey;
}

/** Validates a `RulesetPack` against `baseRuleset` and builds an id-resolved import plan + summary + warnings. */
export async function planPackImport(
  database: Db,
  baseRuleset: { baseRules: BaseRules; id: string },
  pack: RulesetPack,
): Promise<PackImportPlan> {
  if (pack.baseRules !== baseRuleset.baseRules) {
    throw new UnprocessableEntityError(
      `Pack targets "${pack.baseRules}", which does not match base ruleset "${baseRuleset.baseRules}"`,
    );
  }

  const warnings: string[] = [];
  const extensions = await resolvePackExtensions(database, baseRuleset, pack, warnings);
  const storage = Engine.forRules(baseRuleset.baseRules).storage();
  const validKinds = new Set<string>(storage.standaloneKinds());
  const baseIdByKey = await loadInheritedNames(
    database,
    baseRuleset.id,
    extensions.matched.map((ext) => ext.id),
  );

  // Pre-assign fresh IDs for every entity in the pack so forward/mutual links inside the pack resolve cleanly
  const idByKey = new Map<string, string>(baseIdByKey);
  const seenInPack = new Set<string>();
  const seenPackKeys = new Set<string>();
  const assignedIds: string[] = [];
  for (const entity of pack.entities) {
    if (!validKinds.has(entity.entityType)) {
      throw new UnprocessableEntityError(
        `Entity type "${entity.entityType}" is not supported by ${baseRuleset.baseRules}`,
      );
    }
    const partition = entity.partition ?? storage.partitionOf(entity.entityType);
    const partKey = toPartitionedKey(entity.entityType, partition, entity.name);
    if (seenInPack.has(partKey))
      throw new UnprocessableEntityError(`Pack contains duplicate ${entity.entityType} named "${entity.name}"`);
    if (entity.key) {
      const pKey = toEntityKey(entity.entityType, entity.key);
      if (seenPackKeys.has(pKey))
        throw new UnprocessableEntityError(`Pack contains duplicate key "${entity.key}" on ${entity.entityType}`);
      seenPackKeys.add(pKey);
    }

    seenInPack.add(partKey);
    const id = crypto.randomUUID();
    assignedIds.push(id);
    idByKey.set(partKey, id);
    idByKey.set(toEntityKey(entity.entityType, entity.name), id);
  }

  const plannedEntities = pack.entities.map((entity, index) =>
    planStandaloneEntity(baseRuleset.baseRules, entity, assignedIds[index], baseIdByKey, idByKey, warnings),
  );
  const added = plannedEntities.filter((entity) => entity.action === "create").length;
  const modified = plannedEntities.length - added;

  const tombstoneSourceIds: string[] = [];
  for (const tomb of pack.tombstones ?? []) {
    const sourceId = baseIdByKey.get(toEntityKey(tomb.entityType, tomb.name));
    if (!sourceId) {
      warnings.push(`Skipped tombstone for ${tomb.entityType} "${tomb.name}" (not found in base ruleset)`);
      continue;
    }
    tombstoneSourceIds.push(sourceId);
  }

  const settings = planSettings(baseRuleset.baseRules, pack, idByKey, warnings);
  const counts = countCustomizations(plannedEntities);
  return {
    entities: plannedEntities,
    extensions,
    settings,
    summary: {
      added,
      deleted: tombstoneSourceIds.length,
      hasSettings: Boolean(settings),
      modified,
      ...counts,
    },
    tombstoneSourceIds,
    warnings,
  };
}

/** Resolves a pack's named extensions to published, subscribable extensions on `baseRuleset`. */
export async function resolvePackExtensions(
  database: Db,
  baseRuleset: { baseRules: BaseRules; id: string },
  pack: Pick<RulesetPack, "extensions" | "kind">,
  warnings: string[],
): Promise<RulesetPackExtensionsPreview> {
  const names = [...new Set(pack.extensions ?? [])];
  if (names.length === 0) return { matched: [], missing: [] };
  if (pack.kind === "extension") {
    warnings.push("Extension packs cannot subscribe to other extensions; skipped listed extensions");
    return { matched: [], missing: names };
  }
  const candidates = await Rulesets.findMany(database, {
    baseRules: baseRuleset.baseRules,
    kind: "extension",
    names,
  });
  const byName = new Map<string, { id: string; name: string }>();
  for (const candidate of candidates) {
    if (candidate.status !== "Published" || candidate.rulesetId !== baseRuleset.id) continue;
    if (!candidate.system && candidate.private) continue;
    byName.set(candidate.name, { id: candidate.id, name: candidate.name });
  }
  const matched: { id: string; name: string }[] = [];
  const missing: string[] = [];
  for (const name of names) {
    const found = byName.get(name);
    if (found) {
      matched.push(found);
    } else {
      missing.push(name);
      warnings.push(`Extension "${name}" is not installed on this instance; links to its content may be skipped`);
    }
  }
  return { matched, missing };
}
