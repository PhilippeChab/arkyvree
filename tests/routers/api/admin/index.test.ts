import { expect, test } from "bun:test";

import { SEED_USER_ID } from "@/scripts/db/seeds/users.ts";
import {
  api,
  createSignedInUser,
  expectOk,
  expectStatus,
  guestApi,
  sessionIdFrom,
  signedInApi,
} from "@/tests/support/api.ts";
import { apiAs } from "@/tests/support/clients.ts";
import { NIL_UUID, uniqueId } from "@/tests/support/seed.ts";
import { createTestUser } from "@/tests/support/users.ts";

/** A response, as `expectStatus` reads it. */
interface Answered {
  clone(): { text(): Promise<string> };
  status: number;
}

/** Every admin route, as `client` sends it, about an account (`id`): each sent when it's called, one at a time. */
function adminRoutes(client: typeof api, id: string): (() => Promise<Answered>)[] {
  const admin = client.api.admin;
  const param = { id };
  return [
    () => admin.accounts.$get({ query: {} }),
    () => admin.settings.$get(),
    () => admin.accounts[":id"]["sign-in-as"].$post({ param }),
    () => admin.accounts[":id"]["verify-email"].$post({ param }),
    () => admin.accounts[":id"].admin.$put({ param, json: { isAdmin: true } }),
    () => admin.accounts[":id"].deactivated.$put({ param, json: { deactivated: true } }),
    () => admin.settings.$put({ json: { signUpPolicy: "Closed" } }),
    () => admin["invite-links"].$get({ query: {} }),
    () => admin["invite-links"].$post({ json: { expiresInDays: 7 } }),
    () => admin["invite-links"][":id"].revoke.$post({ param }),
  ];
}

/** A client signed in as `id` by the admin `client` (Sign In As), through the session its answer's cookie holds. */
async function signInAs(client: typeof api, id: string) {
  const response = await client.api.admin.accounts[":id"]["sign-in-as"].$post({ param: { id } });
  await expectOk(response);
  return apiAs(sessionIdFrom(response));
}

test("an account that isn't an admin is refused on every admin route, and a guest asked to sign in", async () => {
  const { user } = await createTestUser("target");
  const { api: member } = await createSignedInUser("member");
  for (const send of adminRoutes(member, user.id)) await expectStatus(send(), 403);
  for (const send of adminRoutes(guestApi, user.id)) await expectStatus(send(), 401);
  // An id no row has, an invite link's among them: refused alike, so a member learns nothing of what exists
  for (const send of adminRoutes(member, NIL_UUID)) await expectStatus(send(), 403);
});

test("an admin makes an invite link, lists it and revokes it; a visitor reads what its token lets them do", async () => {
  const link = await expectOk(api.api.admin["invite-links"].$post({ json: { expiresInDays: 30 } }));
  expect(link.token).toStartWith("arki_");
  await expectStatus(api.api.admin["invite-links"].$post({ json: { expiresInDays: 2 as 1 } }), 400);

  const { items } = await expectOk(api.api.admin["invite-links"].$get({ query: {} }));
  expect(items.map((item) => item.id)).toEqual([link.id]);
  expect(await expectOk(guestApi.auth["invite-links"].state.$post({ json: { token: link.token } }))).toEqual({
    state: "Valid",
  });

  await expectOk(api.api.admin["invite-links"][":id"].revoke.$post({ param: { id: link.id } }));
  expect(await expectOk(guestApi.auth["invite-links"].state.$post({ json: { token: link.token } }))).toEqual({
    state: "Revoked",
  });
});

test("a visitor signs up with an invite link while the instance takes invites alone", async () => {
  await expectOk(api.api.admin.settings.$put({ json: { signUpPolicy: "Invite Only" } }));
  const link = await expectOk(api.api.admin["invite-links"].$post({ json: { expiresInDays: 1 } }));
  const emailAddress = `link-${uniqueId()}@example.com`;
  const body = { emailAddress, password: "password1234", passwordConfirmation: "password1234" };
  await expectStatus(guestApi.auth["sign-up"].$post({ json: { ...body, emailAddress: `x${emailAddress}` } }), 403);
  await expectStatus(guestApi.auth["sign-up"].$post({ json: { ...body, inviteToken: link.token } }), 201);
});

test("an admin runs the instance: its accounts and its sign-up setting", async () => {
  const { user } = await createTestUser("target");
  const { items } = await expectOk(api.api.admin.accounts.$get({ query: { search: user.emailAddress } }));
  expect(items.map((account) => account.id)).toEqual([user.id]);

  const param = { id: user.id };
  expect((await expectOk(api.api.admin.accounts[":id"].admin.$put({ param, json: { isAdmin: true } }))).isAdmin).toBe(
    true,
  );
  const deactivated = await expectOk(
    api.api.admin.accounts[":id"].deactivated.$put({ param, json: { deactivated: true } }),
  );
  expect(deactivated.deactivatedAt).not.toBeNull();
  expect(
    (await expectOk(api.api.admin.accounts[":id"]["verify-email"].$post({ param }))).emailVerifiedAt,
  ).not.toBeNull();
  await expectStatus(
    api.api.admin.accounts[":id"].deactivated.$put({ param: { id: SEED_USER_ID }, json: { deactivated: true } }),
    409,
  );

  expect(await expectOk(api.api.admin.settings.$put({ json: { signUpPolicy: "Invite Only" } }))).toEqual({
    signUpPolicy: "Invite Only",
  });
  expect(await expectOk(api.api.admin.settings.$get())).toEqual({ signUpPolicy: "Invite Only" });
});

test("a signed-out visitor reads who may sign up, which the sign-up page shows", async () => {
  expect(await expectOk(guestApi.auth["sign-up-policy"].$get())).toEqual({ hasAdmin: true, signUpPolicy: "Open" });
  await expectOk(api.api.admin.settings.$put({ json: { signUpPolicy: "Closed" } }));
  expect(await expectOk(guestApi.auth["sign-up-policy"].$get())).toEqual({ hasAdmin: true, signUpPolicy: "Closed" });
});

test("an admin signs in as an account, and goes back to their own session", async () => {
  const { user } = await createTestUser("target");
  const admin = await signedInApi();
  const asTarget = await signInAs(admin, user.id);

  const me = await expectOk(asTarget.auth.me.$get());
  expect(me.id).toBe(user.id);
  expect(me.signedInBy?.id).toBe(SEED_USER_ID);
  // The admin's own session is still theirs, which no admin signed in as
  expect((await expectOk(admin.auth.me.$get())).signedInBy).toBeNull();
  await expectStatus(admin.auth["back-to-own-account"].$post(), 409);

  const response = await asTarget.auth["back-to-own-account"].$post();
  const own = await expectOk(response);
  expect(own.id).toBe(SEED_USER_ID);
  expect(own.signedInBy).toBeNull();
  expect((await expectOk(apiAs(sessionIdFrom(response)).auth.me.$get())).id).toBe(SEED_USER_ID);
  await expectStatus(asTarget.auth.me.$get(), 401);
});

test("an admin signs in as neither themselves, another admin nor a deactivated account", async () => {
  const { user: otherAdmin } = await createTestUser("other-admin");
  const { user: deactivated } = await createTestUser("deactivated");
  await expectOk(api.api.admin.accounts[":id"].admin.$put({ param: { id: otherAdmin.id }, json: { isAdmin: true } }));
  await expectOk(
    api.api.admin.accounts[":id"].deactivated.$put({ param: { id: deactivated.id }, json: { deactivated: true } }),
  );

  for (const id of [SEED_USER_ID, otherAdmin.id, deactivated.id])
    await expectStatus(api.api.admin.accounts[":id"]["sign-in-as"].$post({ param: { id } }), 409);
  await expectStatus(api.api.admin.accounts[":id"]["sign-in-as"].$post({ param: { id: NIL_UUID } }), 404);
});

test("a session signed in as an account ends with the admin's, and signing out of it ends both", async () => {
  const { user } = await createTestUser("target");
  const admin = await signedInApi();
  const asTarget = await signInAs(admin, user.id);
  await expectOk(admin.auth["sign-out"].$post());
  await expectStatus(asTarget.auth.me.$get(), 401);

  const nextAdmin = await signedInApi();
  const nextAsTarget = await signInAs(nextAdmin, user.id);
  // Signed in as an account, the admin can't run the instance: the account isn't an admin
  await expectStatus(nextAsTarget.api.admin.accounts.$get({ query: {} }), 403);
  await expectOk(nextAsTarget.auth["sign-out"].$post());
  await expectStatus(nextAdmin.auth.me.$get(), 401);
});

test("a session signed in as an account ends once its admin is no longer one", async () => {
  const { user } = await createTestUser("target");
  const { user: otherAdmin, api: otherAdminApi } = await createSignedInUser("other-admin");
  const param = { id: otherAdmin.id };
  await expectOk(api.api.admin.accounts[":id"]["verify-email"].$post({ param }));
  await expectOk(api.api.admin.accounts[":id"].admin.$put({ param, json: { isAdmin: true } }));
  const asTarget = await signInAs(otherAdminApi, user.id);
  await expectOk(asTarget.auth.me.$get());

  await expectOk(api.api.admin.accounts[":id"].admin.$put({ param, json: { isAdmin: false } }));
  await expectStatus(asTarget.auth.me.$get(), 401);
});

test("signed in as an account, an admin changes none of its sign-in or account settings, and reads them", async () => {
  const { user } = await createTestUser("target");
  const asTarget = await signInAs(await signedInApi(), user.id);

  await expectStatus(asTarget.auth["api-keys"].$post({ json: { name: "Lasting", expiresInDays: null } }), 403);
  await expectStatus(asTarget.auth["delete-account"].$post({ json: {} }), 403);
  await expectStatus(asTarget.auth["link-google"].$post({ json: { idToken: "token" } }), 403);
  await expectOk(asTarget.auth["api-keys"].$get());
  await expectOk(asTarget.auth["linked-accounts"].$get());
});
