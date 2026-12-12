import type { Db } from "@/drizzle/database.ts";
import { Engine, type FieldValue } from "@/engine/index.ts";
import { UnprocessableEntityError } from "@/server/errors/index.ts";
import { RulesetEntities } from "@/server/repositories/index.ts";
import type { BaseRules } from "@/shared/enums.ts";
import type {
  RulesetPack,
  RulesetPackEntity,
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
  modifiers: RulesetPackModifier[];
  multiLinks: PlannedLink[];
  name: string;
  owned: PlannedOwnedEntity[];
  partition: string | undefined;
  requirements: RulesetPackRequirement[];
  singleLinks: Record<string, string | null>;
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
  modifiers: RulesetPackModifier[];
  multiLinks: PlannedLink[];
  name: string | null;
  ownerId: string;
  position: number | null;
  requirements: RulesetPackRequirement[];
  singleLinks: Record<string, string | null>;
}

/** Prepared ruleset-level settings ready for `RulesetSettings.update`. */
export interface PlannedSettings {
  fields: Record<string, readonly FieldValue[]>;
  links: Record<string, string | null>;
}

/** Counts modifiers and requirements (including modifier-level requirements) across planned entities. */
function countCustomizations(entities: readonly PlannedEntity[]) {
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

/** Composite lookup key `(entityType, name)` for resolving portable names to UUIDs. */
function entityKey(entityType: string, name: string): string {
  return `${entityType}\0${name}`;
}

/** Filters a field map down to fields declared on `ownerType`, warning on unknown fields rather than failing. */
function planFields(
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

/** Splits and resolves portable links into single links (stored on entity write) and multi-links (`EntityLinks`). */
function planLinks(
  baseRules: BaseRules,
  fromType: string,
  ownerLabel: string,
  links: readonly RulesetPackLink[],
  idByKey: ReadonlyMap<string, string>,
  warnings: string[],
): { multiLinks: PlannedLink[]; singleLinks: Record<string, string | null> } {
  const roles = Engine.forRules(baseRules).storage().registries().linkRoles;
  const singleLinks: Record<string, string | null> = {};
  const multiLinks: PlannedLink[] = [];

  for (const link of links) {
    const def = roles.find(
      (role) => role.role === link.role && role.fromType === fromType && role.toType === link.toType,
    );
    if (!def) {
      warnings.push(`Skipped unknown link role "${link.role}" (${fromType} → ${link.toType}) on ${ownerLabel}`);
      continue;
    }
    const toId = idByKey.get(entityKey(link.toType, link.toName));
    if (!toId) {
      warnings.push(`Skipped unresolved link "${link.role}" → ${link.toType} "${link.toName}" on ${ownerLabel}`);
      continue;
    }
    if (def.single) {
      singleLinks[link.role] = toId;
      continue;
    }
    let viaId: string | null = null;
    if (link.viaName && link.viaType) {
      const resolvedVia = idByKey.get(entityKey(link.viaType, link.viaName));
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

  return { multiLinks, singleLinks };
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
    const { multiLinks, singleLinks } = planLinks(baseRules, owned.entityType, label, owned.links, idByKey, warnings);
    out.push({
      description: owned.description ?? null,
      entityType: owned.entityType,
      fields,
      id: crypto.randomUUID(),
      modifiers: owned.modifiers,
      multiLinks,
      name: owned.name ?? null,
      ownerId,
      position: owned.position,
      requirements: owned.requirements,
      singleLinks,
    });
  }
  return out;
}

/** Resolves ruleset-level settings fields and single links against the base ruleset and pack entities. */
function planSettings(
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
    const toId = idByKey.get(entityKey(link.toType, link.toName));
    if (!toId) {
      warnings.push(`Skipped unresolved settings link "${link.role}" → ${link.toType} "${link.toName}"`);
      continue;
    }
    links[link.role] = toId;
  }
  if (Object.keys(fields).length === 0 && Object.keys(links).length === 0) return undefined;
  return { fields, links };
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
  let action: "create" | "override" = entity.action;
  let sourceEntityId: string | undefined;
  if (entity.action === "override") {
    const targetName = entity.replaces ?? entity.name;
    sourceEntityId = baseIdByKey.get(entityKey(entity.entityType, targetName));
    if (!sourceEntityId) {
      action = "create";
      warnings.push(
        `Override target ${entity.entityType} "${targetName}" was not found in base ruleset; will create as new`,
      );
    }
  } else if (baseIdByKey.has(entityKey(entity.entityType, entity.name))) {
    sourceEntityId = baseIdByKey.get(entityKey(entity.entityType, entity.name));
    action = "override";
    warnings.push(`${entity.entityType} "${entity.name}" already exists in base ruleset; will import as an override`);
  }

  const label = `${entity.entityType} "${entity.name}"`;
  const fields = planFields(baseRules, entity.entityType, label, entity.fields, warnings);
  const { multiLinks, singleLinks } = planLinks(baseRules, entity.entityType, label, entity.links, idByKey, warnings);
  const owned = planOwnedEntities(baseRules, entity, id, idByKey, warnings);
  return {
    action,
    description: entity.description,
    entityType: entity.entityType,
    fields,
    id,
    modifiers: entity.modifiers,
    multiLinks,
    name: entity.name,
    owned,
    partition: entity.partition ?? undefined,
    requirements: entity.requirements,
    singleLinks,
    sourceEntityId,
  };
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

  const storage = Engine.forRules(baseRuleset.baseRules).storage();
  const validKinds = new Set<string>(storage.standaloneKinds());
  const baseRows = await RulesetEntities.findNames(database, { rulesetId: baseRuleset.id });
  const baseIdByKey = new Map<string, string>();
  for (const row of baseRows) baseIdByKey.set(entityKey(row.entityType, row.name), row.id);

  // Pre-assign fresh IDs for every entity in the pack so forward/mutual links inside the pack resolve cleanly
  const idByKey = new Map<string, string>(baseIdByKey);
  const seenInPack = new Set<string>();
  const assignedIds: string[] = [];
  for (const entity of pack.entities) {
    if (!validKinds.has(entity.entityType)) {
      throw new UnprocessableEntityError(
        `Entity type "${entity.entityType}" is not supported by ${baseRuleset.baseRules}`,
      );
    }
    const key = entityKey(entity.entityType, entity.name);
    if (seenInPack.has(key))
      throw new UnprocessableEntityError(`Pack contains duplicate ${entity.entityType} named "${entity.name}"`);

    seenInPack.add(key);
    const id = crypto.randomUUID();
    assignedIds.push(id);
    idByKey.set(key, id);
  }

  const warnings: string[] = [];
  const plannedEntities = pack.entities.map((entity, index) =>
    planStandaloneEntity(baseRuleset.baseRules, entity, assignedIds[index], baseIdByKey, idByKey, warnings),
  );
  const added = plannedEntities.filter((entity) => entity.action === "create").length;
  const modified = plannedEntities.length - added;

  const tombstoneSourceIds: string[] = [];
  for (const tomb of pack.tombstones ?? []) {
    const sourceId = baseIdByKey.get(entityKey(tomb.entityType, tomb.name));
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
