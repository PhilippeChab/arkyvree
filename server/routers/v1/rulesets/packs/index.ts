import { Hono } from "hono";
import { z } from "zod";

import { type ApiKeyContext, describeRoute, validate } from "@/server/middlewares/index.ts";
import { packBody, packSummary } from "@/server/routers/api/rulesets/packs/validation.ts";
import { idParam, rulesetName } from "@/server/routers/api/validation.ts";
import { v1Ruleset } from "@/server/routers/v1/schemas/rulesets.ts";
import { V1 } from "@/server/routers/v1/translators/V1.ts";
import { RulesetsService } from "@/server/services/rulesets/index.ts";
import { RulesetPacksService } from "@/server/services/rulesets/packs/index.ts";

const v1PackImportResponse = z
  .strictObject({
    ruleset: v1Ruleset,
    summary: packSummary,
    warnings: z.array(z.string()),
  })
  .meta({
    description: "Imported draft ruleset with summary counts and any non-fatal warnings",
    id: "RulesetPackImport",
  });

const v1PackPreviewResponse = z
  .strictObject({
    baseRuleset: z.strictObject({
      baseRules: z.string(),
      id: z.string().uuid(),
      name: z.string(),
    }),
    summary: packSummary,
    warnings: z.array(z.string()),
  })
  .meta({ description: "Dry-run preview of importing a portable ruleset pack", id: "RulesetPackPreview" });

/** Public `/v1` portable ruleset pack endpoints: export, dry-run preview, and atomic import. */
export default new Hono<ApiKeyContext>()
  .get(
    "/:id/pack",
    describeRoute({
      response: packBody.meta({ description: "Portable UUID-free ruleset pack", id: "RulesetPack" }),
      status: 200,
      summary: "Exports a ruleset's own delta as a portable ruleset pack",
    }),
    validate("param", idParam),
    async (c) => {
      const { id } = c.req.valid("param");
      return c.json(await RulesetPacksService.getPack(c.var.requestSession, id), 200);
    },
  )
  .post(
    "/packs/import",
    describeRoute({
      response: v1PackImportResponse,
      status: 201,
      summary: "Imports a portable ruleset pack into a new draft ruleset",
    }),
    validate(
      "json",
      z.object({
        baseRulesetId: z.string().uuid().optional(),
        description: z.string().max(5000).optional(),
        name: rulesetName.optional(),
        pack: packBody,
        private: z.boolean().optional(),
      }),
    ),
    async (c) => {
      const body = c.req.valid("json");
      const imported = await RulesetPacksService.importPack(c.var.requestSession, body);
      const ruleset = await RulesetsService.getRuleset(c.var.requestSession, imported.ruleset.id);
      return c.json({ ruleset: V1.ruleset(ruleset), summary: imported.summary, warnings: imported.warnings }, 201);
    },
  )
  .post(
    "/packs/preview",
    describeRoute({
      effect: "reads",
      response: v1PackPreviewResponse,
      status: 200,
      summary: "Validates and previews importing a portable ruleset pack without writing changes",
    }),
    validate("json", z.object({ baseRulesetId: z.string().uuid().optional(), pack: packBody })),
    async (c) => {
      const body = c.req.valid("json");
      return c.json(await RulesetPacksService.validatePack(c.var.requestSession, body), 200);
    },
  );
