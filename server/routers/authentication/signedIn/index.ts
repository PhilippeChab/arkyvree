import { Hono } from "hono";

import {
  authSessionRateLimit,
  deleteSessionCookie,
  sessionMiddleware,
  setSessionCookie,
} from "@/server/middlewares/index.ts";
import { AuthenticationService } from "@/server/services/authentication/index.ts";

import account from "./account/index.ts";
import apiKeys from "./apiKeys/index.ts";
import linkedAccounts from "./linkedAccounts/index.ts";
import oauth from "./oauth/index.ts";

/**
 * What a signed-in user does with their session and account: who they are, signing out, their email and password. An
 * admin signed in as another account (Sign In As) goes back to their own.
 */
export default new Hono()
  .use(authSessionRateLimit)
  .use(sessionMiddleware)
  .route("/", account)
  .route("/", apiKeys)
  .route("/", linkedAccounts)
  .route("/", oauth)
  .get("/me", async (c) =>
    c.json(await AuthenticationService.getCurrentUser(c.var.requestSession, c.var.requestSignedInBy), 200),
  )
  .post("/back-to-own-account", async (c) => {
    const { sessionId, user } = await AuthenticationService.signBackIn(c.var.requestSession, c.var.requestSignedInBy);
    setSessionCookie(c, sessionId);
    return c.json(user, 200);
  })
  .post("/sign-out", async (c) => {
    await AuthenticationService.signOut(c.var.requestSession);
    deleteSessionCookie(c);
    return c.json({ success: true }, 200);
  });
