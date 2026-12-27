import { describe, expect, test } from "bun:test";

import { sql } from "drizzle-orm";

import { createPool, runTransaction } from "@/server/database/pool.ts";
import { readEnv } from "@/server/environment.ts";

describe("createPool", () => {
  test("survives a connection lost in the middle of a transaction, and opens another in its place", async () => {
    const pool = createPool({ connectionString: readEnv("DATABASE_URL"), max: 1 });
    const client = await pool.connect();
    await client.query("BEGIN");
    const ended = new Promise<void>((resolve) => client.once("end", resolve));
    await expect(client.query("SELECT pg_terminate_backend(pg_backend_pid())")).rejects.toThrow(
      "terminating connection",
    );
    await ended;
    client.release();
    const { rows } = await pool.query("SELECT 1 AS one");
    expect(rows).toEqual([{ one: 1 }]);
    await pool.end();
  });

  test("survives a connection lost while idle", async () => {
    const pool = createPool({ connectionString: readEnv("DATABASE_URL"), max: 2 });
    const idle = await pool.connect();
    const other = await pool.connect();
    const { rows } = await idle.query<{ pid: number }>("SELECT pg_backend_pid() AS pid");
    const ended = new Promise<void>((resolve) => idle.once("end", resolve));
    idle.release();
    await other.query("SELECT pg_terminate_backend($1)", [rows[0].pid]);
    await ended;
    expect(pool.totalCount).toBe(1);
    other.release();
    await pool.end();
  });
});

describe("runTransaction", () => {
  test("returns the callback's answer, and gives its connection back", async () => {
    const pool = createPool({ connectionString: readEnv("DATABASE_URL"), max: 1 });
    const answer = await runTransaction(pool, async (tx) => {
      await tx.execute(sql`SELECT 1`);
      return "answer";
    });
    expect(answer).toBe("answer");
    expect([pool.totalCount, pool.idleCount]).toEqual([1, 1]);
    await pool.end();
  });

  test("gives its connection back when the callback fails", async () => {
    const pool = createPool({ connectionString: readEnv("DATABASE_URL"), max: 1 });
    await expect(runTransaction(pool, () => Promise.reject(new Error("refused")))).rejects.toThrow("refused");
    expect([pool.totalCount, pool.idleCount]).toEqual([1, 1]);
    await pool.end();
  });

  test("closes its connection when the transaction can't start, leaving the pool room for another", async () => {
    const pool = createPool({ connectionString: readEnv("DATABASE_URL"), max: 1, query_timeout: 100 });
    // Busy past the timeout, so the transaction's `begin` waits behind it and times out
    pool.once("connect", (client) => {
      client.query("SELECT pg_sleep(1)").catch(() => {});
    });
    await expect(runTransaction(pool, () => Promise.resolve())).rejects.toThrow("begin");
    expect(pool.totalCount).toBe(0);
    await pool.end();
  });

  test("closes its connection when the rollback gets no answer, instead of handing on an open transaction", async () => {
    const pool = createPool({ connectionString: readEnv("DATABASE_URL"), max: 1, query_timeout: 100 });
    // Still running when its timeout passes, then the rollback's, which waits behind it
    const stalled = runTransaction(pool, (tx) => tx.execute(sql`SELECT pg_sleep(1)`));
    await expect(stalled).rejects.toThrow("rollback");
    expect(pool.totalCount).toBe(0);
    await pool.end();
  });
});
