import { describe, expect, test } from "bun:test";

import { EntitiesService } from "@/server/services/rulesets/entities/index.ts";
import { RulesetsService } from "@/server/services/rulesets/index.ts";
import { RulesetPacksService } from "@/server/services/rulesets/packs/index.ts";
import { getDnd5SeedCtx } from "@/tests/support/dnd5/seed.ts";
import { uniqueId } from "@/tests/support/seed.ts";
import { createTestUser } from "@/tests/support/users.ts";
import { DND5_BASE_RULES } from "@/vocabulary/dnd5/baseRules.ts";

describe("RulesetPacksService (D&D 5e)", () => {
  test("exports, imports, and updates a D&D 5e ruleset pack in place", async () => {
    const { session } = await createTestUser();
    const { rulesetId: baseId } = await getDnd5SeedCtx();

    const source = await RulesetsService.forkRuleset(session, baseId, {
      name: `DND5 Pack Source ${uniqueId()}`,
      private: true,
    });
    const pool = (await EntitiesService.getEntities(session, source.id, "aptitudes", {}, { limit: 10, page: 1 }))
      .items[0]!;

    await EntitiesService.createEntity(session, source.id, "feats", {
      description: "D&D 5e custom pack feat",
      fields: {},
      links: { listedIn: [{ toId: pool.id }] },
      name: "DND5 Pack Feat",
    });

    const v1 = await RulesetPacksService.getPack(session, source.id);
    expect(v1.baseRules).toBe(DND5_BASE_RULES);
    expect(v1.entities).toHaveLength(1);

    const imported = await RulesetPacksService.importPack(session, {
      name: `DND5 Pack Copy ${uniqueId()}`,
      pack: v1,
      private: true,
    });
    expect(imported.warnings).toEqual([]);
    expect(imported.summary.added).toBe(1);

    const v2 = {
      ...v1,
      entities: v1.entities.map((entity) => ({
        ...entity,
        description: "D&D 5e updated v2",
        name: "DND5 Pack Feat V2",
      })),
    };
    const updated = await RulesetPacksService.updatePack(session, imported.ruleset.id, { pack: v2 });
    expect(updated.summary.renamed).toBe(1);
    expect(updated.warnings).toEqual([]);
  });
});
