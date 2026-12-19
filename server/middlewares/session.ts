import { type Context } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { createMiddleware } from "hono/factory";
import { z } from "zod";

import { db } from "@/server/database/index.ts";
import { isServedOverHttps } from "@/server/environment.ts";
import { ForbiddenError, UnauthorizedError } from "@/server/errors/index.ts";
import { SESSION_TTL_SECONDS, Sessions, Users } from "@/server/repositories/index.ts";
import type { SessionRow, User } from "@/shared/relations.ts";

export interface SessionContext {
  Variables: {
    requestSession: SessionRow;
    /** The admin who signed in as the request's user (Sign In As), when one did: the session's `signedInBySessionId`'s */
    requestSignedInBy: User | undefined;
    requestUser: User;
  };
}

const SESSION_CONTEXT_KEY = "requestSession";
const SIGNED_IN_BY_CONTEXT_KEY = "requestSignedInBy";
const USER_CONTEXT_KEY = "requestUser";

/**
 * Refuses a change to the account's sign-in or settings (its email, password, linked accounts, API keys, connected
 * apps, deletion) from an admin's session as it (Sign In As): what would outlast that hour-long session, or take the
 * account from its owner, stays the owner's. Each such route takes it, its reads none.
 */
export const ownSessionWrites = createMiddleware<SessionContext>(async (c, next) => {
  if (c.var.requestSession.signedInBySessionId)
    throw new ForbiddenError("Signed in as this account, you can't change its sign-in or its account settings");

  await next();
});

export const SESSION_COOKIE_NAME = "session-id";

/**
 * The admin who opened a session as another account (`signedInBySessionId`, their own session): their session still
 * live and they still an admin who can act. Undefined when the session is the user's own; refused once that admin's
 * session has ended (signed out, expired, deactivated) or they're no longer an admin, which ends the session opened
 * from it too.
 */
async function findSigningInAdmin(session: SessionRow) {
  if (!session.signedInBySessionId) return undefined;

  const adminSession = await Sessions.findOne(db, { id: session.signedInBySessionId });
  if (!adminSession || new Date(adminSession.expiresAt) < new Date()) throw new UnauthorizedError("Session expired");
  const admin = await Users.findOne(db, { id: adminSession.userId });
  if (!admin?.isAdmin || admin.deactivatedAt || !admin.emailVerifiedAt) throw new UnauthorizedError("Invalid session");

  return admin;
}

export function deleteSessionCookie(c: Context) {
  deleteCookie(c, SESSION_COOKIE_NAME);
}

/**
 * The session id a request's cookie holds: none when it holds none, or holds what isn't a session's id (a session's is a
 * UUID), which no session matches.
 */
export function getSessionCookie(c: Context): string | undefined {
  const id = z.string().uuid().safeParse(getCookie(c, SESSION_COOKIE_NAME));
  return id.success ? id.data : undefined;
}

export function setSessionCookie(c: Context, sessionId: string) {
  setCookie(c, SESSION_COOKIE_NAME, sessionId, {
    httpOnly: true,
    secure: isServedOverHttps(),
    sameSite: "Strict",
    path: "/",
    maxAge: SESSION_TTL_SECONDS,
  });
}

/**
 * The session a request's cookie (`sessionId`, `getSessionCookie`'s) signs in, its user, and the admin who signed in as
 * them, if one did (`findSigningInAdmin`): refused when there's none, when the session has expired, when an admin
 * deactivated its account, or when the admin's own session behind it has ended. What every signed-in request takes; a
 * route that also serves a signed-out visitor (the websocket) takes `findSignedIn`.
 */
export async function findRequestSession(
  sessionId: string | undefined,
): Promise<{ session: SessionRow; signedInBy: User | undefined; user: User }> {
  if (!sessionId) throw new UnauthorizedError("Invalid session");

  const session = await Sessions.findOne(db, { id: sessionId });
  if (!session) throw new UnauthorizedError("Invalid session");
  if (new Date(session.expiresAt) < new Date()) throw new UnauthorizedError("Session expired");

  // An account an admin deactivated signs in nowhere, its sessions ended with it
  const user = await Users.findOne(db, { id: session.userId });
  if (!user || user.deactivatedAt) throw new UnauthorizedError("Invalid session");

  return { session, signedInBy: await findSigningInAdmin(session), user };
}

/** `findRequestSession`'s answer, or null where it refuses: for a route that also serves a signed-out visitor. */
export async function findSignedIn(sessionId: string | undefined) {
  return await findRequestSession(sessionId).catch((error: unknown) => {
    if (error instanceof UnauthorizedError) return null;
    throw error;
  });
}

export default createMiddleware<SessionContext>(async (c, next) => {
  const { session, signedInBy, user } = await findRequestSession(getSessionCookie(c));

  c.set(SESSION_CONTEXT_KEY, session);
  c.set(SIGNED_IN_BY_CONTEXT_KEY, signedInBy);
  c.set(USER_CONTEXT_KEY, user);

  await next();
});
