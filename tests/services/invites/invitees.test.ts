import { describe, expect, test } from "bun:test";

import { db } from "@/server/database/index.ts";
import { Campaigns, Characters, Contributors, Players, Rulesets, Users } from "@/server/repositories/index.ts";
import { findInviteeSuggestions } from "@/server/services/invites/index.ts";
import type { User } from "@/shared/relations.ts";
import { createTestCampaign } from "@/tests/support/campaigns.ts";
import { addCharacterContributor, addRulesetContributor } from "@/tests/support/contributors.ts";
import { createCharacterAs } from "@/tests/support/dnd3.5/characters.ts";
import { createTestRuleset } from "@/tests/support/rulesets.ts";
import { createTestUser } from "@/tests/support/users.ts";

/** Suggestions in the order they're answered: by username, else address. */
function byName(users: Pick<User, "emailAddress" | "id" | "username">[]) {
  return users
    .map(suggested)
    .toSorted((a, b) => (a.username ?? a.emailAddress).localeCompare(b.username ?? b.emailAddress));
}

/** A suggestion as the service answers it: its id, username and address. */
function suggested({ emailAddress, id, username }: Pick<User, "emailAddress" | "id" | "username">) {
  return { emailAddress, id, username };
}

/**
 * The user, and everyone around them: those they share a live campaign, ruleset or character with, and those they
 * don't (`strangers`), each what makes them one or the other.
 */
async function createAcquaintances() {
  const { user: me, session } = await createNamedUser("me");

  // A player of their live campaign, one with no username, named by their address
  const { campaign } = await createTestCampaign(me.id);
  const { user: player } = await createNamedUser("player");
  await Players.create(db, { campaignId: campaign.id, role: "Player Character", userId: player.id });
  const { user: unnamed } = await createTestUser("unnamed");
  await Players.create(db, { campaignId: campaign.id, role: "Player Character", userId: unnamed.id });

  // Their ruleset's contributor; the owner and another contributor of a ruleset they contribute to
  const ruleset = await createTestRuleset(me.id);
  const { user: builder } = await createNamedUser("builder");
  await addRulesetContributor(ruleset.id, builder, me.id);
  const { user: author } = await createNamedUser("author");
  const theirs = await createTestRuleset(author.id);
  await addRulesetContributor(theirs.id, me, author.id);
  const { user: coauthor } = await createNamedUser("coauthor");
  await addRulesetContributor(theirs.id, coauthor, author.id);

  // The owner of a character they contribute to
  const { user: owner, session: ownerSession } = await createNamedUser("owner");
  await addCharacterContributor((await createCharacterAs(ownerSession)).id, me, owner.id);

  // Nobody else
  const { user: stranger } = await createNamedUser("stranger");
  // Invited, not answered: to their ruleset; and they to another's
  const { user: pending } = await createNamedUser("pending");
  await Contributors.create(db, {
    email: pending.emailAddress,
    invitedBy: me.id,
    rulesetId: ruleset.id,
    userId: pending.id,
  });
  const { user: inviter } = await createNamedUser("inviter");
  const invitedTo = await createTestRuleset(inviter.id);
  await Contributors.create(db, {
    email: me.emailAddress,
    invitedBy: inviter.id,
    rulesetId: invitedTo.id,
    userId: me.id,
  });
  // Shared only by what's archived: a campaign, a ruleset, a character
  const { campaign: archivedCampaign } = await createTestCampaign(me.id);
  const { user: former } = await createNamedUser("former");
  await Players.create(db, { campaignId: archivedCampaign.id, role: "Player Character", userId: former.id });
  await Campaigns.archive(db, { id: archivedCampaign.id });
  const { user: retired } = await createNamedUser("retired");
  const retiredRuleset = await createTestRuleset(retired.id);
  await addRulesetContributor(retiredRuleset.id, me, retired.id);
  await Rulesets.archive(db, { id: retiredRuleset.id });
  const { user: shelved, session: shelvedSession } = await createNamedUser("shelved");
  const shelvedCharacter = await createCharacterAs(shelvedSession);
  await addCharacterContributor(shelvedCharacter.id, me, shelved.id);
  await Characters.archive(db, { id: shelvedCharacter.id });
  // A player of their campaign whose account is deactivated
  const { user: deactivated } = await createNamedUser("deactivated");
  await Players.create(db, { campaignId: campaign.id, role: "Player Character", userId: deactivated.id });
  await Users.update(db, { deactivatedAt: new Date().toISOString() }, { id: deactivated.id });

  return {
    campaign,
    known: { author, builder, coauthor, owner, player, unnamed },
    me,
    ruleset,
    session,
    strangers: { deactivated, former, inviter, pending, retired, shelved, stranger },
  };
}

/** A user with a username, as one who chose it reads: `Users.create` leaves a new account without one. */
async function createNamedUser(prefix: string) {
  const { session, user } = await createTestUser(prefix);
  const [named] = await Users.update(db, { username: user.emailAddress.split("@")[0] }, { id: user.id });
  return { session, user: named! };
}

describe("findInviteeSuggestions", () => {
  test("suggests whom the user shares a live campaign, ruleset or character with, by name, else address", async () => {
    const { known, session } = await createAcquaintances();
    expect(await findInviteeSuggestions(session)).toEqual(byName(Object.values(known)));
  });

  test("narrows them by a part of their username or address", async () => {
    const { known, session } = await createAcquaintances();
    expect(await findInviteeSuggestions(session, known.player.username!.toUpperCase())).toEqual(byName([known.player]));
    expect(await findInviteeSuggestions(session, known.unnamed.emailAddress)).toEqual(byName([known.unnamed]));
  });

  test("leaves out who's in the record the invite is to, a record the user is in alone", async () => {
    const { campaign, known, ruleset, session } = await createAcquaintances();
    const { author, builder, coauthor, owner, player, unnamed } = known;
    expect(await findInviteeSuggestions(session, undefined, { campaignId: campaign.id })).toEqual(
      byName([author, builder, coauthor, owner]),
    );
    expect(await findInviteeSuggestions(session, undefined, { rulesetId: ruleset.id })).toEqual(
      byName([author, coauthor, owner, player, unnamed]),
    );

    // A campaign they aren't in says nothing of who plays in it
    const { campaign: elsewhere } = await createTestCampaign(author.id);
    await Players.create(db, { campaignId: elsewhere.id, role: "Player Character", userId: player.id });
    expect(await findInviteeSuggestions(session, undefined, { campaignId: elsewhere.id })).toEqual(
      byName(Object.values(known)),
    );
  });
});
