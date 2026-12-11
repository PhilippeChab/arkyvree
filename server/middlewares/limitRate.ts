import type { Context, Env } from "hono";
import { rateLimiter } from "hono-rate-limiter";
import { createMiddleware } from "hono/factory";

import { sanitizeEmail } from "@/server/emailAddress.ts";
import { isTest, readEnv } from "@/server/environment.ts";
import { InternalError, TooManyRequestsError } from "@/server/errors/index.ts";

import type { ApiKeyContext } from "./apiKey.ts";

type KeyGenerator = NonNullable<Parameters<typeof rateLimiter>[0]["keyGenerator"]>;

const noop = createMiddleware(async (_, next) => next());

/**
 * The requester's IP address, taken from the rightmost trusted proxy hop in `X-Forwarded-For` so a client prepending
 * spoofed addresses cannot bypass rate limits, falling back to `Fly-Client-IP` and `X-Real-IP`.
 */
function getClientIp(c: { req: { header: (name: string) => string | undefined } }) {
  const forwarded = c.req.header("x-forwarded-for");
  if (forwarded) {
    const entries = forwarded
      .split(",")
      .map((entry) => entry.trim())
      .filter(Boolean);
    if (entries.length > 0) {
      const parsed = Number(readEnv("TRUSTED_PROXY_HOPS"));
      const hops = Number.isInteger(parsed) && parsed > 0 ? parsed : 1;
      return entries[Math.max(0, entries.length - hops)];
    }
  }
  return c.req.header("fly-client-ip")?.trim() || c.req.header("x-real-ip")?.trim() || "unknown";
}

/**
 * At most `limit` requests per `windowMs` of those `keyGenerator` counts together; past it, `TooManyRequestsError`.
 * Its count answers in the `RateLimit-*` headers unless `headers` is false: a route's own limit within another's leaves
 * them to the outer one, whose count a client paces itself by. With `failedOnly`, a request that succeeds counts
 * nothing: one address's many users (an app's servers) aren't throttled together, while failures from it are.
 */
function limitBy<E extends Env>(
  {
    failedOnly = false,
    headers = true,
    windowMs,
    limit,
  }: { failedOnly?: boolean; headers?: boolean; limit: number; windowMs: number },
  keyGenerator: (c: Context<E>) => Promise<string> | string,
) {
  return rateLimiter<E>({
    windowMs,
    limit,
    skipSuccessfulRequests: failedOnly,
    standardHeaders: headers ? "draft-6" : false,
    keyGenerator,
    handler: () => {
      throw new TooManyRequestsError();
    },
  });
}

/** The requester's email address, for the routes that send one an email; other requests aren't counted together. */
async function emailKey(c: Parameters<KeyGenerator>[0]): Promise<string> {
  if (c.req.method !== "POST" && c.req.method !== "PUT") return `skip:${crypto.randomUUID()}`;

  try {
    const body = await c.req.json();
    if (body && typeof body.emailAddress === "string") return `email:${sanitizeEmail(body.emailAddress)}`;
  } catch {
    // no JSON body
  }

  return `skip:${crypto.randomUUID()}`;
}

/**
 * At most `limit` requests per `windowMs` from each client IP, or `per` email address; past it,
 * `TooManyRequestsError`. Off in the tests, whose requests share an IP.
 */
export function limitRate(
  { per = "ip", ...options }: { failedOnly?: boolean; limit: number; per?: "email" | "ip"; windowMs: number },
  enabled = !isTest(),
) {
  if (!enabled) return noop;
  return limitBy(options, per === "email" ? emailKey : getClientIp);
}

/**
 * At most `limit` requests per `windowMs` of each user, whatever API keys of theirs ask: the user the public API's
 * sign-in (`apiKey.ts`) found, which runs before. Past it, `TooManyRequestsError`. Off in the tests.
 */
export function limitRatePerUser(options: { headers?: boolean; limit: number; windowMs: number }, enabled = !isTest()) {
  if (!enabled) return noop;
  return limitBy<ApiKeyContext>(options, (c) => {
    // The sign-in sets it: a limit on a route without it is the code's mistake, which the tests' disabled limits miss
    const session = c.var.requestSession;
    if (!session) throw new InternalError("A per-user rate limit runs after the API key's sign-in");
    return `user:${session.userId}`;
  });
}
