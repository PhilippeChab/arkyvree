import { Hono } from "hono";

import activities from "./activities/index.ts";
import admin from "./admin/index.ts";
import attachments from "./attachments/index.ts";
import campaigns from "./campaigns/index.ts";
import characters from "./characters/index.tsx";
import dashboard from "./dashboard/index.ts";
import exports from "./exports/index.ts";
import invitees from "./invitees/index.ts";
import notifications from "./notifications/index.ts";
import rules from "./rules/index.ts";
import rulesets from "./rulesets/index.ts";
import shared from "./shared/index.ts";

export default new Hono()
  // Mount API routes with proper chaining for type safety
  .route("/shared", shared)
  .route("/activities", activities)
  .route("/admin", admin)
  .route("/attachments", attachments)
  .route("/characters", characters)
  .route("/dashboard", dashboard)
  .route("/exports", exports)
  .route("/invitees", invitees)
  .route("/notifications", notifications)
  .route("/rules", rules)
  .route("/rulesets", rulesets)
  .route("/campaigns", campaigns);
