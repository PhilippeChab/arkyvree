import { describe, expect, test } from "bun:test";

import { application } from "@/server/routers/application.ts";
import staticRouter from "@/server/routers/static.ts";

describe("static router", () => {
  test("refuses path traversal attempts across all static file routes", async () => {
    for (const path of [
      "/%2e%2e%2fREADME.md",
      "/%2e%2e%2fpackage.json",
      "/assets/%2e%2e%2f%2e%2e%2fREADME.md",
      "/public/%2e%2e%2fREADME.md",
      "/%2e%2e%2f%00README.md",
      "/%ZZ.md",
    ]) {
      const response = await staticRouter.request(path);
      expect(response.status).toBe(404);
    }
  });

  test("emits a strict Content-Security-Policy without unsafe-inline scripts on application routes", async () => {
    const response = await application.request("/health");
    const csp = response.headers.get("Content-Security-Policy");
    expect(csp).toBeTruthy();
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("script-src 'self'");
    expect(csp).not.toContain("script-src 'self' 'unsafe-inline'");
    expect(csp).toContain("frame-ancestors 'none'");
  });
});
