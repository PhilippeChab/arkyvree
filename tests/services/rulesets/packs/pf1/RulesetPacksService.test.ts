import { describe, expect, test } from "bun:test";

import { EntitiesService } from "@/server/services/rulesets/entities/index.ts";
import { RulesetsService } from "@/server/services/rulesets/index.ts";
import { RulesetPacksService } from "@/server/services/rulesets/packs/index.ts";
import { getPf1SeedCtx } from "@/tests/support/pf1/seed.ts";
import { uniqueId } from "@/tests/support/seed.ts";
import { createTestUser } from "@/tests/support/users.ts";
import { PF1_BASE_RULES } from "@/vocabulary/pf1/baseRules.ts";

describe("RulesetPacksService (Pathfinder 1)", () => {
  test("exports, imports, and updates a Pathfinder 1 ruleset pack in place", async () => {
    const { session } = await createTestUser();
    const { rulesetId: baseId } = await getPf1SeedCtx();

    const source = await RulesetsService.forkRuleset(session, baseId, {
      name: `PF1 Pack Source ${uniqueId()}`,
      private: true,
    });
    const generalPool = (
      await EntitiesService.getEntities(session, source.id, "aptitudes", { search: "General" }, { limit: 10, page: 1 })
    ).items.find((apt) => apt.name === "General")!;

    await EntitiesService.createEntity(session, source.id, "feats", {
      description: "PF1 custom pack feat",
      fields: {},
      links: { listedIn: [{ toId: generalPool.id }] },
      name: "PF1 Pack Feat",
    });

    const v1 = await RulesetPacksService.getPack(session, source.id);
    expect(v1.baseRules).toBe(PF1_BASE_RULES);
    expect(v1.entities).toHaveLength(1);

    const imported = await RulesetPacksService.importPack(session, {
      name: `PF1 Pack Copy ${uniqueId()}`,
      pack: v1,
      private: true,
    });
    expect(imported.warnings).toEqual([]);
    expect(imported.summary.added).toBe(1);

    const v2 = {
      ...v1,
      entities: v1.entities.map((entity) => ({ ...entity, description: "PF1 updated v2", name: "PF1 Pack Feat V2" })),
    };
    const updated = await RulesetPacksService.updatePack(session, imported.ruleset.id, { pack: v2 });
    expect(updated.summary.renamed).toBe(1);
    expect(updated.warnings).toEqual([]);
  });
});
