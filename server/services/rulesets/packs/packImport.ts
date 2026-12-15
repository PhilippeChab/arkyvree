import type { Db } from "@/drizzle/database.ts";
import type { EntityWrite } from "@/engine/index.ts";
import { NameBindingFill } from "@/server/cow/index.ts";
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
import { CUSTOMIZATION_TYPES } from "@/shared/customization/customizationTypes.ts";
import type { Ruleset, Session } from "@/shared/relations.ts";
import type { RulesetPack, RulesetPackModifier, RulesetPackRequirement } from "@/shared/rulesetPack.ts";

import type { PackImportPlan, PlannedEntity, PlannedOwnedEntity } from "./packPlan.ts";

/** Options chosen by the user when importing a `RulesetPack` as a new draft ruleset. */
export interface PackImportOptions {
  description: string;
  name: string;
  private: boolean;
}

const NAME_INDEX = "rulesets_name_unique_idx";

/** Inserts owned entities grouped by entity type and appends their multi-links. */
async function writeOwnedEntities(
  tx: Db,
  ruleset: Ruleset,
  owned: readonly PlannedOwnedEntity[],
  links: NewLink[],
): Promise<void> {
  const byType = new Map<string, EntityWrite[]>();
  for (const child of owned) {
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
    for (const link of child.links) links.push({ ...link, fromId: child.id, fromType: child.entityType });
  }
  for (const [ownedType, writes] of byType) await Entities.createIds(tx, ruleset.baseRules, ownedType, writes);
}

/** Inserts standalone entities grouped by entity type and returns all owned entities and multi-links to insert next. */
async function writeStandaloneEntities(
  tx: Db,
  ruleset: Ruleset,
  entities: readonly PlannedEntity[],
): Promise<{ links: NewLink[]; owned: PlannedOwnedEntity[] }> {
  const byType = new Map<string, EntityWrite[]>();
  const links: NewLink[] = [];
  const owned: PlannedOwnedEntity[] = [];

  for (const entity of entities) {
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
    for (const link of entity.links) links.push({ ...link, fromId: entity.id, fromType: entity.entityType });
    owned.push(...entity.owned);
  }

  for (const [entityType, writes] of byType) await Entities.createIds(tx, ruleset.baseRules, entityType, writes);
  return { links, owned };
}

/** Writes modifiers and requirements (both entity-level and modifier-level) for a batch of entities. */
export async function writeCustomizations(
  tx: Db,
  owners: readonly {
    entityType: string;
    id: string;
    modifiers: RulesetPackModifier[];
    requirements: RulesetPackRequirement[];
  }[],
): Promise<void> {
  const modifierRows: {
    id: string;
    operator: string;
    sourceId: string;
    sourceType: string;
    target: string;
    value: string;
    valueType: string;
  }[] = [];
  const requirementRows: {
    chainingOperator: string | null;
    entityId: string;
    entityType: string;
    level: string;
    operator: string | null;
    target: string | null;
    value: string | null;
    valueType: string | null;
  }[] = [];

  for (const owner of owners) {
    for (const req of owner.requirements) {
      requirementRows.push({
        chainingOperator: req.chainingOperator,
        entityId: owner.id,
        entityType: owner.entityType,
        level: req.level,
        operator: req.operator,
        target: req.target,
        value: req.value,
        valueType: req.valueType,
      });
    }
    for (const mod of owner.modifiers) {
      const modId = crypto.randomUUID();
      modifierRows.push({
        id: modId,
        operator: mod.operator,
        sourceId: owner.id,
        sourceType: owner.entityType,
        target: mod.target,
        value: mod.value,
        valueType: mod.valueType,
      });
      for (const req of mod.requirements ?? []) {
        requirementRows.push({
          chainingOperator: req.chainingOperator,
          entityId: modId,
          entityType: CUSTOMIZATION_TYPES.modifier,
          level: req.level,
          operator: req.operator,
          target: req.target,
          value: req.value,
          valueType: req.valueType,
        });
      }
    }
  }

  if (modifierRows.length > 0) await Modifiers.createMany(tx, modifierRows);
  if (requirementRows.length > 0) await Requirements.createMany(tx, requirementRows);
}

/** Atomically writes a planned `RulesetPack` import as a new draft ruleset under `tx`. */
export async function writePackImport(
  tx: Db,
  session: Session,
  baseRuleset: Ruleset,
  pack: RulesetPack,
  plan: PackImportPlan,
  options: PackImportOptions,
): Promise<Ruleset> {
  const [newRuleset] = await withUniqueRefusal(
    () =>
      Rulesets.create(tx, {
        baseRules: baseRuleset.baseRules,
        description: options.description,
        kind: pack.kind,
        name: options.name,
        packId: pack.packId ?? null,
        private: options.private,
        rulesetId: baseRuleset.id,
        userId: session.userId,
      }),
    (index) => (index === NAME_INDEX ? new ConflictError("A ruleset with this name already exists") : undefined),
  );

  if (plan.extensions.matched.length > 0 && newRuleset.kind === "ruleset") {
    await RulesetExtensions.upsert(tx, {
      extensionIds: plan.extensions.matched.map((ext) => ext.id),
      rulesetId: newRuleset.id,
    });
  }

  const { links, owned } = await writeStandaloneEntities(tx, newRuleset, plan.entities);
  for (const entity of plan.entities) {
    if (entity.sourceEntityId) {
      await EntitySnapshots.create(tx, {
        forkedEntityId: entity.id,
        rulesetId: newRuleset.id,
        sourceEntityId: entity.sourceEntityId,
      });
    }
  }
  for (const sourceEntityId of plan.tombstoneSourceIds) {
    await EntitySnapshots.create(tx, {
      forkedEntityId: crypto.randomUUID(),
      rulesetId: newRuleset.id,
      sourceEntityId,
    });
  }

  await writeOwnedEntities(tx, newRuleset, owned, links);
  if (links.length > 0) await EntityLinks.createMany(tx, newRuleset.baseRules, links);
  if (plan.settings)
    await RulesetSettings.update(tx, [{ baseRules: newRuleset.baseRules, id: newRuleset.id, write: plan.settings }]);
  await writeCustomizations(tx, [...plan.entities, ...owned]);
  await NameBindingFill.fill(tx, newRuleset.id);

  await Activities.create(tx, {
    data: { sourceRulesetId: baseRuleset.id },
    targetId: newRuleset.id,
    targetType: TARGET_TYPES.rulesets,
    type: "forkRuleset",
    userId: session.userId,
  });

  return newRuleset;
}
