import type { Client as PgClient } from "pg";

/**
 * Closes a Postgres client whose connection is lost (the VM slept, a heartbeat went unanswered), without waiting for
 * it: its listeners go, so its end doesn't start another reconnect. Its socket can still time out minutes later, and an
 * `error` event nobody listens for stops the process, so one listener stays to ignore it.
 */
export function closeLostClient(client: PgClient): void {
  client.removeAllListeners();
  client.on("error", () => {});
  client.end().catch(() => {});
}
