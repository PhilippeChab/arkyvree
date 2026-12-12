import { RulesetViews } from "@/server/cow/index.ts";
import { db } from "@/server/database/index.ts";
import { NotFoundError } from "@/server/errors/index.ts";
import { Rulesets } from "@/server/repositories/index.ts";
import { getReadableRuleset } from "@/server/services/rulesets/readableRuleset.ts";
import { withLockedRuleset } from "@/server/services/writes/index.ts";
import type { BaseRules } from "@/shared/enums.ts";
import type { Session } from "@/shared/relations.ts";
import type { RulesetPack } from "@/shared/rulesetPack.ts";
import { sanitizeName } from "@/shared/text.ts";

import { buildRulesetPack } from "./packExport.ts";
import { writePackImport } from "./packImport.ts";
import { planPackImport } from "./packPlan.ts";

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

/** Exports, validates, and atomically imports portable `.arkyvree.json` ruleset packs. */
class RulesetPacksService {
  /** Finds the target base ruleset id: the caller's choice or the system root ruleset for `baseRules`. */
  private async resolveBaseRulesetId(baseRules: BaseRules, baseRulesetId?: string): Promise<string> {
    if (baseRulesetId) return baseRulesetId;
    const system = await Rulesets.findMany(db, { system: true });
    const root = system.find((ruleset) => ruleset.baseRules === baseRules && !ruleset.rulesetId);
    if (!root) throw new NotFoundError(`No base ruleset found for ${baseRules}`);
    return root.id;
  }

  /** Exports any readable ruleset's own delta as a portable, UUID-free `RulesetPack`. */
  async getPack(session: Session, rulesetId: string): Promise<RulesetPack> {
    const { ruleset } = await getReadableRuleset(db, session, rulesetId);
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
        return { ruleset, summary: plan.summary, warnings: plan.warnings };
      },
      { account: { userId: session.userId }, mode: "share" },
    );

    RulesetViews.invalidate(result.ruleset.id);
    return result;
  }

  /** Dry-run validates a `RulesetPack` against the target base ruleset and answers its summary and warnings. */
  async validatePack(session: Session, body: ValidatePackRequest) {
    const baseRulesetId = await this.resolveBaseRulesetId(body.pack.baseRules, body.baseRulesetId);
    const { policy, ruleset: baseRuleset } = await getReadableRuleset(db, session, baseRulesetId);
    policy.canFork();
    const plan = await planPackImport(db, baseRuleset, body.pack);
    return {
      baseRuleset: { baseRules: baseRuleset.baseRules, id: baseRuleset.id, name: baseRuleset.name },
      summary: plan.summary,
      warnings: plan.warnings,
    };
  }
}

export default new RulesetPacksService();
