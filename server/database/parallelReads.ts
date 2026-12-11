import type { Db } from "@/drizzle/database.ts";

import { db } from "./connection.ts";

type ReadResults<T extends readonly (() => Promise<unknown>)[]> = {
  [K in keyof T]: Awaited<ReturnType<T[K]>>;
};

/**
 * Runs independent read queries concurrently when given the shared pool (`db`), and sequentially when given a
 * transaction handle (`tx`), whose single Postgres connection executes one query at a time.
 */
export async function runReads<const T extends readonly (() => Promise<unknown>)[]>(
  database: Db,
  reads: T,
): Promise<ReadResults<T>> {
  if (database === db) return (await Promise.all(reads.map((read) => read()))) as ReadResults<T>;
  const results: unknown[] = [];
  for (const read of reads) results.push(await read());
  return results as ReadResults<T>;
}
