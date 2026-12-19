import { expect, test } from "bun:test";

import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";

import { BusyError, ConflictError, toErrorResponse } from "@/server/errors/index.ts";

import { thrownBy } from "./errors.ts";

/** A check that refuses with `error`. */
function refusingWith(error: Error) {
  return () => {
    throw error;
  };
}

// A refusal's test holds its class and its words only while Bun's `toEqual` reads them. CI runs the latest Bun, so an
// upgrade that reads less fails here, not silently in every one of them.
test("toEqual takes the same error, and neither a subclass with its words nor its class with other words", async () => {
  const refusal = new ConflictError("No");
  expect(new ConflictError("No")).toEqual(refusal);
  expect(thrownBy(refusingWith(new ConflictError("No")))).toEqual(refusal);
  await expect(Promise.reject(new ConflictError("No"))).rejects.toEqual(refusal);

  // A `BusyError` is a `ConflictError` of the same status and cause: its `name` alone tells them apart
  for (const other of [new BusyError("No"), new ConflictError("Never")]) {
    expect(other).not.toEqual(refusal);
    expect(thrownBy(refusingWith(other))).not.toEqual(refusal);
    await expect(Promise.reject(other)).rejects.not.toEqual(refusal);
  }

  // A check that answers fails, rather than compare nothing
  expect(() => thrownBy(() => true)).toThrow("Expected the call to throw");
});

test("toErrorResponse preserves HTTPException status codes instead of mapping every refusal to 403", async () => {
  const app = new Hono()
    .get("/forbidden", () => {
      throw new HTTPException(403, { message: "Blocked" });
    })
    .get("/too-large", () => {
      throw new HTTPException(413, { message: "Payload too large" });
    })
    .onError(toErrorResponse);

  const forbidden = await app.request("/forbidden");
  expect(forbidden.status).toBe(403);
  expect(await forbidden.json()).toEqual({ error: "Forbidden", cause: "forbidden", message: "Forbidden" });

  const tooLarge = await app.request("/too-large");
  expect(tooLarge.status).toBe(413);
  expect(await tooLarge.json()).toEqual({
    error: "HTTPException",
    cause: "http_413",
    message: "Payload too large",
  });
});
