import type { Db } from "@/drizzle/database.ts";
import { Engine, type StoredEntity, type StoredLink, type StoredRuleset } from "@/engine/index.ts";
import {
  Entities,
  EntitySnapshots,
  Modifiers,
  Requirements,
  RulesetEntities,
  RulesetExtensions,
  RulesetSettings,
} from "@/server/repositories/index.ts";
import { CUSTOMIZATION_TYPES } from "@/shared/customization/customizationTypes.ts";
import type { BaseRules } from "@/shared/enums.ts";
import type { Modifier, Requirement, Ruleset } from "@/shared/relations.ts";
import {
  RULESET_PACK_VERSION,
  type RulesetPack,
  type RulesetPackEntity,
  type RulesetPackFieldValue,
  type RulesetPackLink,
  type RulesetPackModifier,
  type RulesetPackOwnedEntity,
  type RulesetPackRequirement,
  type RulesetPackSettings,
  type RulesetPackTombstone,
} from "@/shared/rulesetPack.ts";

/** Customizations indexed by owner id for attaching to exported standalone and owned entities. */
interface ExportedCustomizations {
  modifiersBySource: Map<string, Modifier[]>;
  requirementsByEntity: Map<string, Requirement[]>;
}

/** Resolved entity identity for turning internal UUIDs into portable `(entityType, name)` pairs. */
interface NamedRef {
  entityType: string;
  name: string;
}

/** Collects every external entity id referenced by snapshots, entity links, and ruleset settings. */
function collectReferencedIds(
  entities: readonly StoredEntity[],
  snapshots: readonly { sourceEntityId: string }[],
  settings: StoredRuleset | undefined,
): string[] {
  const ids = new Set<string>();
  for (const snap of snapshots) ids.add(snap.sourceEntityId);
  for (const entity of entities) {
    for (const link of entity.links) {
      ids.add(link.toId);
      if (link.viaId) ids.add(link.viaId);
    }
  }
  for (const link of settings?.links ?? []) ids.add(link.toId);
  return [...ids];
}

/** Compares two strings deterministically by code unit so exported packs diff cleanly in Git. */
function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Indexes modifiers and requirements by their owner id for fast lookup during export. */
function indexCustomizations(
  modifiers: readonly Modifier[],
  requirements: readonly Requirement[],
): ExportedCustomizations {
  const modifiersBySource = new Map<string, Modifier[]>();
  for (const mod of modifiers) {
    const list = modifiersBySource.get(mod.sourceId) ?? [];
    list.push(mod);
    modifiersBySource.set(mod.sourceId, list);
  }
  const requirementsByEntity = new Map<string, Requirement[]>();
  for (const req of requirements) {
    const list = requirementsByEntity.get(req.entityId) ?? [];
    list.push(req);
    requirementsByEntity.set(req.entityId, list);
  }
  return { modifiersBySource, requirementsByEntity };
}

/** Converts stored field rows into a sorted, portable `{ [field]: value }` map via the base rules' storage declarations. */
function serializeFields(
  baseRules: BaseRules,
  ownerType: string,
  rows: StoredEntity["fields"],
): Record<string, RulesetPackFieldValue> {
  if (rows.length === 0) return {};
  const storage = Engine.forRules(baseRules).storage();
  const raw = storage.fieldsOf(
    ownerType,
    rows.map(({ field, value }) => [field, value]),
  );
  const result: Record<string, RulesetPackFieldValue> = {};
  for (const key of Object.keys(raw).toSorted(compareStrings)) {
    const value = raw[key];
    if (value !== undefined) result[key] = typeof value === "object" ? [...value] : value;
  }
  return result;
}

/** Converts stored links into sorted, name-resolved portable links, omitting any dangling references. */
function serializeLinks(links: readonly StoredLink[], refs: ReadonlyMap<string, NamedRef>): RulesetPackLink[] {
  const out: RulesetPackLink[] = [];
  for (const link of links) {
    const target = refs.get(link.toId);
    if (!target) continue;
    const via = link.viaId ? refs.get(link.viaId) : undefined;
    out.push({
      role: link.role,
      toName: target.name,
      toType: link.toType,
      ...(link.viaId && via && { viaName: via.name, viaType: via.entityType }),
      ...(link.tier !== null && { tier: link.tier }),
      ...(link.amount !== null && { amount: link.amount }),
      ...(link.free && { free: true }),
    });
  }
  return out.toSorted(
    (a, b) =>
      compareStrings(a.role, b.role) ||
      compareStrings(a.toType, b.toType) ||
      compareStrings(a.toName, b.toName) ||
      (a.tier ?? -1) - (b.tier ?? -1),
  );
}

/** Converts stored modifiers (and any modifier-level requirements) into portable form. */
function serializeModifiers(entityId: string, cust: ExportedCustomizations): RulesetPackModifier[] {
  const mods = cust.modifiersBySource.get(entityId) ?? [];
  return mods
    .map((mod): RulesetPackModifier => {
      const reqs = serializeRequirements(mod.id, cust, CUSTOMIZATION_TYPES.modifier);
      return {
        operator: mod.operator as RulesetPackModifier["operator"],
        ...(reqs.length > 0 && { requirements: reqs }),
        target: mod.target,
        value: mod.value,
        valueType: mod.valueType as RulesetPackModifier["valueType"],
      };
    })
    .toSorted(
      (a, b) =>
        compareStrings(a.target, b.target) ||
        compareStrings(a.operator, b.operator) ||
        compareStrings(a.value, b.value),
    );
}

/** Converts stored owned entities (e.g. class levels) into portable form sorted by position. */
function serializeOwned(
  baseRules: BaseRules,
  ownedList: readonly StoredEntity[],
  refs: ReadonlyMap<string, NamedRef>,
  cust: ExportedCustomizations,
): RulesetPackOwnedEntity[] {
  return ownedList
    .map((owned): RulesetPackOwnedEntity => ({
      ...(owned.description !== null && { description: owned.description }),
      entityType: owned.type,
      fields: serializeFields(baseRules, owned.type, owned.fields),
      links: serializeLinks(owned.links, refs),
      modifiers: serializeModifiers(owned.id, cust),
      ...(owned.name !== null && { name: owned.name }),
      position: owned.position,
      requirements: serializeRequirements(owned.id, cust),
    }))
    .toSorted(
      (a, b) =>
        compareStrings(a.entityType, b.entityType) ||
        (a.position ?? 0) - (b.position ?? 0) ||
        compareStrings(a.name ?? "", b.name ?? ""),
    );
}

/** Converts stored requirements for an entity or modifier into portable form sorted by hierarchy level. */
function serializeRequirements(
  ownerId: string,
  cust: ExportedCustomizations,
  onlyType?: string,
): RulesetPackRequirement[] {
  const reqs = (cust.requirementsByEntity.get(ownerId) ?? []).filter((req) => !onlyType || req.entityType === onlyType);
  return reqs
    .map((req): RulesetPackRequirement => ({
      chainingOperator: req.chainingOperator as RulesetPackRequirement["chainingOperator"],
      level: req.level,
      operator: req.operator as RulesetPackRequirement["operator"],
      target: req.target,
      value: req.value,
      valueType: req.valueType as RulesetPackRequirement["valueType"],
    }))
    .toSorted((a, b) => compareStrings(a.level, b.level));
}

/** Converts stored ruleset-level settings into portable form, or `undefined` when the ruleset overrides none. */
function serializeSettings(
  baseRules: BaseRules,
  settings: StoredRuleset | undefined,
  refs: ReadonlyMap<string, NamedRef>,
): RulesetPackSettings | undefined {
  if (!settings) return undefined;
  const storage = Engine.forRules(baseRules).storage();
  const fields = serializeFields(baseRules, storage.settingsOwnerType, settings.fields);
  const links: RulesetPackSettings["links"] = [];
  for (const link of settings.links) {
    const target = refs.get(link.toId);
    if (!target) continue;
    links.push({ role: link.role, toName: target.name, toType: target.entityType });
  }
  links.sort((a, b) => compareStrings(a.role, b.role) || compareStrings(a.toName, b.toName));
  if (Object.keys(fields).length === 0 && links.length === 0) return undefined;
  return { fields, links };
}

/** Exports a ruleset's own delta (entities, owned entities, links, customizations, tombstones, settings) as a portable pack. */
export async function buildRulesetPack(database: Db, ruleset: Ruleset): Promise<RulesetPack> {
  const entities = await Entities.findStored(database, { rulesetId: ruleset.id });
  const snapshots = await EntitySnapshots.findMany(database, { rulesetId: ruleset.id });
  const subscribed = await RulesetExtensions.findMany(database, { rulesetId: ruleset.id });
  const [settingsRow] = await RulesetSettings.findMany(database, { ids: [ruleset.id] });
  const entityIds = entities.map((entity) => entity.id);
  const modifiers = await Modifiers.findMany(database, { sourceIds: entityIds });
  const requirements = await Requirements.findMany(database, {
    entityIds: [...entityIds, ...modifiers.map((modifier) => modifier.id)],
  });

  const refRows = await RulesetEntities.findNames(database, {
    ids: collectReferencedIds(entities, snapshots, settingsRow),
  });
  const refs = new Map<string, NamedRef>(
    refRows.map((row) => [row.id, { entityType: row.entityType, name: row.name }]),
  );
  for (const entity of entities)
    if (!entity.ownerId && entity.name !== null) refs.set(entity.id, { entityType: entity.type, name: entity.name });

  const ownedByOwner = new Map<string, StoredEntity[]>();
  const standalone: StoredEntity[] = [];
  for (const entity of entities) {
    if (entity.ownerId) {
      const list = ownedByOwner.get(entity.ownerId) ?? [];
      list.push(entity);
      ownedByOwner.set(entity.ownerId, list);
    } else {
      standalone.push(entity);
    }
  }

  const standaloneIds = new Set(standalone.map((entity) => entity.id));
  const sourceByCopy = new Map<string, NamedRef>();
  const tombstones: RulesetPackTombstone[] = [];
  for (const snap of snapshots) {
    const source = refs.get(snap.sourceEntityId);
    if (!source) continue;
    if (standaloneIds.has(snap.forkedEntityId)) sourceByCopy.set(snap.forkedEntityId, source);
    else tombstones.push({ entityType: source.entityType, name: source.name });
  }
  tombstones.sort((a, b) => compareStrings(a.entityType, b.entityType) || compareStrings(a.name, b.name));

  const cust = indexCustomizations(modifiers, requirements);
  const packEntities = standalone
    .filter((entity) => entity.name !== null)
    .map((entity): RulesetPackEntity => {
      const source = sourceByCopy.get(entity.id);
      const name = entity.name!;
      return {
        action: source ? "override" : "create",
        description: entity.description,
        entityType: entity.type,
        fields: serializeFields(ruleset.baseRules, entity.type, entity.fields),
        key: entity.packKey ?? entity.id,
        links: serializeLinks(entity.links, refs),
        modifiers: serializeModifiers(entity.id, cust),
        name,
        owned: serializeOwned(ruleset.baseRules, ownedByOwner.get(entity.id) ?? [], refs, cust),
        ...(entity.partition && { partition: entity.partition }),
        ...(source && source.name !== name && { replaces: source.name }),
        requirements: serializeRequirements(entity.id, cust),
      };
    })
    .toSorted((a, b) => compareStrings(a.entityType, b.entityType) || compareStrings(a.name, b.name));

  const extensions = subscribed.map((ext) => ext.extensionName).toSorted(compareStrings);
  const settings = serializeSettings(ruleset.baseRules, settingsRow, refs);
  return {
    baseRules: ruleset.baseRules,
    description: ruleset.description,
    entities: packEntities,
    exportedAt: new Date().toISOString(),
    ...(extensions.length > 0 && { extensions }),
    kind: ruleset.kind,
    name: ruleset.name,
    packId: ruleset.packId ?? ruleset.id,
    schemaVersion: RULESET_PACK_VERSION,
    ...(settings && { settings }),
    ...(tombstones.length > 0 && { tombstones }),
  };
}
