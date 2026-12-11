import type { Db } from "@/drizzle/database.ts";
import { Engine, type RulesetRawData } from "@/engine/index.ts";
import { db, runReads } from "@/server/database/index.ts";
import {
  Entities,
  Modifiers,
  NameBindings,
  Requirements,
  Rulesets,
  RulesetSettings,
} from "@/server/repositories/index.ts";

/**
 * A ruleset's own rows, none of its ancestors', which the cache keeps one entry of per ruleset
 * (`RulesetViews.getRawData`): its stored entities, every kind's, with their fields and links, its own settings, and
 * every customization of them, which the engine reads as its view's rows
 * (`Engine.forRules(baseRules).copyOnWrite().buildRawData`), by its base rules' module. Read through the handle it's
 * given, the shared `db` or a write's transaction, one query at a time, each read needing the ids the one before read.
 */
export default class RawDataReader {
  /** A ruleset's own rows, and whether the cache pins them: a system ruleset's, which every fork reads. */
  static async read(rulesetId: string, database: Db = db): Promise<{ data: RulesetRawData; pinned: boolean }> {
    const ruleset = await Rulesets.findOne(database, { id: rulesetId });
    if (!ruleset) throw new Error(`No ruleset ${rulesetId} to read the rows of`);
    const [entities, tierListIds, rulesets] = await runReads(database, [
      () => Entities.findStored(database, { rulesetId }),
      () => Entities.findTierListIds(database, { rulesetId }),
      () => RulesetSettings.findMany(database, { ids: [rulesetId] }),
    ]);
    const ids = entities.map((entity) => entity.id);
    const modifiers = await Modifiers.findMany(database, { sourceIds: ids });
    // Requirements last: a modifier's are keyed on it
    const requirements = await Requirements.findMany(database, {
      entityIds: [...ids, ...modifiers.map((modifier) => modifier.id)],
    });
    const bindings = await NameBindings.findMany(database, {
      modifierIds: modifiers.map((modifier) => modifier.id),
      requirementIds: requirements.map((requirement) => requirement.id),
    });
    const data = Engine.forRules(ruleset.baseRules).copyOnWrite().buildRawData({
      bindings,
      rulesetId,
      entities,
      tierListIds,
      modifiers,
      requirements,
      ruleset: rulesets[0],
    });
    // Pin a system ruleset's rows (a base's, an extension's) before writing them, so they're never evicted. `system`,
    // not a missing owner: an orphaned fork mustn't be pinned.
    return { data, pinned: ruleset.system };
  }
}
