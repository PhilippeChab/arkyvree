import { Hono } from "hono";
import { z } from "zod";

import { sessionMiddleware, validate } from "@/server/middlewares/index.ts";
import { findInviteeSuggestions } from "@/server/services/invites/index.ts";

export default new Hono()
  .use(sessionMiddleware)
  // The people an invite suggests to the session: those it knows, but those in the record it's to already
  .get(
    "/",
    validate(
      "query",
      z.object({
        campaignId: z.string().uuid().optional(),
        characterId: z.string().uuid().optional(),
        rulesetId: z.string().uuid().optional(),
        search: z.string().max(254).optional(),
      }),
    ),
    async (c) => {
      const { search, ...excluding } = c.req.valid("query");
      return c.json(await findInviteeSuggestions(c.var.requestSession, search, excluding), 200);
    },
  );
