import { describe, expect, test } from "bun:test";

import { eq } from "drizzle-orm";

import { emailVerificationsInAccount, passwordResetsInAccount, usersInAccount } from "@/drizzle/schema.ts";
import { db, withTransaction } from "@/server/database/index.ts";
import {
  BadRequestError,
  ConflictError,
  EmailNotVerifiedError,
  InternalError,
  UnauthorizedError,
  UnprocessableEntityError,
} from "@/server/errors/index.ts";
import { Visibility } from "@/server/repositories/BaseRepository.ts";
import {
  Characters,
  EmailVerifications,
  Invites,
  OauthAccounts,
  PasswordResets,
  Players,
  Rulesets,
  Sessions,
  Users,
} from "@/server/repositories/index.ts";
import { AccountService } from "@/server/services/authentication/account/index.ts";
import { withSignedInRefusal, withTakenRefusal } from "@/server/services/authentication/accounts.ts";
import { ApiKeysService } from "@/server/services/authentication/apiKeys/index.ts";
import { AuthenticationService, signInAsGoogleAccount } from "@/server/services/authentication/index.ts";
import { LinkedAccountsService, linkGoogleAccountTo } from "@/server/services/authentication/linkedAccounts/index.ts";
import type { SessionRow } from "@/shared/relations.ts";
import { expectRefusedWith } from "@/tests/support/api.ts";
import { createTestCampaign, inviteToSlot } from "@/tests/support/campaigns.ts";
import { createTestCharacter } from "@/tests/support/dnd3.5/characters.ts";
import { createTestRuleset } from "@/tests/support/rulesets.ts";
import { NIL_UUID, uniqueId } from "@/tests/support/seed.ts";
import { createTestUser, findVerificationCode, makeSession } from "@/tests/support/users.ts";

const missingSession: SessionRow = {
  id: NIL_UUID,
  userId: NIL_UUID,
  createdAt: "",
  updatedAt: "",
  deletedAt: null,
  expiresAt: "",
  signedInBySessionId: null,
};

function ago(ms: number) {
  return new Date(Date.now() - ms).toISOString();
}

function credentials() {
  const suffix = uniqueId();
  return {
    emailAddress: `test-${suffix}@example.com`,
    password: `password-${suffix}`,
  };
}

function googleAccount(email = `google-${uniqueId()}@example.com`) {
  return { sub: `google-${uniqueId()}`, email };
}

/** A user without a password, as Google sign-up makes them. */
async function createPasswordlessUser() {
  const [user] = await Users.create(db, {
    username: `oauth-${uniqueId()}`,
    emailAddress: `oauth-${uniqueId()}@example.com`,
    emailVerifiedAt: new Date().toISOString(),
  });
  return { user, session: makeSession(user.id) };
}

/** A new verified user, signed in. */
async function signUpAndVerify(account = credentials()) {
  const { user } = await AuthenticationService.signUp(account.emailAddress, account.password);
  await Users.update(db, { emailVerifiedAt: new Date().toISOString() }, { id: user.id });
  const signedIn = await AuthenticationService.signIn(account.emailAddress, account.password);
  return { ...signedIn, account };
}

describe("AuthenticationService", () => {
  describe("signing up", () => {
    test("makes an unverified user with an Argon2 hash, sends an 8-character code and signs nobody in", async () => {
      const account = credentials();
      const result = await AuthenticationService.signUp(account.emailAddress, account.password);
      expect("session" in result).toBe(false);
      expect(result.user).toMatchObject({ emailAddress: account.emailAddress, emailVerifiedAt: null });
      expect(result.user.passwordDigest).toStartWith("$argon2");

      const verification = (await EmailVerifications.findOne(db, { userId: result.user.id }))!;
      expect(verification.code).toHaveLength(8);
      expect(new Date(verification.expiresAt).getTime()).toBeGreaterThan(Date.now());
    });
  });

  describe("verifying the email", () => {
    test("signs the user in with the code sent, once", async () => {
      const account = credentials();
      const { user } = await AuthenticationService.signUp(account.emailAddress, account.password);
      const code = await findVerificationCode(user.id);
      expect(await AuthenticationService.verifyEmail(account.emailAddress, code)).toMatchObject({
        session: { userId: user.id },
        user: { id: user.id },
      });
      await expect(AuthenticationService.verifyEmail(account.emailAddress, code)).rejects.toThrow(BadRequestError);
    });

    test("refuses a wrong or expired code", async () => {
      const account = credentials();
      const { user } = await AuthenticationService.signUp(account.emailAddress, account.password);
      await expect(AuthenticationService.verifyEmail(account.emailAddress, "000000")).rejects.toEqual(
        new UnauthorizedError("Invalid email or code"),
      );

      const verification = (await EmailVerifications.findOne(db, { userId: user.id }))!;
      await db
        .update(emailVerificationsInAccount)
        .set({ expiresAt: ago(1000) })
        .where(eq(emailVerificationsInAccount.id, verification.id));
      await expect(AuthenticationService.verifyEmail(account.emailAddress, verification.code)).rejects.toEqual(
        new UnauthorizedError("Verification code expired"),
      );
    });

    test("resends a new code once the old one is five minutes old, and tells nothing about unknown or verified emails", async () => {
      const account = credentials();
      const { user } = await AuthenticationService.signUp(account.emailAddress, account.password);
      const old = (await EmailVerifications.findOne(db, { userId: user.id }))!;
      // Too soon: answered as any other resend, and the code stays.
      expect(await AuthenticationService.resendVerification(account.emailAddress)).toEqual({ success: true });
      expect((await EmailVerifications.findOne(db, { userId: user.id }))!.id).toBe(old.id);

      await db
        .update(emailVerificationsInAccount)
        .set({ createdAt: ago(6 * 60 * 1000) })
        .where(eq(emailVerificationsInAccount.id, old.id));

      await AuthenticationService.resendVerification(account.emailAddress);
      const fresh = (await EmailVerifications.findOne(db, { userId: user.id }))!;
      expect(fresh.id).not.toBe(old.id);
      expect(fresh.code).toHaveLength(8);
      expect(await EmailVerifications.findOne(db, { id: old.id })).toBeUndefined();

      expect(await AuthenticationService.resendVerification("nonexistent@example.com")).toEqual({
        success: true,
      });
      expect(await AuthenticationService.resendVerification((await signUpAndVerify()).account.emailAddress)).toEqual({
        success: true,
      });
    });

    test("claims the invites sent to the address before the account existed, as signing in does", async () => {
      const { user: gm, session: gmSession } = await createTestUser();
      const invite = async (email: string) => {
        const { campaign } = await createTestCampaign(gm.id);
        const [slot] = await Players.create(db, { campaignId: campaign.id, role: "Player Character" });
        return inviteToSlot(gmSession, slot, email);
      };
      const account = credentials();
      const invites = [await invite(account.emailAddress), await invite(account.emailAddress)];
      expect(invites.map((i) => i.userId)).toEqual([null, null]);

      const { user } = await AuthenticationService.signUp(account.emailAddress, account.password);
      await AuthenticationService.verifyEmail(account.emailAddress, await findVerificationCode(user.id));
      for (const { id } of invites) expect(await Invites.findOne(db, { id })).toMatchObject({ userId: user.id });

      // Signing in claims those sent later.
      const later = await invite(account.emailAddress);
      await AuthenticationService.signIn(account.emailAddress, account.password);
      expect(await Invites.findOne(db, { id: later.id })).toMatchObject({ userId: user.id });
    });
  });

  describe("signing in", () => {
    test("opens a new week-long session each time", async () => {
      const { session: first, user, account } = await signUpAndVerify();
      const before = Date.now();
      const second = await AuthenticationService.signIn(account.emailAddress, account.password);
      const after = Date.now();

      expect(second.user).toMatchObject({ id: user.id, emailAddress: account.emailAddress });
      expect(second.session.id).not.toBe(first.id);
      const week = 7 * 24 * 60 * 60 * 1000;
      const expiresAt = new Date(second.session.expiresAt).getTime();
      expect(expiresAt).toBeGreaterThanOrEqual(before + week);
      expect(expiresAt).toBeLessThanOrEqual(after + week);
    });

    test("refuses an unknown email, a wrong password and an unverified email", async () => {
      const { account } = await signUpAndVerify();
      const invalid = new UnauthorizedError("Invalid email or password");
      await expect(AuthenticationService.signIn("nonexistent@example.com", "password1234")).rejects.toEqual(invalid);
      await expect(AuthenticationService.signIn(account.emailAddress, "wrong-password")).rejects.toEqual(invalid);

      const unverified = credentials();
      await AuthenticationService.signUp(unverified.emailAddress, unverified.password);
      await expect(AuthenticationService.signIn(unverified.emailAddress, unverified.password)).rejects.toEqual(
        new EmailNotVerifiedError(),
      );
    });

    test("rehashes a legacy SHA-256 password with Argon2", async () => {
      const { user, account } = await signUpAndVerify();
      const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(account.password));
      await Users.update(
        db,
        {
          passwordDigest: Array.from(new Uint8Array(digest))
            .map((b) => b.toString(16).padStart(2, "0"))
            .join(""),
        },
        { id: user.id },
      );

      // A wrong password against it is refused, and leaves it as it is
      await expect(AuthenticationService.signIn(account.emailAddress, "wrong-password")).rejects.toThrow(
        UnauthorizedError,
      );
      expect((await Users.findOne(db, { id: user.id }))!.passwordDigest).not.toStartWith("$argon2");

      await AuthenticationService.signIn(account.emailAddress, account.password);
      expect((await Users.findOne(db, { id: user.id }))!.passwordDigest).toStartWith("$argon2");
    });
  });

  test("signs out, ending the session, and refuses a session that doesn't exist, as its account's writes do", async () => {
    const { session } = await signUpAndVerify();
    await AuthenticationService.signOut(session);
    expect(await Sessions.findOne(db, { id: session.id })).toBeUndefined();
    await expect(AuthenticationService.signOut(missingSession)).rejects.toEqual(
      new UnauthorizedError("Invalid session"),
    );
  });

  test("reads the signed-in user without the password digest", async () => {
    const { session, user, account } = await signUpAndVerify();
    const me = await AuthenticationService.getCurrentUser(session);
    expect(me).toMatchObject({ id: user.id, emailAddress: account.emailAddress, createdAt: expect.any(String) });
    expect("passwordDigest" in me).toBe(false);
    await expect(AuthenticationService.getCurrentUser(missingSession)).rejects.toEqual(
      new InternalError("User not found"),
    );
  });

  describe("the profile", () => {
    test("renames the user, and holds a new email until its code comes back", async () => {
      const { session, user, account } = await signUpAndVerify();
      const renamed = await AccountService.updateProfile(session, "newusername", undefined);
      expect(renamed).toMatchObject({
        username: "newusername",
        emailAddress: account.emailAddress,
        pendingEmailAddress: null,
      });
      expect("passwordDigest" in renamed).toBe(false);

      const newEmail = `new-${account.emailAddress}`;
      expect(await AccountService.updateProfile(session, undefined, newEmail)).toMatchObject({
        emailAddress: account.emailAddress,
        pendingEmailAddress: newEmail,
      });
      expect(await AccountService.verifyEmailChange(session, await findVerificationCode(user.id))).toMatchObject({
        emailAddress: newEmail,
        pendingEmailAddress: null,
      });
    });

    test("sends a new email a code of its own at once, archiving the last one's", async () => {
      const { session, user, account } = await signUpAndVerify();
      await AccountService.updateProfile(session, undefined, `first-${account.emailAddress}`);
      const first = (await EmailVerifications.findOne(db, { userId: user.id }))!;

      const second = `second-${account.emailAddress}`;
      await AccountService.updateProfile(session, undefined, second);
      const code = await findVerificationCode(user.id);
      expect(code).not.toBe(first.code);
      expect(await EmailVerifications.findOne(db, { id: first.id })).toBeUndefined();
      expect(await AccountService.verifyEmailChange(session, code)).toMatchObject({ emailAddress: second });
    });

    test("refuses an email or a username another account uses", async () => {
      const { account: taken } = await signUpAndVerify();
      const { session: first } = await signUpAndVerify();
      await AccountService.updateProfile(first, "uniqueusername", undefined);
      const { session } = await signUpAndVerify();
      await expect(AccountService.updateProfile(session, undefined, taken.emailAddress)).rejects.toThrow(ConflictError);
      await expect(AccountService.updateProfile(session, "uniqueusername", undefined)).rejects.toThrow(ConflictError);
    });

    test("takes an email or a username a deleted account gave up, as signing up does", async () => {
      const deleted = await signUpAndVerify();
      const username = `deleted-${uniqueId()}`;
      await AccountService.updateProfile(deleted.session, username, undefined);
      const { session, user } = await signUpAndVerify();
      const contested = `contested-${uniqueId()}@example.com`;
      await AccountService.updateProfile(session, undefined, contested);
      // The address the user is changing to goes to the other account, which is then deleted.
      await Users.update(db, { emailAddress: contested }, { id: deleted.user.id });
      await AccountService.deleteAccount(deleted.session, deleted.account.password);

      expect(await AccountService.updateProfile(session, username, undefined)).toMatchObject({ username });
      expect(await AccountService.verifyEmailChange(session, await findVerificationCode(user.id))).toMatchObject({
        emailAddress: contested,
      });
    });

    test("refuses an email or a username an archived row still holds, one the data fix hasn't reached", async () => {
      const deleted = await signUpAndVerify();
      const username = `deleted-${uniqueId()}`;
      await AccountService.updateProfile(deleted.session, username, undefined);
      const { session, user } = await signUpAndVerify();
      const contested = `contested-${uniqueId()}@example.com`;
      await AccountService.updateProfile(session, undefined, contested);
      // As a deletion left its row before it freed them
      await db
        .update(usersInAccount)
        .set({ deletedAt: new Date().toISOString(), emailAddress: contested })
        .where(eq(usersInAccount.id, deleted.user.id));

      const emailTaken = new ConflictError("Email address already in use");
      await expect(AccountService.updateProfile(session, username, undefined)).rejects.toEqual(
        new ConflictError("Username already in use"),
      );
      await expect(AccountService.updateProfile(session, undefined, contested)).rejects.toEqual(emailTaken);
      await expect(AccountService.verifyEmailChange(session, await findVerificationCode(user.id))).rejects.toEqual(
        emailTaken,
      );
      await expect(AuthenticationService.signUp(contested, deleted.account.password)).rejects.toEqual(emailTaken);
      await expect(signInAsGoogleAccount(googleAccount(contested))).rejects.toEqual(emailTaken);
    });

    test("answers a unique index's refusal as the check does, for a value another request claimed since", async () => {
      // Two requests that claim one value at once both pass the check: the second one's write meets the index.
      const { user } = await signUpAndVerify();
      const username = `claimed-${uniqueId()}`;
      await Users.update(db, { username }, { id: user.id });
      const other = await signUpAndVerify();

      await expect(
        withTransaction((tx) => withTakenRefusal(() => Users.create(tx, { emailAddress: user.emailAddress }))),
      ).rejects.toEqual(new ConflictError("Email address already in use"));
      await expect(
        withTransaction((tx) => withTakenRefusal(() => Users.update(tx, { username }, { id: other.user.id }))),
      ).rejects.toEqual(new ConflictError("Username already in use"));
      const unrelated = new InternalError("Could not create user");
      await expect(withTakenRefusal(() => Promise.reject(unrelated))).rejects.toBe(unrelated);
      expect((await Users.findOne(db, { id: other.user.id }))!.username).toBeNull();
    });

    test("refuses to confirm a new email with a wrong or expired code, without one pending, or once another account took it", async () => {
      const { session, user, account } = await signUpAndVerify();
      await expect(AccountService.verifyEmailChange(session, "123456")).rejects.toThrow(BadRequestError);

      const contested = `contested-${uniqueId()}@example.com`;
      await AccountService.updateProfile(session, undefined, contested);
      await expect(AccountService.verifyEmailChange(session, "000000")).rejects.toEqual(
        new UnprocessableEntityError("Invalid code"),
      );
      const verification = (await EmailVerifications.findOne(db, { userId: user.id }))!;

      const otherAccount = credentials();
      const other = await AuthenticationService.signUp(otherAccount.emailAddress, otherAccount.password);
      await Users.update(
        db,
        { emailAddress: contested, emailVerifiedAt: new Date().toISOString() },
        { id: other.user.id },
      );
      await expect(AccountService.verifyEmailChange(session, verification.code)).rejects.toThrow(ConflictError);

      await db
        .update(emailVerificationsInAccount)
        .set({ expiresAt: ago(1000) })
        .where(eq(emailVerificationsInAccount.id, verification.id));
      await expect(AccountService.verifyEmailChange(session, verification.code)).rejects.toEqual(
        new UnprocessableEntityError("Verification code expired"),
      );
      expect((await Users.findOne(db, { id: user.id }))!.emailAddress).toBe(account.emailAddress);
    });

    test("resends a pending email's code after five minutes, and cancels the change", async () => {
      const { session, user, account } = await signUpAndVerify();
      await expect(AccountService.resendEmailChange(session)).rejects.toEqual(
        new BadRequestError("No pending email change"),
      );
      await AccountService.updateProfile(session, undefined, `new-${account.emailAddress}`);
      await expect(AccountService.resendEmailChange(session)).rejects.toEqual(
        new BadRequestError("Please wait before requesting a new code"),
      );

      const old = (await EmailVerifications.findOne(db, { userId: user.id }))!;
      await db
        .update(emailVerificationsInAccount)
        .set({ createdAt: ago(6 * 60 * 1000) })
        .where(eq(emailVerificationsInAccount.id, old.id));
      expect(await AccountService.resendEmailChange(session)).toEqual({ success: true });
      expect((await EmailVerifications.findOne(db, { userId: user.id }))!.id).not.toBe(old.id);

      await AccountService.cancelEmailChange(session);
      expect(await Users.findOne(db, { id: user.id })).toMatchObject({ pendingEmailAddress: null });
    });
  });

  test("answers a signed-in request's refused check with a 422, so its session stays, and any other error as it is", async () => {
    const refused = withSignedInRefusal(() => Promise.reject(new UnauthorizedError("Invalid code")));
    await expect(refused).rejects.toEqual(new UnprocessableEntityError("Invalid code"));

    const unrelated = new InternalError("Unrelated");
    await expect(withSignedInRefusal(() => Promise.reject(unrelated))).rejects.toBe(unrelated);
  });

  describe("the password", () => {
    test("changes with the current one, signing out the user's other sessions and revoking their keys", async () => {
      const { session, account } = await signUpAndVerify();
      const [other] = await Sessions.create(db, { userId: session.userId });
      await ApiKeysService.createKey(session, "Agent", null);
      const change = (currentPassword: string, newPassword: string) =>
        AccountService.updatePassword(session, currentPassword, newPassword);

      await expect(change("wrongpassword", "newpassword1234")).rejects.toEqual(
        new UnprocessableEntityError("Current password is incorrect"),
      );
      await expect(change(account.password, account.password)).rejects.toThrow(BadRequestError);
      expect(await change(account.password, "newpassword1234")).toEqual({ success: true });

      expect(await Sessions.findOne(db, { id: other.id })).toBeUndefined();
      expect(await Sessions.findOne(db, { id: session.id })).toBeDefined();
      expect(await ApiKeysService.getKeys(session)).toEqual([]);
      expect((await AuthenticationService.signIn(account.emailAddress, "newpassword1234")).user.id).toBe(
        session.userId,
      );
    });

    test("is set once for an account without one", async () => {
      const { session } = await createPasswordlessUser();
      expect(await AccountService.setPassword(session, "firstpassword1")).toEqual({ success: true });
      await expect(AccountService.setPassword(session, "second12345")).rejects.toThrow(BadRequestError);
    });

    describe("forgotten", () => {
      test("sends a reset code, once every five minutes, and tells nothing about unknown emails", async () => {
        const { user, account } = await signUpAndVerify();
        expect(await AuthenticationService.forgotPassword(account.emailAddress)).toEqual({
          success: true,
        });
        const reset = (await PasswordResets.findOne(db, { userId: user.id }))!;
        expect(reset.code).toHaveLength(8);

        await AuthenticationService.forgotPassword(account.emailAddress);
        expect((await PasswordResets.findOne(db, { userId: user.id }))!.id).toBe(reset.id);
        expect(await AuthenticationService.forgotPassword("nonexistent@example.com")).toEqual({
          success: true,
        });

        await db
          .update(passwordResetsInAccount)
          .set({ createdAt: ago(6 * 60 * 1000) })
          .where(eq(passwordResetsInAccount.id, reset.id));
        await AuthenticationService.forgotPassword(account.emailAddress);
        expect((await PasswordResets.findOne(db, { userId: user.id }))!.id).not.toBe(reset.id);
        expect(await PasswordResets.findOne(db, { id: reset.id })).toBeUndefined();
      });

      test("is reset with the code, signing out every session of the user's and nobody else's, and revoking their keys", async () => {
        const { session, user, account } = await signUpAndVerify();
        const [second] = await Sessions.create(db, { userId: user.id });
        const { session: someoneElse } = await signUpAndVerify();
        await ApiKeysService.createKey(session, "Agent", null);
        await ApiKeysService.createKey(someoneElse, "Theirs", null);
        await AuthenticationService.forgotPassword(account.emailAddress);
        const reset = (await PasswordResets.findOne(db, { userId: user.id }))!;
        const resetWith = (code: string) =>
          AuthenticationService.resetPassword(account.emailAddress, code, "replacement1234");

        await expect(resetWith("000000")).rejects.toEqual(new UnauthorizedError("Invalid email or code"));
        expect(await resetWith(reset.code)).toEqual({ success: true });

        for (const { id } of [session, second]) expect(await Sessions.findOne(db, { id })).toBeUndefined();
        expect(await Sessions.findOne(db, { id: someoneElse.id })).toBeDefined();
        expect(await ApiKeysService.getKeys(session)).toEqual([]);
        expect(await ApiKeysService.getKeys(someoneElse)).toHaveLength(1);
        expect((await AuthenticationService.signIn(account.emailAddress, "replacement1234")).user.id).toBe(user.id);
      });

      test("refuses an expired code", async () => {
        const { user, account } = await signUpAndVerify();
        await AuthenticationService.forgotPassword(account.emailAddress);
        const reset = (await PasswordResets.findOne(db, { userId: user.id }))!;
        await db
          .update(passwordResetsInAccount)
          .set({ expiresAt: ago(1000) })
          .where(eq(passwordResetsInAccount.id, reset.id));
        await expect(
          AuthenticationService.resetPassword(account.emailAddress, reset.code, "newpassword1234"),
        ).rejects.toEqual(new UnauthorizedError("Reset code expired"));
      });
    });
  });

  test("refuses to unlink a provider that isn't linked", async () => {
    const { session } = await signUpAndVerify();
    await expect(LinkedAccountsService.unlinkOauthAccount(session, "google")).rejects.toThrow(BadRequestError);
    expect(await LinkedAccountsService.getLinkedAccounts(session)).toEqual([]);
  });

  // What follows Google verifying an ID token: the Google account's id (`sub`) and email
  describe("Google", () => {
    test("signs up a new user, verified, with the invites sent to their email, then signs them in as that user", async () => {
      const account = googleAccount();
      const { user: gm, session: gmSession } = await createTestUser("gm");
      const { campaign } = await createTestCampaign(gm.id);
      const [slot] = await Players.create(db, { campaignId: campaign.id, role: "Player Character" });
      const invite = await inviteToSlot(gmSession, slot, account.email);

      // Its email stored as every other is (`sanitizeEmail`): normalized, trimmed and lowercased
      const { user } = await signInAsGoogleAccount({ ...account, email: ` ${account.email.toUpperCase()} ` });
      expect(user).toMatchObject({
        emailAddress: account.email,
        hasPassword: false,
        emailVerifiedAt: expect.any(String),
      });
      expect((await Invites.findOne(db, { id: invite!.id }))!.userId).toBe(user.id);
      expect(await LinkedAccountsService.getLinkedAccounts(makeSession(user.id))).toMatchObject([
        { provider: "google" },
      ]);

      const again = await signInAsGoogleAccount(account);
      expect(again.user.id).toBe(user.id);
      expect(again.session.userId).toBe(user.id);
    });

    test("links the account with its email, verifies it, and ends a password set by someone who never proved it", async () => {
      const account = credentials();
      const { user } = await AuthenticationService.signUp(account.emailAddress, account.password);
      expect(user.emailVerifiedAt).toBeNull();

      // Matched as stored: the fullwidth "＠" normalizes to "@"
      const signedIn = await signInAsGoogleAccount(googleAccount(account.emailAddress.replace("@", "＠")));
      expect(signedIn.user).toMatchObject({ id: user.id, hasPassword: false, emailVerifiedAt: expect.any(String) });
      expect(await EmailVerifications.findOne(db, { userId: user.id })).toBeUndefined();
      expect(await LinkedAccountsService.getLinkedAccounts(makeSession(user.id))).toMatchObject([
        { provider: "google" },
      ]);
      expect((await Users.findOne(db, { id: user.id }))?.passwordDigest).toBeNull();
      await expect(AuthenticationService.signIn(account.emailAddress, account.password)).rejects.toThrow(
        UnauthorizedError,
      );
    });

    test("links a verified account with its email, keeping the password its owner proved it with", async () => {
      const { user, account } = await signUpAndVerify();

      const signedIn = await signInAsGoogleAccount(googleAccount(account.emailAddress));
      expect(signedIn.user).toMatchObject({ id: user.id, hasPassword: true });
      expect((await AuthenticationService.signIn(account.emailAddress, account.password)).user.id).toBe(user.id);
    });

    test("links an account to the signed-in user, once, and never to another user", async () => {
      const { session } = await signUpAndVerify();
      const { session: other } = await signUpAndVerify();
      const { sub } = googleAccount();
      expect(await linkGoogleAccountTo(session, sub)).toEqual({ success: true });
      // A 409, as the race its index refuses is (`withGoogleLinkRefusal`), and as a taken username or email is
      await expectRefusedWith(linkGoogleAccountTo(session, sub), 409);
      await expectRefusedWith(linkGoogleAccountTo(other, sub), 409);
      await expect(linkGoogleAccountTo(session, sub)).rejects.toThrow("already linked to your account");
      await expect(linkGoogleAccountTo(other, sub)).rejects.toThrow("already linked to another user");

      // Signing in with it is signing in as that user, whatever email Google gives now
      expect((await signInAsGoogleAccount({ sub, email: `renamed-${uniqueId()}@example.com` })).user.id).toBe(
        session.userId,
      );
    });

    test("unlinks an account from a user with a password, but not from one without", async () => {
      const { session } = await signUpAndVerify();
      await linkGoogleAccountTo(session, googleAccount().sub);
      expect(await LinkedAccountsService.unlinkOauthAccount(session, "google")).toEqual({
        success: true,
      });
      expect(await LinkedAccountsService.getLinkedAccounts(session)).toEqual([]);

      const { user } = await signInAsGoogleAccount(googleAccount());
      await expect(LinkedAccountsService.unlinkOauthAccount(makeSession(user.id), "google")).rejects.toThrow(
        "Set a password before unlinking",
      );
      expect(await LinkedAccountsService.getLinkedAccounts(makeSession(user.id))).toHaveLength(1);
    });
  });

  describe("deleting the account", () => {
    test("archives the user with their campaign seats and sessions, deletes their characters, and hands their rulesets to nobody", async () => {
      const { session, user, account } = await signUpAndVerify();
      const character = await createTestCharacter(user.id);
      const ruleset = await createTestRuleset(user.id, { private: false });
      await createTestCampaign(user.id);

      expect(await AccountService.deleteAccount(session, account.password)).toEqual({
        success: true,
      });

      expect(await Users.findOne(db, { id: user.id })).toBeUndefined();
      expect(await Characters.findOne(db, { id: character.id }, Visibility.All)).toBeUndefined();
      expect(await Players.findMany(db, { userId: user.id })).toEqual([]);
      expect(await Sessions.findOne(db, { id: session.id })).toBeUndefined();
      expect(await Rulesets.findOne(db, { id: ruleset.id })).toMatchObject({ userId: null });
      await expect(AuthenticationService.signIn(account.emailAddress, account.password)).rejects.toThrow(
        UnauthorizedError,
      );
    });

    test("asks for the password when there is one", async () => {
      const { session } = await signUpAndVerify();
      await expect(AccountService.deleteAccount(session, "wrong-password")).rejects.toThrow(UnprocessableEntityError);
      await expect(AccountService.deleteAccount(session, undefined)).rejects.toEqual(
        new BadRequestError("Password is required"),
      );

      const passwordless = await createPasswordlessUser();
      await OauthAccounts.create(db, {
        userId: passwordless.user.id,
        provider: "google",
        providerAccountId: `google-${uniqueId()}`,
      });
      expect(await AccountService.deleteAccount(passwordless.session, undefined)).toEqual({
        success: true,
      });
      expect(await Users.findOne(db, { id: passwordless.user.id })).toBeUndefined();
    });
  });
});
