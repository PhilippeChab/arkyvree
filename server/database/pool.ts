/** The pools of connections to the database, and a transaction on one of their connections. */

import { drizzle } from "drizzle-orm/node-postgres";
import { Pool, type PoolConfig } from "pg";

import { SCHEMA_WITH_RELATIONS, type Transaction } from "@/drizzle/database.ts";
import QueryInstrumentation from "@/server/QueryInstrumentation.ts";

/**
 * A connection pool whose queries are timed (`QueryInstrumentation.instrument` patches pg's pool and client, once)
 * and whose clients' errors are logged instead of crashing the process, whether they're idle or running a transaction:
 * the pool itself only listens to the idle ones.
 */
export function createPool(config: PoolConfig) {
  QueryInstrumentation.instrument();
  const pool = new Pool(config);
  pool.on("connect", (client) => {
    client.on("error", (err) => {
      console.error("[db] Unexpected pool client error:", err.message);
    });
  });
  // An idle client's error, which its own listener above already logged: unheard here, it would crash the process
  pool.on("error", () => {});
  return pool;
}

/**
 * Runs `callback` in a transaction on one of `pool`'s clients, given back once the transaction ended. The client is
 * closed instead when the transaction can't start (drizzle's own transaction on a pool keeps that client, one fewer
 * for every query after it), or when its commit or rollback never got an answer: still open, it would take in the
 * client's next queries, and their commit would save what this one was told had failed.
 */
export async function runTransaction<T>(pool: Pool, callback: (tx: Transaction) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  let begun = false;
  try {
    return await drizzle(client, { schema: SCHEMA_WITH_RELATIONS }).transaction((tx) => {
      begun = true;
      return callback(tx);
    });
  } finally {
    client.release(!begun || client.getTransactionStatus() !== "I");
  }
}
