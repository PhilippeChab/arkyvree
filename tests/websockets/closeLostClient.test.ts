import { describe, expect, test } from "bun:test";

import { Client } from "pg";

import { readEnv } from "@/server/environment.ts";
import { closeLostClient } from "@/server/websockets/closeLostClient.ts";

/** A client connected to the test database, as the broadcast listener's is. */
async function connectClient() {
  const client = new Client({ connectionString: readEnv("DATABASE_URL") });
  await client.connect();
  return client;
}

describe("closeLostClient", () => {
  test("ignores the socket's error that comes after it, which would stop the process unheard", async () => {
    const client = await connectClient();
    closeLostClient(client);
    expect(() => client.emit("error", new Error("read ETIMEDOUT"))).not.toThrow();
  });

  test("drops the client's own listeners, so its end starts no other reconnect", async () => {
    const client = await connectClient();
    let ends = 0;
    client.on("end", () => ends++);
    const closed = new Promise<void>((resolve) => {
      closeLostClient(client);
      client.once("end", resolve);
    });
    await closed;
    expect(ends).toBe(0);
  });
});
