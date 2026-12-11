import { describe, expect, test } from "bun:test";

import { db, runReads, withTransaction } from "@/server/database/index.ts";
import { Rulesets } from "@/server/repositories/index.ts";

describe("runReads", () => {
  test("executes independent reads against the shared pool", async () => {
    const [system, empty] = await runReads(db, [
      () => Rulesets.findMany(db, { system: true }),
      () => Rulesets.findMany(db, { ids: [] }),
    ]);
    expect(system.length).toBeGreaterThan(0);
    expect(empty).toEqual([]);
  });

  test("serializes reads strictly in order when given a transaction handle", async () => {
    const order: string[] = [];
    const results = await withTransaction(async (tx) =>
      runReads(tx, [
        async () => {
          order.push("start-1");
          const rows = await Rulesets.findMany(tx, { system: true });
          order.push("end-1");
          return rows.length;
        },
        async () => {
          order.push("start-2");
          const rows = await Rulesets.findMany(tx, { system: true });
          order.push("end-2");
          return rows.length;
        },
      ]),
    );
    expect(order).toEqual(["start-1", "end-1", "start-2", "end-2"]);
    expect(results[0]).toBeGreaterThan(0);
    expect(results[1]).toBe(results[0]);
  });
});
