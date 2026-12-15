import { Hono } from "hono";
import { z } from "zod";

import { apiImportRateLimit, type ApiKeyContext, describeRoute, validate } from "@/server/middlewares/index.ts";
import { packBody } from "@/server/routers/api/rulesets/packs/validation.ts";
import { idParam, rulesetName } from "@/server/routers/api/validation.ts";
import {
  v1RulesetPack,
  v1RulesetPackImport,
  v1RulesetPackPreview,
  v1RulesetPackUpdate,
  v1RulesetPackUpdatePreview,
} from "@/server/routers/v1/schemas/rulesetPacks.ts";
import { V1 } from "@/server/routers/v1/translators/V1.ts";
import { RulesetsService } from "@/server/services/rulesets/index.ts";
import { RulesetPacksService } from "@/server/services/rulesets/packs/index.ts";

/** Public `/v1` portable ruleset pack endpoints: export, preview, import, update preview, and atomic update. */
export default new Hono<ApiKeyContext>()
  .get(
    "/:id/pack",
    describeRoute({
      response: v1RulesetPack,
      status: 200,
      summary: "Exports a user-created forked ruleset's own delta as a portable ruleset pack",
    }),
    validate("param", idParam),
    async (c) => {
      const { id } = c.req.valid("param");
      return c.json(V1.rulesetPack(await RulesetPacksService.getPack(c.var.requestSession, id)), 200);
    },
  )
  .post(
    "/packs/import",
    describeRoute({
      response: v1RulesetPackImport,
      status: 201,
      summary: "Imports a portable ruleset pack into a new draft ruleset",
    }),
    apiImportRateLimit,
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
      return c.json(V1.rulesetPackImport(imported, ruleset), 201);
    },
  )
  .post(
    "/packs/preview",
    describeRoute({
      effect: "reads",
      response: v1RulesetPackPreview,
      status: 200,
      summary: "Validates and previews importing a portable ruleset pack without writing changes",
    }),
    validate("json", z.object({ baseRulesetId: z.string().uuid().optional(), pack: packBody })),
    async (c) => {
      const body = c.req.valid("json");
      return c.json(V1.rulesetPackPreview(await RulesetPacksService.validatePack(c.var.requestSession, body)), 200);
    },
  )
  .post(
    "/:id/pack/preview",
    describeRoute({
      effect: "reads",
      response: v1RulesetPackUpdatePreview,
      status: 200,
      summary: "Previews applying a portable ruleset pack update in place onto an existing ruleset",
    }),
    validate("param", idParam),
    validate("json", z.object({ pack: packBody })),
    async (c) => {
      const { id } = c.req.valid("param");
      const body = c.req.valid("json");
      return c.json(
        V1.rulesetPackUpdatePreview(await RulesetPacksService.validatePackUpdate(c.var.requestSession, id, body)),
        200,
      );
    },
  )
  .put(
    "/:id/pack",
    describeRoute({
      response: v1RulesetPackUpdate,
      status: 200,
      summary: "Atomically updates an existing ruleset in place from a portable ruleset pack",
    }),
    apiImportRateLimit,
    validate("param", idParam),
    validate("json", z.object({ pack: packBody })),
    async (c) => {
      const { id } = c.req.valid("param");
      const body = c.req.valid("json");
      const updated = await RulesetPacksService.updatePack(c.var.requestSession, id, body);
      const ruleset = await RulesetsService.getRuleset(c.var.requestSession, updated.ruleset.id);
      return c.json(V1.rulesetPackUpdate(updated, ruleset), 200);
    },
  );
