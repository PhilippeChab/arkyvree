import { Hono } from "hono";
import { upgradeWebSocket } from "hono/bun";

import { isProduction, readEnv } from "@/server/environment.ts";
import { findSignedIn, getSessionCookie } from "@/server/middlewares/index.ts";
import { BUILD_ID, Connections } from "@/server/websockets/index.ts";

/** Whether a browser's WebSocket upgrade `Origin` is allowed: missing origins (non-browser clients) pass, others must match the app. */
function isAllowedWsOrigin(originHeader: string | undefined, requestUrl: string): boolean {
  if (!originHeader) return true;
  if (!isProduction()) return originHeader === "http://localhost:5173" || originHeader === new URL(requestUrl).origin;
  const appUrl = readEnv("APP_URL");
  return Boolean(appUrl && URL.canParse(appUrl) && originHeader === new URL(appUrl).origin);
}

export default new Hono().get(
  "/ws",
  async (c, next) => {
    if (!isAllowedWsOrigin(c.req.header("origin"), c.req.url)) return c.text("Forbidden", 403);
    return await next();
  },
  upgradeWebSocket((c) => {
    let userId: string | null = null;

    return {
      async onOpen(_event, ws) {
        // The session a request takes, refused as a request's is
        const signedIn = await findSignedIn(getSessionCookie(c));
        if (!signedIn) {
          ws.close(4001, "Unauthorized");
          return;
        }

        userId = signedIn.user.id;
        Connections.add(userId, ws);
        ws.send(JSON.stringify({ type: "app:version", version: BUILD_ID }));
      },
      onMessage(event, ws) {
        if (event.data === "ping") ws.send("pong");
      },
      onClose(_event, ws) {
        if (userId) Connections.remove(userId, ws);
      },
    };
  }),
);
