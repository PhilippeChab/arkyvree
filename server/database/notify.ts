import { sql } from "drizzle-orm";

import type { Db } from "@/drizzle/database.ts";

/** The Postgres channel that relays ruleset cache invalidations across web instances. */
export const RULESET_INVALIDATION_CHANNEL = "ruleset_invalidation";

/** Sends `payload` on a Postgres channel, to every process listening on it (`LISTEN`). */
export async function notifyChannel(db: Db, channel: string, payload: string) {
  await db.execute(sql`SELECT pg_notify(${channel}, ${payload})`);
}
