import { Hono } from "hono";
import { z } from "zod";

import { type SessionContext, validate } from "@/server/middlewares/index.ts";
import { idParam, rulesetName } from "@/server/routers/api/validation.ts";
import { RulesetPacksService } from "@/server/services/rulesets/packs/index.ts";

import { packBody } from "./validation.ts";

/** Portable ruleset pack endpoints: export (`GET /:id/pack`), dry-run preview, and atomic import. */
export default new Hono<SessionContext>()
  .get("/:id/pack", validate("param", idParam), async (c) => {
    const { id } = c.req.valid("param");
    return c.json(await RulesetPacksService.getPack(c.var.requestSession, id), 200);
  })
  .post(
    "/packs/import",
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
      return c.json(await RulesetPacksService.importPack(c.var.requestSession, body), 201);
    },
  )
  .post(
    "/packs/preview",
    validate("json", z.object({ baseRulesetId: z.string().uuid().optional(), pack: packBody })),
    async (c) => {
      const body = c.req.valid("json");
      return c.json(await RulesetPacksService.validatePack(c.var.requestSession, body), 200);
    },
  );
