import { type Context, Hono } from "hono";

import { pingDatabase } from "@/server/database/index.ts";
import Shutdown from "@/server/Shutdown.ts";

/** Lightweight liveness probe for periodic Fly checks: zero DB queries so Neon compute isn't kept awake. */
function answerLiveness(c: Context) {
  if (Shutdown.isShuttingDown()) return c.json({ status: "shutting_down" }, 503);
  return c.json({ status: "ok" }, 200);
}

/** The app is up, not shutting down, and reaches the database. */
async function answerHealth(c: Context) {
  if (Shutdown.isShuttingDown()) return c.json({ status: "shutting_down" }, 503);
  try {
    await pingDatabase();
    return c.json({ status: "ok" }, 200);
  } catch {
    return c.json({ status: "unhealthy" }, 503);
  }
}

/** The probes: deep DB readiness (`/health`, ONCE's `/up`) and zero-DB liveness (`/live`). */
export default new Hono().get("/health", answerHealth).get("/live", answerLiveness).get("/up", answerHealth);
