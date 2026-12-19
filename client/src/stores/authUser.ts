import type { InferResponseType } from "hono/client";

import type { rpc } from "@/client/src/services/rpc.ts";
import { isRecord } from "@/shared/isRecord.ts";

type MeResponse = InferResponseType<typeof rpc.auth.me.$get, 200>;

export type AuthUser = Pick<
  MeResponse,
  "id" | "emailAddress" | "username" | "pendingEmailAddress" | "onboardingCompletedAt" | "isAdmin" | "signedInBy"
>;

/** A user as a response carries it: `/auth/me`'s, or a sign-in's, which no admin signed in as (no `signedInBy`). */
export type AuthUserResponse = Omit<AuthUser, "signedInBy"> & Partial<Pick<AuthUser, "signedInBy">>;

/** The admin who signed in as the user (Sign In As), as storage held them: their id and address, or none. */
function readSignedInBy(value: unknown): AuthUser["signedInBy"] {
  if (!isRecord(value) || typeof value.id !== "string" || typeof value.emailAddress !== "string") return null;
  return { id: value.id, emailAddress: value.emailAddress, username: textOrNull(value.username) };
}

/** A text field as storage held it: its text, or none. */
function textOrNull(value: unknown) {
  return typeof value === "string" ? value : null;
}

/** A user as storage held it, when it's one: the fields the store keeps, each of its type; anything else is none. */
export function readAuthUser(value: unknown): AuthUser | null {
  if (!isRecord(value) || typeof value.id !== "string" || typeof value.emailAddress !== "string") return null;
  return {
    id: value.id,
    emailAddress: value.emailAddress,
    username: textOrNull(value.username),
    pendingEmailAddress: textOrNull(value.pendingEmailAddress),
    onboardingCompletedAt: textOrNull(value.onboardingCompletedAt),
    isAdmin: value.isAdmin === true,
    signedInBy: readSignedInBy(value.signedInBy),
  };
}

/** The fields the store keeps (and persists) from a user response, whatever else it carries. */
export function toAuthUser({
  id,
  emailAddress,
  username,
  pendingEmailAddress,
  onboardingCompletedAt,
  isAdmin,
  signedInBy = null,
}: AuthUserResponse): AuthUser {
  return {
    id,
    emailAddress,
    username,
    pendingEmailAddress,
    onboardingCompletedAt,
    isAdmin,
    signedInBy,
  };
}
