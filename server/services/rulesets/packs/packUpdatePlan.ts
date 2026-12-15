import type { Db } from "@/drizzle/database.ts";
import { Engine, type FieldValue, type OwnedKind, type StoredEntity } from "@/engine/index.ts";
import { EntityUses, findOwnedPairs, type RulesetScope } from "@/server/cow/index.ts";
import { ConflictError, UnprocessableEntityError } from "@/server/errors/index.ts";
import {
  Entities,
  EntityReferences,
  EntitySnapshots,
  type ReferencedType,
  type RulesetEntityType,
} from "@/server/repositories/index.ts";
import type { BaseRules } from "@/shared/enums.ts";
import type {
  RulesetPack,
  RulesetPackEntity,
  RulesetPackExtensionsPreview,
  RulesetPackModifier,
  RulesetPackRequirement,
  RulesetPackUpdateSummary,
} from "@/shared/rulesetPack.ts";

import {
  countCustomizations,
  loadInheritedNames,
  planFields,
  planLinks,
  type PlannedLink,
  type PlannedSettings,
  planSettings,
  resolvePackExtensions,
  toEntityKey,
  toPartitionedKey,
} from "./packPlan.ts";

/** Target ruleset's existing standalone/owned entities and snapshot indexes for matching incoming pack items. */
interface ExistingIndex {
  customByName: Map<string, StoredEntity>;
  customByPackKey: Map<string, StoredEntity>;
  ownedByOwnerId: Map<string, StoredEntity[]>;
  snapshotBySourceId: Map<string, { forkedEntityId: string; sourceEntityId: string }>;
  sourceByCopyId: Map<string, string>;
  standalone: StoredEntity[];
  standaloneById: Map<string, StoredEntity>;
}

/** One matched incoming entity before link/field planning. */
interface MatchedPackEntity {
  action: "create" | "override";
  createSnapshot: boolean;
  entity: RulesetPackEntity;
  existing?: StoredEntity;
  id: string;
  mode: "create" | "update";
  renamed: boolean;
  sourceEntityId?: string;
}

/** Full character-safe plan produced by `planPackUpdate`. */
export interface PackUpdatePlan {
  addedTombstones: PlannedAddedTombstone[];
  entities: PlannedUpdateEntity[];
  extensions: RulesetPackExtensionsPreview;
  newExtensionIds: string[];
  packIdMatches: boolean;
  removedEntities: { entityType: string; id: string }[];
  removedOwned: { entityType: string; id: string }[];
  removedTombstoneSourceIds: string[];
  revertedOverrides: { entityType: RulesetEntityType; sourceEntityId: string }[];
  settings?: PlannedSettings;
  summary: RulesetPackUpdateSummary;
  warnings: string[];
}

/** A tombstone to add during an in-place pack update (with any existing override copy to drop). */
export interface PlannedAddedTombstone {
  entityType: string;
  existingCopyId?: string;
  sourceEntityId: string;
}

/** A standalone entity planned for creation or in-place update (preserving its UUID). */
export interface PlannedUpdateEntity {
  action: "create" | "override";
  createSnapshot: boolean;
  description: string | null;
  entityType: string;
  fields: Record<string, FieldValue | readonly FieldValue[]>;
  id: string;
  links: PlannedLink[];
  mode: "create" | "update";
  modifiers: RulesetPackModifier[];
  name: string;
  owned: PlannedUpdateOwned[];
  packKey: string | null;
  partition: string | undefined;
  renamed: boolean;
  requirements: RulesetPackRequirement[];
  sourceEntityId?: string;
}

/** An owned entity planned for creation or in-place update (preserving its UUID). */
export interface PlannedUpdateOwned {
  description: string | null;
  entityType: string;
  fields: Record<string, FieldValue | readonly FieldValue[]>;
  id: string;
  links: PlannedLink[];
  mode: "create" | "update";
  modifiers: RulesetPackModifier[];
  name: string | null;
  ownerId: string;
  position: number | null;
  requirements: RulesetPackRequirement[];
}

/** Ensures no incoming entity collides on name with an in-use entity kept in the ruleset. */
function assertNoBlockedNameCollisions(
  baseRules: BaseRules,
  matched: readonly MatchedPackEntity[],
  keptBlockedKeys: ReadonlySet<string>,
): void {
  if (keptBlockedKeys.size === 0) return;
  const storage = Engine.forRules(baseRules).storage();
  for (const entry of matched) {
    const partition = entry.entity.partition ?? storage.partitionOf(entry.entity.entityType);
    if (keptBlockedKeys.has(toPartitionedKey(entry.entity.entityType, partition, entry.entity.name))) {
      throw new ConflictError(
        `Cannot name ${entry.entity.entityType} "${entry.entity.name}" because an in-use entity with that name must stay in this ruleset`,
      );
    }
  }
}

/** Validates that `target` is a user-owned fork whose base rules match `pack.baseRules`. */
function assertUpdatableTarget(target: RulesetScope["ruleset"], pack: RulesetPack): void {
  if (!target.rulesetId || target.system)
    throw new UnprocessableEntityError("Only user-created forked rulesets can be updated from a pack");
  if (pack.baseRules !== target.baseRules) {
    throw new UnprocessableEntityError(
      `Pack targets "${pack.baseRules}", which does not match this ruleset's base rules "${target.baseRules}"`,
    );
  }
}

/** Computes summary counts for an in-place pack update plan. */
function buildUpdateSummary(
  entities: readonly PlannedUpdateEntity[],
  addedTombstones: number,
  removedEntities: number,
  revertedOverrides: number,
  blocked: number,
  settings: PlannedSettings | undefined,
): RulesetPackUpdateSummary {
  const counts = countCustomizations(entities);
  return {
    added: entities.filter((entity) => entity.mode === "create").length,
    blocked,
    deleted: addedTombstones,
    hasSettings: Boolean(settings),
    ...counts,
    removed: removedEntities,
    renamed: entities.filter((entity) => entity.renamed).length,
    reverted: revertedOverrides,
    updated: entities.filter((entity) => entity.mode === "update").length,
  };
}

/** Matches every incoming pack entity to an existing row (preserving UUIDs) or allocates a fresh UUID. */
function matchIncomingEntities(
  baseRules: BaseRules,
  pack: RulesetPack,
  inheritedIdByKey: ReadonlyMap<string, string>,
  existing: ExistingIndex,
  warnings: string[],
): { idByKey: Map<string, string>; matched: MatchedPackEntity[]; matchedIds: Set<string> } {
  const storage = Engine.forRules(baseRules).storage();
  const validKinds = new Set<string>(storage.standaloneKinds());
  const idByKey = new Map<string, string>(inheritedIdByKey);
  const seenInPack = new Set<string>();
  const seenPackKeys = new Set<string>();
  const matched: MatchedPackEntity[] = [];
  const matchedIds = new Set<string>();

  for (const entity of pack.entities) {
    if (!validKinds.has(entity.entityType))
      throw new UnprocessableEntityError(`Entity type "${entity.entityType}" is not supported by ${baseRules}`);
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

    const entry = matchSingleEntity(entity, partition, inheritedIdByKey, existing, matchedIds, warnings);
    matched.push(entry);
    if (entry.existing) matchedIds.add(entry.existing.id);
    idByKey.set(partKey, entry.id);
    idByKey.set(toEntityKey(entity.entityType, entity.name), entry.id);
  }
  return { idByKey, matched, matchedIds };
}

/** Matches one incoming pack entity by source override, `packKey` (rename-safe), or `(entityType, partition, name)`. */
function matchSingleEntity(
  entity: RulesetPackEntity,
  partition: string,
  inheritedIdByKey: ReadonlyMap<string, string>,
  existing: ExistingIndex,
  matchedIds: ReadonlySet<string>,
  warnings: string[],
): MatchedPackEntity {
  let action: "create" | "override" = entity.action;
  let sourceEntityId: string | undefined;
  if (entity.action === "override") {
    const targetName = entity.replaces ?? entity.name;
    sourceEntityId =
      inheritedIdByKey.get(toPartitionedKey(entity.entityType, partition, targetName)) ??
      inheritedIdByKey.get(toEntityKey(entity.entityType, targetName));
    if (!sourceEntityId) {
      action = "create";
      warnings.push(
        `Override target ${entity.entityType} "${targetName}" was not found in base ruleset; will create as new`,
      );
    }
  } else {
    const existingBaseId = inheritedIdByKey.get(toPartitionedKey(entity.entityType, partition, entity.name));
    if (existingBaseId) {
      sourceEntityId = existingBaseId;
      action = "override";
      warnings.push(`${entity.entityType} "${entity.name}" already exists in base ruleset; will apply as an override`);
    }
  }

  let found: StoredEntity | undefined;
  let createSnapshot = false;
  if (action === "override" && sourceEntityId) {
    const snap = existing.snapshotBySourceId.get(sourceEntityId);
    const copy = snap ? existing.standaloneById.get(snap.forkedEntityId) : undefined;
    if (copy && !matchedIds.has(copy.id)) found = copy;
    else createSnapshot = true;
  } else {
    const byKey = entity.key ? existing.customByPackKey.get(toEntityKey(entity.entityType, entity.key)) : undefined;
    const byName = existing.customByName.get(toPartitionedKey(entity.entityType, partition, entity.name));
    found = byKey && !matchedIds.has(byKey.id) ? byKey : byName && !matchedIds.has(byName.id) ? byName : undefined;
  }

  if (found) {
    return {
      action,
      createSnapshot,
      entity,
      existing: found,
      id: found.id,
      mode: "update",
      renamed: found.name !== entity.name,
      sourceEntityId,
    };
  }
  return {
    action,
    createSnapshot: action === "override" && Boolean(sourceEntityId),
    entity,
    id: crypto.randomUUID(),
    mode: "create",
    renamed: false,
    sourceEntityId,
  };
}

/** Plans fields, links, and owned updates for every matched incoming pack entity. */
async function buildPlannedUpdateEntities(
  database: Db,
  scope: RulesetScope,
  matched: readonly MatchedPackEntity[],
  existing: ExistingIndex,
  idByKey: ReadonlyMap<string, string>,
  uses: EntityUses,
  warnings: string[],
) {
  const baseRules = scope.ruleset.baseRules;
  const entities: PlannedUpdateEntity[] = [];
  const removedOwned: { entityType: string; id: string }[] = [];
  let ownedBlocked = 0;

  for (const entry of matched) {
    const label = `${entry.entity.entityType} "${entry.entity.name}"`;
    const fields = planFields(baseRules, entry.entity.entityType, label, entry.entity.fields, warnings);
    const links = planLinks(baseRules, entry.entity.entityType, label, entry.entity.links, idByKey, warnings);
    const ownedPlan = await planOwnedUpdates(
      database,
      scope,
      entry,
      entry.existing ? (existing.ownedByOwnerId.get(entry.existing.id) ?? []) : [],
      idByKey,
      uses,
      warnings,
    );
    ownedBlocked += ownedPlan.blocked;
    removedOwned.push(...ownedPlan.removedOwned);
    entities.push({
      action: entry.action,
      createSnapshot: entry.createSnapshot,
      description: entry.entity.description,
      entityType: entry.entity.entityType,
      fields,
      id: entry.id,
      links,
      mode: entry.mode,
      modifiers: entry.entity.modifiers,
      name: entry.entity.name,
      owned: ownedPlan.owned,
      packKey: entry.entity.key ?? entry.existing?.packKey ?? null,
      partition: entry.entity.partition ?? undefined,
      renamed: entry.renamed,
      requirements: entry.entity.requirements,
      sourceEntityId: entry.sourceEntityId,
    });
  }
  return { entities, ownedBlocked, removedOwned };
}

/** Checks whether reverting a copied override to its base source would leave any character referencing a missing level. */
async function canSafelyRevertOverride(
  database: Db,
  scope: RulesetScope,
  copy: StoredEntity,
  sourceId: string,
): Promise<boolean> {
  if (!(await Entities.has(database, { entityType: copy.type, id: sourceId }))) return false;
  const storage = Engine.forRules(scope.ruleset.baseRules).storage();
  for (const ownedType of storage.ownedKinds(copy.type)) {
    const pairs = await findOwnedPairs(database, ownedType as OwnedKind, new Map([[copy.id, sourceId]]));
    const unpaired = [...pairs].filter(([, sourceOwnedId]) => !sourceOwnedId).map(([id]) => id);
    if (
      unpaired.length > 0 &&
      (await EntityReferences.exists(database, { ids: unpaired, rulesetId: scope.ruleset.id }))
    )
      return false;
  }
  return true;
}

/** Indexes the target ruleset's existing entities and COW snapshots for O(1) lookup during update planning. */
async function loadExistingIndex(database: Db, rulesetId: string): Promise<ExistingIndex> {
  const stored = await Entities.findStored(database, { rulesetId });
  const snapshots = await EntitySnapshots.findMany(database, { rulesetId });
  const standalone: StoredEntity[] = [];
  const standaloneById = new Map<string, StoredEntity>();
  const ownedByOwnerId = new Map<string, StoredEntity[]>();
  for (const row of stored) {
    if (row.ownerId) {
      const list = ownedByOwnerId.get(row.ownerId) ?? [];
      list.push(row);
      ownedByOwnerId.set(row.ownerId, list);
    } else {
      standalone.push(row);
      standaloneById.set(row.id, row);
    }
  }
  const snapshotBySourceId = new Map<string, { forkedEntityId: string; sourceEntityId: string }>();
  const sourceByCopyId = new Map<string, string>();
  for (const snap of snapshots) {
    snapshotBySourceId.set(snap.sourceEntityId, snap);
    if (standaloneById.has(snap.forkedEntityId)) sourceByCopyId.set(snap.forkedEntityId, snap.sourceEntityId);
  }
  const customByPackKey = new Map<string, StoredEntity>();
  const customByName = new Map<string, StoredEntity>();
  for (const row of standalone) {
    if (sourceByCopyId.has(row.id)) continue;
    if (row.packKey) customByPackKey.set(toEntityKey(row.type, row.packKey), row);
    if (row.name !== null) customByName.set(toPartitionedKey(row.type, row.partition, row.name), row);
  }
  return {
    customByName,
    customByPackKey,
    ownedByOwnerId,
    snapshotBySourceId,
    sourceByCopyId,
    standalone,
    standaloneById,
  };
}

/** Plans owned entity creates, in-place updates (by position/name), and character-safe removals for one parent. */
async function planOwnedUpdates(
  database: Db,
  scope: RulesetScope,
  entry: MatchedPackEntity,
  existingOwned: readonly StoredEntity[],
  idByKey: ReadonlyMap<string, string>,
  uses: EntityUses,
  warnings: string[],
): Promise<{ blocked: number; owned: PlannedUpdateOwned[]; removedOwned: { entityType: string; id: string }[] }> {
  const baseRules = scope.ruleset.baseRules;
  const storage = Engine.forRules(baseRules).storage();
  const bySlot = new Map<string, StoredEntity>();
  for (const row of existingOwned) {
    const slot = row.position !== null ? `${row.type}#${row.position}` : `${row.type}:${row.name ?? row.id}`;
    bySlot.set(slot, row);
  }

  const keptIds = new Set<string>();
  const owned: PlannedUpdateOwned[] = [];
  for (const child of entry.entity.owned) {
    if (storage.ownerOf(child.entityType) !== entry.entity.entityType) {
      throw new UnprocessableEntityError(
        `Owned entity type "${child.entityType}" does not belong to "${entry.entity.entityType}" in ${baseRules}`,
      );
    }
    const slot =
      child.position !== null ? `${child.entityType}#${child.position}` : `${child.entityType}:${child.name ?? ""}`;
    const existingChild = bySlot.get(slot);
    if (existingChild) keptIds.add(existingChild.id);
    const label = `${child.entityType} #${child.position ?? "?"} of ${entry.entity.entityType} "${entry.entity.name}"`;
    const fields = planFields(baseRules, child.entityType, label, child.fields, warnings);
    const links = planLinks(baseRules, child.entityType, label, child.links, idByKey, warnings);
    owned.push({
      description: child.description ?? null,
      entityType: child.entityType,
      fields,
      id: existingChild?.id ?? crypto.randomUUID(),
      links,
      mode: existingChild ? "update" : "create",
      modifiers: child.modifiers,
      name: child.name ?? null,
      ownerId: entry.id,
      position: child.position,
      requirements: child.requirements,
    });
  }

  let blocked = 0;
  const removedOwned: { entityType: string; id: string }[] = [];
  for (const row of existingOwned) {
    if (keptIds.has(row.id)) continue;
    const inUse = await uses.refusesDelete(database, row.type as ReferencedType, row.id);
    if (inUse) {
      blocked++;
      warnings.push(
        `Kept ${row.type} #${row.position ?? "?"} of ${entry.entity.entityType} "${entry.entity.name}" because it is in use`,
      );
    } else {
      removedOwned.push({ entityType: row.type, id: row.id });
    }
  }
  return { blocked, owned, removedOwned };
}

/** Plans safe removals and base reverts for existing standalone entities omitted from the incoming pack. */
async function planRemovals(
  database: Db,
  scope: RulesetScope,
  existing: ExistingIndex,
  matchedIds: ReadonlySet<string>,
  tombstoneSources: ReadonlySet<string>,
  uses: EntityUses,
  warnings: string[],
) {
  let blocked = 0;
  const keptBlockedKeys = new Set<string>();
  const removedEntities: { entityType: string; id: string }[] = [];
  const revertedOverrides: { entityType: RulesetEntityType; sourceEntityId: string }[] = [];
  const storage = Engine.forRules(scope.ruleset.baseRules).storage();

  for (const row of existing.standalone) {
    if (matchedIds.has(row.id)) continue;
    const sourceId = existing.sourceByCopyId.get(row.id);
    if (sourceId) {
      if (tombstoneSources.has(sourceId)) continue;
      if (await canSafelyRevertOverride(database, scope, row, sourceId)) {
        revertedOverrides.push({ entityType: row.type as RulesetEntityType, sourceEntityId: sourceId });
      } else {
        blocked++;
        if (row.name !== null) keptBlockedKeys.add(toPartitionedKey(row.type, row.partition, row.name));
        warnings.push(`Kept override ${row.type} "${row.name ?? row.id}" because characters use levels not in base`);
      }
      continue;
    }

    let inUse = await uses.refusesDelete(database, row.type as ReferencedType, row.id);
    if (!inUse) {
      for (const ownedType of storage.ownedKinds(row.type)) {
        for (const child of (existing.ownedByOwnerId.get(row.id) ?? []).filter((c) => c.type === ownedType))
          inUse ||= await uses.refusesDelete(database, ownedType as ReferencedType, child.id);
      }
    }
    if (inUse) {
      blocked++;
      if (row.name !== null) keptBlockedKeys.add(toPartitionedKey(row.type, row.partition, row.name));
      warnings.push(`Kept ${row.type} "${row.name ?? row.id}" because it is in use by existing characters or links`);
    } else {
      removedEntities.push({ entityType: row.type, id: row.id });
    }
  }

  return { blocked, keptBlockedKeys, removedEntities, revertedOverrides };
}

/** Plans added and removed tombstones, blocking tombstones for base entities currently used by characters. */
async function planTombstones(
  database: Db,
  pack: RulesetPack,
  inheritedIdByKey: ReadonlyMap<string, string>,
  existing: ExistingIndex,
  overriddenSourceIds: ReadonlySet<string>,
  uses: EntityUses,
  warnings: string[],
) {
  let blocked = 0;
  const addedTombstones: PlannedAddedTombstone[] = [];
  const desiredTombstones = new Set<string>();

  for (const tomb of pack.tombstones ?? []) {
    const sourceId = inheritedIdByKey.get(toEntityKey(tomb.entityType, tomb.name));
    if (!sourceId) {
      warnings.push(`Skipped tombstone for ${tomb.entityType} "${tomb.name}" (not found in base ruleset)`);
      continue;
    }
    desiredTombstones.add(sourceId);
    const snap = existing.snapshotBySourceId.get(sourceId);
    const existingCopy = snap ? existing.standaloneById.get(snap.forkedEntityId) : undefined;
    if (snap && !existingCopy) continue;
    if (await uses.refusesDelete(database, tomb.entityType as ReferencedType, sourceId)) {
      blocked++;
      warnings.push(`Cannot delete ${tomb.entityType} "${tomb.name}" because it is in use by existing characters`);
      continue;
    }
    addedTombstones.push({
      entityType: tomb.entityType,
      existingCopyId: existingCopy?.id,
      sourceEntityId: sourceId,
    });
  }

  const removedTombstoneSourceIds: string[] = [];
  for (const [sourceId, snap] of existing.snapshotBySourceId) {
    const isTombstone = !existing.standaloneById.has(snap.forkedEntityId);
    if (isTombstone && !desiredTombstones.has(sourceId) && !overriddenSourceIds.has(sourceId))
      removedTombstoneSourceIds.push(sourceId);
  }
  return { addedTombstones, blocked, desiredTombstones, removedTombstoneSourceIds };
}

/** Resolves extensions, inherited entity names, and existing rows for an in-place pack update. */
async function resolveUpdateContext(
  database: Db,
  scope: RulesetScope,
  pack: RulesetPack,
  canSubscribeExtensions: boolean,
  warnings: string[],
) {
  const target = scope.ruleset;
  const baseRulesetId = target.rulesetId!;
  const extensions = await resolvePackExtensions(
    database,
    { baseRules: target.baseRules, id: baseRulesetId },
    pack,
    warnings,
  );
  const currentExtensions = new Set(scope.sources.extensionIds);
  const unsubscribed = extensions.matched.filter((ext) => !currentExtensions.has(ext.id));
  const newExtensionIds = target.kind === "ruleset" && canSubscribeExtensions ? unsubscribed.map((ext) => ext.id) : [];
  if (unsubscribed.length > 0 && newExtensionIds.length === 0) {
    warnings.push(
      `Skipped subscribing new extension(s) (${unsubscribed.map((ext) => ext.name).join(", ")}) because this ruleset cannot subscribe them`,
    );
  }
  const inheritedIdByKey = await loadInheritedNames(database, baseRulesetId, [
    ...scope.sources.extensionIds,
    ...newExtensionIds,
  ]);
  const existing = await loadExistingIndex(database, target.id);
  return { existing, extensions, inheritedIdByKey, newExtensionIds };
}

/** Validates and builds a character-safe in-place update plan for applying `pack` onto `scope.ruleset`. */
export async function planPackUpdate(
  database: Db,
  scope: RulesetScope,
  pack: RulesetPack,
  canSubscribeExtensions: boolean,
): Promise<PackUpdatePlan> {
  const target = scope.ruleset;
  assertUpdatableTarget(target, pack);

  const warnings: string[] = [];
  const packIdMatches = !pack.packId || !target.packId || pack.packId === target.packId;
  if (!packIdMatches)
    warnings.push("This pack has a different Pack ID from this ruleset — review changes carefully before applying");

  const { existing, extensions, inheritedIdByKey, newExtensionIds } = await resolveUpdateContext(
    database,
    scope,
    pack,
    canSubscribeExtensions,
    warnings,
  );
  const { idByKey, matched, matchedIds } = matchIncomingEntities(
    target.baseRules,
    pack,
    inheritedIdByKey,
    existing,
    warnings,
  );
  const uses = new EntityUses(scope);
  const overriddenSourceIds = new Set(matched.flatMap((entry) => (entry.sourceEntityId ? [entry.sourceEntityId] : [])));
  const tombPlan = await planTombstones(
    database,
    pack,
    inheritedIdByKey,
    existing,
    overriddenSourceIds,
    uses,
    warnings,
  );
  const removalPlan = await planRemovals(
    database,
    scope,
    existing,
    matchedIds,
    tombPlan.desiredTombstones,
    uses,
    warnings,
  );
  assertNoBlockedNameCollisions(target.baseRules, matched, removalPlan.keptBlockedKeys);
  const { entities, ownedBlocked, removedOwned } = await buildPlannedUpdateEntities(
    database,
    scope,
    matched,
    existing,
    idByKey,
    uses,
    warnings,
  );
  const settings = planSettings(target.baseRules, pack, idByKey, warnings);
  const blocked = tombPlan.blocked + removalPlan.blocked + ownedBlocked;
  return {
    addedTombstones: tombPlan.addedTombstones,
    entities,
    extensions,
    newExtensionIds,
    packIdMatches,
    removedEntities: removalPlan.removedEntities,
    removedOwned,
    removedTombstoneSourceIds: tombPlan.removedTombstoneSourceIds,
    revertedOverrides: removalPlan.revertedOverrides,
    settings,
    summary: buildUpdateSummary(
      entities,
      tombPlan.addedTombstones.length,
      removalPlan.removedEntities.length,
      removalPlan.revertedOverrides.length,
      blocked,
      settings,
    ),
    warnings,
  };
}
