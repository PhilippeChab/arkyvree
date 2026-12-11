import { describe, expect, test } from "bun:test";

import { Hono, type MiddlewareHandler } from "hono";

import { toJson } from "@/server/errors/index.ts";
import type { ApiKeyContext } from "@/server/middlewares/apiKey.ts";
import { limitRate, limitRatePerUser } from "@/server/middlewares/limitRate.ts";
import { expectStatus } from "@/tests/support/api.ts";

function asUser(userId: string, ip = "10.0.0.1") {
  return from(ip, { headers: { "x-user": userId } });
}

/** An app behind `limiter`, answering errors as the application does. */
function behind(limiter: MiddlewareHandler) {
  return new Hono()
    .use(limiter)
    .all("/", (c) => c.text("ok"))
    .onError((err, c) => {
      const [error, code] = toJson(err);
      return c.json(error, code);
    });
}

function from(ip: string, init: RequestInit = {}) {
  return { ...init, headers: { ...init.headers, "x-forwarded-for": ip } };
}

function limitedPerEmail() {
  return behind(limitRate({ windowMs: 60_000, limit: 1, per: "email" }, true));
}

function limitedPerIp() {
  return behind(limitRate({ windowMs: 60_000, limit: 2 }, true));
}

/** An app behind the per-user limit, its requests' user the `x-user` header's, as the public API's sign-in sets it. */
function limitedPerUser() {
  return new Hono<ApiKeyContext>()
    .use(async (c, next) => {
      c.set("requestSession", { userId: c.req.header("x-user") ?? "" });
      await next();
    })
    .use(limitRatePerUser({ windowMs: 60_000, limit: 1 }, true))
    .all("/", (c) => c.text("ok"))
    .onError((err, c) => {
      const [error, code] = toJson(err);
      return c.json(error, code);
    });
}

function withEmail(emailAddress: unknown) {
  return {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ emailAddress }),
  };
}

describe("limitRate", () => {
  test("is off in the tests, whose requests share an IP", async () => {
    const app = behind(limitRate({ windowMs: 60_000, limit: 1 }));
    for (let i = 0; i < 3; i++) expect((await app.request("/", from("10.0.0.1"))).status).toBe(200);
  });

  describe("per IP", () => {
    test("refuses a client past its limit, with a 429, and counts each client apart", async () => {
      const app = limitedPerIp();
      const first = await app.request("/", from("10.0.0.1"));
      expect(first.status).toBe(200);
      expect(first.headers.get("RateLimit-Limit")).toBe("2");
      expect((await app.request("/", from("10.0.0.1"))).status).toBe(200);

      const refused = await app.request("/", from("10.0.0.1"));
      await expectStatus(refused, 429);
      expect(await refused.json()).toMatchObject({ cause: "tooManyRequests" });
      expect((await app.request("/", from("10.0.0.2"))).status).toBe(200);
    });

    test("takes the rightmost trusted proxy hop so spoofed leading X-Forwarded-For entries cannot bypass limits", async () => {
      const app = limitedPerIp();
      await app.request("/", from("1.2.3.4, 10.0.0.3"));
      await app.request("/", from("5.6.7.8, 10.0.0.3"));
      await expectStatus(app.request("/", from("9.9.9.9, 10.0.0.3")), 429);

      await app.request("/", { headers: { "fly-client-ip": "10.0.0.6" } });
      await app.request("/", { headers: { "fly-client-ip": "10.0.0.6" } });
      await expectStatus(app.request("/", { headers: { "fly-client-ip": "10.0.0.6" } }), 429);

      await app.request("/", { headers: { "x-real-ip": "10.0.0.4" } });
      await app.request("/", { headers: { "x-real-ip": "10.0.0.4" } });
      await expectStatus(app.request("/", { headers: { "x-real-ip": "10.0.0.4" } }), 429);
      expect((await app.request("/", { headers: { "x-real-ip": "10.0.0.5" } })).status).toBe(200);
    });

    test("honors TRUSTED_PROXY_HOPS when multiple proxies (e.g. Cloudflare + Fly) sit in front of the app", async () => {
      const previous = process.env.TRUSTED_PROXY_HOPS;
      process.env.TRUSTED_PROXY_HOPS = "2";
      try {
        const app = limitedPerIp();
        await app.request("/", from("1.1.1.1, 10.0.0.9, 172.68.0.1"));
        await app.request("/", from("2.2.2.2, 10.0.0.9, 172.68.0.2"));
        await expectStatus(app.request("/", from("3.3.3.3, 10.0.0.9, 172.68.0.3")), 429);
        expect((await app.request("/", from("3.3.3.3, 10.0.0.10, 172.68.0.3"))).status).toBe(200);
      } finally {
        if (previous === undefined) delete process.env.TRUSTED_PROXY_HOPS;
        else process.env.TRUSTED_PROXY_HOPS = previous;
      }
    });
  });

  describe("per email address", () => {
    test("refuses an address past its limit, whatever its case, and counts each address apart", async () => {
      const app = limitedPerEmail();
      expect((await app.request("/", withEmail("Ada@example.com"))).status).toBe(200);
      await expectStatus(app.request("/", withEmail("ada@EXAMPLE.com")), 429);
      expect((await app.request("/", withEmail("grace@example.com"))).status).toBe(200);
    });

    test("doesn't count reads, nor requests without an address", async () => {
      const app = limitedPerEmail();
      for (let i = 0; i < 2; i++) {
        expect((await app.request("/")).status).toBe(200);
        expect((await app.request("/", { method: "PUT", body: "not json" })).status).toBe(200);
        expect((await app.request("/", withEmail(42))).status).toBe(200);
      }
    });
  });

  describe("per user", () => {
    test("refuses a user past their limit from any address and with any key, and counts each user apart", async () => {
      const app = limitedPerUser();
      expect((await app.request("/", asUser("ada", "10.0.0.1"))).status).toBe(200);
      await expectStatus(app.request("/", asUser("ada", "10.0.0.2")), 429);
      expect((await app.request("/", asUser("grace", "10.0.0.1"))).status).toBe(200);
    });

    test("answers the outer limit's count in its headers, past a route's own limit within it", async () => {
      const app = new Hono<ApiKeyContext>()
        .use(async (c, next) => {
          c.set("requestSession", { userId: "ada" });
          await next();
        })
        .use(limitRatePerUser({ windowMs: 60_000, limit: 120 }, true))
        .use(limitRatePerUser({ windowMs: 60_000, limit: 20, headers: false }, true))
        .all("/", (c) => c.text("ok"));
      const res = await app.request("/");
      expect([res.headers.get("ratelimit-limit"), res.headers.get("ratelimit-remaining")]).toEqual(["120", "119"]);
    });
  });
});
