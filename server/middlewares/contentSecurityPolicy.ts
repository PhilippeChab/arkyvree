import type { MiddlewareHandler } from "hono";

import { readEnv } from "@/server/environment.ts";

/** Builds the app's Content-Security-Policy from configured runtime integrations (Google Sign-In, S3, Sentry). */
function buildContentSecurityPolicy(): string {
  const google = Boolean(readEnv("GOOGLE_CLIENT_ID"));
  const s3Public = originOf(readEnv("S3_PUBLIC_URL"));
  const s3EndpointRaw = readEnv("S3_ENDPOINT");
  const s3Endpoint = originOf(s3EndpointRaw);
  const s3Wildcard =
    s3EndpointRaw && URL.canParse(s3EndpointRaw) ? `https://*.${new URL(s3EndpointRaw).host}` : undefined;
  const sentry = originOf(readEnv("SENTRY_CLIENT_DSN"));

  const connect = [
    "'self'",
    "ws:",
    "wss:",
    s3Endpoint,
    s3Wildcard,
    s3Public,
    sentry,
    ...(google ? ["https://accounts.google.com/gsi/"] : []),
  ].filter((entry): entry is string => Boolean(entry));
  const img = ["'self'", "data:", "blob:", s3Public, ...(google ? ["https://*.googleusercontent.com"] : [])].filter(
    (entry): entry is string => Boolean(entry),
  );
  const script = ["'self'", ...(google ? ["https://accounts.google.com/gsi/client"] : [])];
  const style = ["'self'", "'unsafe-inline'", ...(google ? ["https://accounts.google.com/gsi/style"] : [])];
  const frame = ["'self'", "blob:", ...(google ? ["https://accounts.google.com/gsi/"] : [])];

  return [
    "default-src 'self'",
    `script-src ${script.join(" ")}`,
    `style-src ${style.join(" ")}`,
    `img-src ${img.join(" ")}`,
    "font-src 'self' data:",
    `connect-src ${connect.join(" ")}`,
    `frame-src ${frame.join(" ")}`,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; ");
}

/** Parses an optional URL's origin, returning undefined when absent or malformed. */
function originOf(raw: string | undefined): string | undefined {
  if (!raw || !URL.canParse(raw)) return undefined;
  return new URL(raw).origin;
}

/**
 * Sets the default application Content-Security-Policy on responses outside `/files/*`, which manages its own
 * `sandbox` (and intentionally omits CSP on PDFs so browser viewers render them).
 */
export function setContentSecurityPolicy(): MiddlewareHandler {
  return async (c, next) => {
    await next();
    if (c.req.path.startsWith("/files/")) return;
    if (!c.res.headers.has("Content-Security-Policy"))
      c.res.headers.set("Content-Security-Policy", buildContentSecurityPolicy());
  };
}
