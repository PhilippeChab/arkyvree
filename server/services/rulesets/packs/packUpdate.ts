import type { Db } from "@/drizzle/database.ts";
import type { EntityWrite } from "@/engine/index.ts";
import { EntityNames, EntityRevert, type LockedRulesetScope, NameBindingFill } from "@/server/cow/index.ts";
import { withUniqueRefusal } from "@/server/database/index.ts";
import { ConflictError } from "@/server/errors/index.ts";
import {
  Activities,
  Entities,
  EntityLinks,
  EntitySnapshots,
  Modifiers,
  type NewLink,
  Requirements,
  RulesetExtensions,
  Rulesets,
  RulesetSettings,
} from "@/server/repositories/index.ts";
import { TARGET_TYPES } from "@/shared/activityTargets.ts";
import type { Ruleset, Session } from "@/shared/relations.ts";
import type { RulesetPack } from "@/shared/rulesetPack.ts";

import { writeCustomizations } from "./packImport.ts";
import type { PackUpdatePlan, PlannedUpdateEntity, PlannedUpdateOwned } from "./packUpdatePlan.ts";

const DELETE_BATCH = 2000;

const ENTITY_NAME_INDEX = "entities_name_unique_idx";

/** Creates new owned entities and updates matched ones in place (preserving UUIDs for character advancements). */
async function applyOwnedEntities(
  tx: Db,
  ruleset: Ruleset,
  owned: readonly PlannedUpdateOwned[],
  links: NewLink[],
): Promise<void> {
  const updated = owned.filter((child) => child.mode === "update");
  const created = owned.filter((child) => child.mode === "create");

  const updatedIds = updated.map((child) => child.id);
  await deleteCustomizations(tx, updatedIds);

  for (const child of updated) {
    await Entities.update(
      tx,
      ruleset.baseRules,
      child.entityType,
      {
        description: child.description,
        fields: child.fields,
        name: child.name ?? undefined,
        position: child.position ?? undefined,
      },
      { id: child.id, replaceParts: true },
    );
  }

  const byType = new Map<string, EntityWrite[]>();
  for (const child of created) {
    const writes = byType.get(child.entityType) ?? [];
    writes.push({
      description: child.description,
      fields: child.fields,
      id: child.id,
      name: child.name ?? undefined,
      ownerId: child.ownerId,
      position: child.position ?? undefined,
      rulesetId: ruleset.id,
    });
    byType.set(child.entityType, writes);
  }
  for (const [ownedType, writes] of byType) await Entities.createIds(tx, ruleset.baseRules, ownedType, writes);
  for (const child of owned)
    for (const link of child.links) links.push({ ...link, fromId: child.id, fromType: child.entityType });
}

/** Deletes unblocked entities and owned rows along with their customizations and reverts dropped overrides. */
async function applyRemovalsAndTombstones(tx: Db, scope: LockedRulesetScope, plan: PackUpdatePlan): Promise<void> {
  const rulesetId = scope.ruleset.id;
  for (const sourceEntityId of plan.removedTombstoneSourceIds)
    await EntitySnapshots.delete(tx, { rulesetId, sourceEntityId });

  for (const revert of plan.revertedOverrides)
    await EntityRevert.revert(tx, revert.entityType, revert.sourceEntityId, scope);

  const removedIds = [
    ...plan.removedEntities.map((item) => item.id),
    ...plan.removedOwned.map((item) => item.id),
    ...plan.addedTombstones.flatMap((tomb) => (tomb.existingCopyId ? [tomb.existingCopyId] : [])),
  ];
  await deleteCustomizations(tx, removedIds);

  for (const owned of plan.removedOwned) await Entities.delete(tx, { entityType: owned.entityType, id: owned.id });
  for (const entity of plan.removedEntities)
    await Entities.delete(tx, { entityType: entity.entityType, id: entity.id });

  for (const tomb of plan.addedTombstones) {
    if (tomb.existingCopyId) {
      await Entities.delete(tx, { entityType: tomb.entityType, id: tomb.existingCopyId });
    } else {
      await EntitySnapshots.create(tx, {
        forkedEntityId: crypto.randomUUID(),
        rulesetId,
        sourceEntityId: tomb.sourceEntityId,
      });
    }
  }
}

/** Creates new standalone entities and updates matched ones in place (using two-phase renaming to avoid collisions). */
async function applyStandaloneEntities(
  tx: Db,
  ruleset: Ruleset,
  entities: readonly PlannedUpdateEntity[],
): Promise<{ links: NewLink[]; owned: PlannedUpdateOwned[] }> {
  const updated = entities.filter((entity) => entity.mode === "update");
  const created = entities.filter((entity) => entity.mode === "create");

  // Temporarily rename renamed entities so swaps/shifts never collide on entities_name_unique_idx
  for (const entity of updated) {
    if (!entity.renamed) continue;
    await Entities.update(
      tx,
      ruleset.baseRules,
      entity.entityType,
      { name: `__pack_tmp_${crypto.randomUUID()}` },
      { id: entity.id },
    );
  }

  const updatedIds = updated.map((entity) => entity.id);
  await deleteCustomizations(tx, updatedIds);

  for (const entity of updated) {
    await withUniqueRefusal(
      () =>
        Entities.update(
          tx,
          ruleset.baseRules,
          entity.entityType,
          {
            description: entity.description,
            fields: entity.fields,
            name: entity.name,
            packKey: entity.packKey,
            partition: entity.partition,
          },
          { id: entity.id, replaceParts: true },
        ),
      (index) =>
        index === ENTITY_NAME_INDEX
          ? new ConflictError(`Another ${entity.entityType} named "${entity.name}" already exists in this ruleset`)
          : undefined,
    );
  }

  const byType = new Map<string, EntityWrite[]>();
  for (const entity of created) {
    const writes = byType.get(entity.entityType) ?? [];
    writes.push({
      description: entity.description,
      fields: entity.fields,
      id: entity.id,
      name: entity.name,
      packKey: entity.packKey,
      partition: entity.partition,
      rulesetId: ruleset.id,
    });
    byType.set(entity.entityType, writes);
  }
  for (const [entityType, writes] of byType) {
    await withUniqueRefusal(
      () => Entities.createIds(tx, ruleset.baseRules, entityType, writes),
      (index) =>
        index === ENTITY_NAME_INDEX
          ? new ConflictError(`An entity of type "${entityType}" with that name already exists in this ruleset`)
          : undefined,
    );
  }

  const links: NewLink[] = [];
  const owned: PlannedUpdateOwned[] = [];
  for (const entity of entities) {
    if (entity.createSnapshot && entity.sourceEntityId) {
      await EntitySnapshots.delete(tx, { rulesetId: ruleset.id, sourceEntityId: entity.sourceEntityId });
      await EntitySnapshots.create(tx, {
        forkedEntityId: entity.id,
        rulesetId: ruleset.id,
        sourceEntityId: entity.sourceEntityId,
      });
    }
    for (const link of entity.links) links.push({ ...link, fromId: entity.id, fromType: entity.entityType });
    owned.push(...entity.owned);
  }
  return { links, owned };
}

/** Removes all modifiers, entity requirements, and modifier-level requirements for a batch of entity ids. */
async function deleteCustomizations(tx: Db, entityIds: string[]): Promise<void> {
  if (entityIds.length === 0) return;
  for (let i = 0; i < entityIds.length; i += DELETE_BATCH) {
    const chunk = entityIds.slice(i, i + DELETE_BATCH);
    const existingModifiers = await Modifiers.findMany(tx, { sourceIds: chunk });
    const modifierIds = existingModifiers.map((mod) => mod.id);
    const allRequirementOwners = [...chunk, ...modifierIds];
    for (let j = 0; j < allRequirementOwners.length; j += DELETE_BATCH)
      await Requirements.delete(tx, { entityIds: allRequirementOwners.slice(j, j + DELETE_BATCH) });
    await Modifiers.delete(tx, { sourceIds: chunk });
  }
}

/** Atomically applies a planned in-place `RulesetPack` update onto `scope.ruleset` without breaking character refs. */
export async function writePackUpdate(
  tx: Db,
  session: Session,
  scope: LockedRulesetScope,
  pack: RulesetPack,
  plan: PackUpdatePlan,
): Promise<Ruleset> {
  const target = scope.ruleset;
  if (plan.newExtensionIds.length > 0) {
    await new EntityNames(scope).assertExtensionNamesAvailable(tx, plan.newExtensionIds);
    await RulesetExtensions.upsert(tx, { extensionIds: plan.newExtensionIds, rulesetId: target.id });
  }

  // Clear old parts and multi-links from updated entities before deleting removed entities so dropped targets aren't blocked
  const updatedIds = plan.entities
    .filter((entity) => entity.mode === "update")
    .flatMap((entity) => [
      entity.id,
      ...entity.owned.filter((child) => child.mode === "update").map((child) => child.id),
    ]);
  await Entities.clearParts(tx, { ids: updatedIds });
  await EntityLinks.delete(tx, { fromIds: updatedIds });

  await applyRemovalsAndTombstones(tx, scope, plan);
  const { links, owned } = await applyStandaloneEntities(tx, target, plan.entities);
  await applyOwnedEntities(tx, target, owned, links);
  if (links.length > 0) await EntityLinks.createMany(tx, target.baseRules, links);
  await writeCustomizations(tx, [...plan.entities, ...owned]);

  if (plan.settings)
    await RulesetSettings.update(tx, [{ baseRules: target.baseRules, id: target.id, write: plan.settings }]);

  let updatedRuleset = target;
  if (pack.packId && !target.packId) {
    const [saved] = await Rulesets.update(tx, { packId: pack.packId }, { id: target.id });
    if (saved) updatedRuleset = saved;
  }

  await NameBindingFill.fill(tx, target.id);
  await Activities.create(tx, {
    data: { summary: plan.summary },
    targetId: target.id,
    targetType: TARGET_TYPES.rulesets,
    type: "updateRuleset",
    userId: session.userId,
  });

  return updatedRuleset;
}
