import { RulesetViews, withRulesetScope } from "@/server/cow/index.ts";
import { db } from "@/server/database/index.ts";
import { NotFoundError } from "@/server/errors/index.ts";
import { Rulesets } from "@/server/repositories/index.ts";
import { isAllowed, RulesetsPolicy } from "@/server/services/policies/index.ts";
import { getReadableRuleset } from "@/server/services/rulesets/readableRuleset.ts";
import { withLockedRuleset, withRulesetWrite } from "@/server/services/writes/index.ts";
import type { BaseRules } from "@/shared/enums.ts";
import type { Ruleset, Session } from "@/shared/relations.ts";
import type { RulesetPack, RulesetPackMatch } from "@/shared/rulesetPack.ts";
import { sanitizeName } from "@/shared/text.ts";

import { buildRulesetPack } from "./packExport.ts";
import { writePackImport } from "./packImport.ts";
import { planPackImport } from "./packPlan.ts";
import { writePackUpdate } from "./packUpdate.ts";
import { planPackUpdate } from "./packUpdatePlan.ts";

/** Request body for importing a portable ruleset pack as a new draft ruleset. */
export interface ImportPackRequest {
  baseRulesetId?: string;
  description?: string;
  name?: string;
  pack: RulesetPack;
  private?: boolean;
}

/** Request body for dry-run validating a portable ruleset pack against a base ruleset. */
export interface ValidatePackRequest {
  baseRulesetId?: string;
  pack: RulesetPack;
}

/** Exports, validates, imports, and safely updates portable `.arkyvree.json` ruleset packs. */
class RulesetPacksService {
  /** Finds editable, unarchived rulesets matching `pack.packId` (including the author's original ruleset). */
  private async findMatchingRulesets(session: Session, pack: RulesetPack): Promise<RulesetPackMatch[]> {
    if (!pack.packId) return [];
    const [byPackId, byId] = await Promise.all([
      Rulesets.findMany(db, { packId: pack.packId }),
      Rulesets.findOne(db, { id: pack.packId }),
    ]);
    const unique = new Map<string, Ruleset>();
    for (const ruleset of [...byPackId, ...(byId ? [byId] : [])]) {
      if (ruleset.system || !ruleset.rulesetId) continue;
      if (ruleset.baseRules !== pack.baseRules || ruleset.status === "Archived") continue;
      unique.set(ruleset.id, ruleset);
    }
    const candidates = [...unique.values()];
    if (candidates.length === 0) return [];
    const policies = await RulesetsPolicy.forMany(db, session, candidates);
    return candidates
      .filter((ruleset) => isAllowed(() => policies.get(ruleset.id)!.canUpdateEntity()))
      .map((ruleset) => ({ id: ruleset.id, name: ruleset.name, status: ruleset.status }));
  }

  /** Finds the target base ruleset id: the caller's choice or the system root ruleset for `baseRules`. */
  private async resolveBaseRulesetId(baseRules: BaseRules, baseRulesetId?: string): Promise<string> {
    if (baseRulesetId) return baseRulesetId;
    const system = await Rulesets.findMany(db, { system: true });
    const root = system.find((ruleset) => ruleset.baseRules === baseRules && !ruleset.rulesetId);
    if (!root) throw new NotFoundError(`No base ruleset found for ${baseRules}`);
    return root.id;
  }

  /** Exports a user-owned forked ruleset's own delta as a portable, UUID-free `RulesetPack`. */
  async getPack(session: Session, rulesetId: string): Promise<RulesetPack> {
    const { policy, ruleset } = await getReadableRuleset(db, session, rulesetId);
    policy.canExportPack();
    return await buildRulesetPack(db, ruleset);
  }

  /** Atomically imports a `RulesetPack` into a new draft ruleset forked from the target base ruleset. */
  async importPack(session: Session, body: ImportPackRequest) {
    const baseRulesetId = await this.resolveBaseRulesetId(body.pack.baseRules, body.baseRulesetId);
    const name = sanitizeName(body.name ?? body.pack.name);
    const description = body.description ?? body.pack.description;
    const isPrivate = body.private ?? true;

    const result = await withLockedRuleset(
      session,
      baseRulesetId,
      async (tx, policy, baseRuleset) => {
        policy.canFork();
        const plan = await planPackImport(tx, baseRuleset, body.pack);
        const ruleset = await writePackImport(tx, session, baseRuleset, body.pack, plan, {
          description,
          name,
          private: isPrivate,
        });
        return { extensions: plan.extensions, ruleset, summary: plan.summary, warnings: plan.warnings };
      },
      { account: { userId: session.userId }, mode: "share" },
    );

    RulesetViews.invalidate(result.ruleset.id);
    return result;
  }

  /** Atomically applies a `RulesetPack` update in place onto an existing ruleset, preserving entity UUIDs. */
  async updatePack(session: Session, rulesetId: string, body: { pack: RulesetPack }) {
    const extensionCandidates = await Rulesets.findMany(db, {
      baseRules: body.pack.baseRules,
      kind: "extension",
      names: body.pack.extensions ?? [],
    });
    const reads = extensionCandidates.filter((ext) => ext.id !== rulesetId).map((ext) => ext.id);

    return await withRulesetWrite(
      session,
      rulesetId,
      async (tx, scope, policy) => {
        policy.canUpdateEntity();
        const usedAsExtension = await Rulesets.exists(tx, { subscribedTo: rulesetId });
        const canSubscribe =
          reads.every((extId) => scope.versions.has(extId)) &&
          isAllowed(() => policy.canSubscribeExtension({ usedAsExtension }));
        const plan = await planPackUpdate(tx, scope, body.pack, canSubscribe);
        const ruleset = await writePackUpdate(tx, session, scope, body.pack, plan);
        return { extensions: plan.extensions, ruleset, summary: plan.summary, warnings: plan.warnings };
      },
      { reads },
    );
  }

  /** Dry-run validates a `RulesetPack` for creating a new draft ruleset and surfaces matching existing rulesets. */
  async validatePack(session: Session, body: ValidatePackRequest) {
    const baseRulesetId = await this.resolveBaseRulesetId(body.pack.baseRules, body.baseRulesetId);
    const { policy, ruleset: baseRuleset } = await getReadableRuleset(db, session, baseRulesetId);
    policy.canFork();
    const [plan, matchingRulesets] = await Promise.all([
      planPackImport(db, baseRuleset, body.pack),
      this.findMatchingRulesets(session, body.pack),
    ]);
    return {
      baseRuleset: { baseRules: baseRuleset.baseRules, id: baseRuleset.id, name: baseRuleset.name },
      extensions: plan.extensions,
      matchingRulesets,
      summary: plan.summary,
      warnings: plan.warnings,
    };
  }

  /** Dry-run validates applying a `RulesetPack` update in place onto an existing ruleset without writing changes. */
  async validatePackUpdate(session: Session, rulesetId: string, body: { pack: RulesetPack }) {
    const { policy } = await getReadableRuleset(db, session, rulesetId);
    policy.canUpdateEntity();
    const usedAsExtension = await Rulesets.exists(db, { subscribedTo: rulesetId });
    const canSubscribe = isAllowed(() => policy.canSubscribeExtension({ usedAsExtension }));
    return await withRulesetScope(db, rulesetId, async (scope) => {
      const plan = await planPackUpdate(db, scope, body.pack, canSubscribe);
      return {
        extensions: plan.extensions,
        packIdMatches: plan.packIdMatches,
        ruleset: { id: scope.ruleset.id, name: scope.ruleset.name, status: scope.ruleset.status },
        summary: plan.summary,
        warnings: plan.warnings,
      };
    });
  }
}

export default new RulesetPacksService();
