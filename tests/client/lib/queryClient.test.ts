import { describe, expect, test } from "bun:test";

import { shouldRetryQuery } from "@/client/src/lib/queryClient.ts";
import { ApiError } from "@/client/src/services/ApiError.ts";

describe("shouldRetryQuery", () => {
  test("retries transient network and 5xx errors up to twice", () => {
    expect(shouldRetryQuery(0, new TypeError("Failed to fetch"))).toBe(true);
    expect(shouldRetryQuery(1, new TypeError("Failed to fetch"))).toBe(true);
    expect(shouldRetryQuery(2, new TypeError("Failed to fetch"))).toBe(false);

    expect(shouldRetryQuery(0, new ApiError("Server Error", 500, "InternalError"))).toBe(true);
    expect(shouldRetryQuery(1, new ApiError("Bad Gateway", 502, "BadGateway"))).toBe(true);
    expect(shouldRetryQuery(2, new ApiError("Service Unavailable", 503, "ServiceUnavailable"))).toBe(false);
  });

  test("never retries 4xx client errors", () => {
    for (const status of [400, 401, 403, 404, 409, 422, 429])
      expect(shouldRetryQuery(0, new ApiError("Client Error", status, "ClientError"))).toBe(false);
  });
});
