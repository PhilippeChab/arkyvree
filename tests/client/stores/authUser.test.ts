import { describe, expect, test } from "bun:test";

import { readAuthUser } from "@/client/src/stores/authUser.ts";

describe("A user as storage held it", () => {
  test("is read back field by field, an unknown field left out and a missing one none", () => {
    expect(readAuthUser({ id: "u1", emailAddress: "a@b.c", username: "Ann", passwordDigest: "x" })).toEqual({
      id: "u1",
      emailAddress: "a@b.c",
      username: "Ann",
      pendingEmailAddress: null,
      onboardingCompletedAt: null,
      isAdmin: false,
      signedInBy: null,
    });
    expect(readAuthUser({ id: "u1", emailAddress: "a@b.c", isAdmin: true })?.isAdmin).toBe(true);
    const signedInBy = { id: "u2", emailAddress: "admin@b.c", username: null };
    expect(readAuthUser({ id: "u1", emailAddress: "a@b.c", signedInBy })?.signedInBy).toEqual(signedInBy);
    expect(readAuthUser({ id: "u1", emailAddress: "a@b.c", signedInBy: "u2" })?.signedInBy).toBeNull();
    expect(readAuthUser({ id: "u1", emailAddress: "a@b.c", isAdmin: "yes" })?.isAdmin).toBe(false);
  });

  test("is none when it isn't one: no id, no email address, or not an object", () => {
    expect(readAuthUser({ emailAddress: "a@b.c" })).toBeNull();
    expect(readAuthUser({ id: "u1", emailAddress: 3 })).toBeNull();
    expect(readAuthUser("u1")).toBeNull();
    expect(readAuthUser(null)).toBeNull();
  });
});
