import { and, count, eq, type InferInsertModel, isNotNull, isNull, ne, sql } from "drizzle-orm";

import type { Db } from "@/drizzle/database.ts";
import {
  campaignsInCampaign,
  charactersInCharacter,
  contributorsInCharacter,
  contributorsInRules,
  inviteLinksInAccount,
  invitesInCampaign,
  playersInCampaign,
  rulesetsInRules,
  usersInAccount,
} from "@/drizzle/schema.ts";
import { include } from "@/lib/mixins.ts";
import { hashPassword } from "@/server/password.ts";
import BaseRepository, { Visibility } from "@/server/repositories/BaseRepository.ts";
import { Paginates, type Pagination } from "@/server/repositories/concerns/Paginates.ts";
import { Searches } from "@/server/repositories/concerns/Searches.ts";

import { toDeletedAddress } from "./deletedAddress.ts";

/** The record an invite is to, its kind's key alone: whom it needn't suggest, being in it already. */
export interface InviteeRecord {
  campaignId?: string;
  characterId?: string;
  rulesetId?: string;
}

/**
 * What the instance's admins see of an account in its list: never its password's digest. When it signed up through an
 * invite link, that link's creation (`inviteLinkCreatedAt`), which names it on the admin page.
 */
const LISTED_COLUMNS = {
  inviteLinkCreatedAt: inviteLinksInAccount.createdAt,
  createdAt: usersInAccount.createdAt,
  deactivatedAt: usersInAccount.deactivatedAt,
  emailAddress: usersInAccount.emailAddress,
  emailVerifiedAt: usersInAccount.emailVerifiedAt,
  id: usersInAccount.id,
  isAdmin: usersInAccount.isAdmin,
  username: usersInAccount.username,
};

class UsersRepository extends include(BaseRepository<typeof usersInAccount>, Paginates, Searches) {
  constructor() {
    super(usersInAccount);
  }

  /** The live campaigns a user holds a live seat in (`findKnownTo`). */
  private campaignsOf(userId: string) {
    return sql`SELECT mine.campaign_id FROM ${playersInCampaign} AS mine
      JOIN ${campaignsInCampaign} AS shared ON shared.id = mine.campaign_id AND shared.deleted_at IS NULL
      WHERE mine.user_id = ${userId} AND mine.deleted_at IS NULL`;
  }

  /** The live characters a user owns or actively contributes to (`findKnownTo`). */
  private charactersOf(userId: string) {
    const characters = charactersInCharacter;
    return sql`SELECT ${characters.id} FROM ${characters} WHERE ${characters.deletedAt} IS NULL AND (
      ${characters.userId} = ${userId} OR ${characters.id} IN (SELECT ${contributorsInCharacter.characterId}
        FROM ${contributorsInCharacter}
        WHERE ${contributorsInCharacter.userId} = ${userId} AND ${contributorsInCharacter.status} = 'Active'))`;
  }

  /**
   * Who an invite to a record (`excluding`) needn't suggest, being in it already: its live seats' and pending invites'
   * users, a campaign's, its owner and its pending and active contributors, a ruleset's or a character's. None but of a
   * record the user is in themselves, so a suggestion says nothing of another's (`findKnownTo`).
   */
  private membersOf(userId: string, excluding: InviteeRecord) {
    const { campaignId, characterId, rulesetId } = excluding;
    if (campaignId) {
      return sql`SELECT seat.user_id FROM ${playersInCampaign} AS seat
          WHERE seat.campaign_id = ${campaignId} AND seat.deleted_at IS NULL AND seat.user_id IS NOT NULL
            AND ${campaignId} IN (${this.campaignsOf(userId)})
        UNION
        SELECT invite.user_id FROM ${invitesInCampaign} AS invite
          JOIN ${playersInCampaign} AS slot ON slot.id = invite.player_id AND slot.campaign_id = ${campaignId}
          WHERE invite.status = 'Pending' AND invite.deleted_at IS NULL AND invite.user_id IS NOT NULL
            AND ${campaignId} IN (${this.campaignsOf(userId)})`;
    }
    if (rulesetId) {
      return sql`SELECT ${rulesetsInRules.userId} FROM ${rulesetsInRules}
          WHERE ${rulesetsInRules.id} = ${rulesetId} AND ${rulesetId} IN (${this.rulesetsOf(userId)})
        UNION
        SELECT ${contributorsInRules.userId} FROM ${contributorsInRules}
          WHERE ${contributorsInRules.rulesetId} = ${rulesetId} AND ${contributorsInRules.status} IN ('Pending', 'Active')
            AND ${rulesetId} IN (${this.rulesetsOf(userId)})`;
    }
    if (characterId) {
      return sql`SELECT ${charactersInCharacter.userId} FROM ${charactersInCharacter}
          WHERE ${charactersInCharacter.id} = ${characterId} AND ${characterId} IN (${this.charactersOf(userId)})
        UNION
        SELECT ${contributorsInCharacter.userId} FROM ${contributorsInCharacter}
          WHERE ${contributorsInCharacter.characterId} = ${characterId}
            AND ${contributorsInCharacter.status} IN ('Pending', 'Active')
            AND ${characterId} IN (${this.charactersOf(userId)})`;
    }
    return undefined;
  }

  /** The live rulesets a user owns or actively contributes to (`findKnownTo`). */
  private rulesetsOf(userId: string) {
    const rulesets = rulesetsInRules;
    return sql`SELECT ${rulesets.id} FROM ${rulesets} WHERE ${rulesets.status} <> 'Archived' AND (
      ${rulesets.userId} = ${userId} OR ${rulesets.id} IN (SELECT ${contributorsInRules.rulesetId}
        FROM ${contributorsInRules}
        WHERE ${contributorsInRules.userId} = ${userId} AND ${contributorsInRules.status} = 'Active'))`;
  }

  /**
   * An account's deletion: its address and username are free at once, and nothing it held lets anyone in. All of it in
   * this one statement, as `update` leaves an archived row alone, without an error.
   */
  async archive(db: Db, where: { id: string }) {
    return await db
      .update(this.table)
      .set({
        deletedAt: new Date().toISOString(),
        emailAddress: toDeletedAddress(where.id),
        passwordDigest: null,
        pendingEmailAddress: null,
        updatedAt: new Date().toISOString(),
        username: null,
      })
      .where(and(eq(this.table.id, where.id), isNull(this.table.deletedAt)))
      .returning();
  }

  /**
   * The instance's admins who can act (`isAdmin`): their accounts neither deleted nor deactivated, and their email
   * verified, so they can sign in.
   */
  async count(db: Db, where: { isAdmin: true }) {
    const [row] = await db
      .select({ count: count() })
      .from(this.table)
      .where(
        and(
          eq(this.table.isAdmin, where.isAdmin),
          isNull(this.table.deletedAt),
          isNull(this.table.deactivatedAt),
          isNotNull(this.table.emailVerifiedAt),
        ),
      );
    return row?.count ?? 0;
  }

  async create(
    db: Db,
    values: {
      emailAddress: string;
      emailVerifiedAt?: string;
      /** The invite link it signed up with, if it came through one. */
      inviteLinkId?: string;
      isAdmin?: boolean;
      password?: string;
      username?: string;
    },
  ) {
    const passwordDigest = values.password ? await hashPassword(values.password) : undefined;

    return await db
      .insert(this.table)
      .values({
        emailAddress: values.emailAddress,
        ...(passwordDigest ? { passwordDigest } : {}),
        ...(values.emailVerifiedAt ? { emailVerifiedAt: values.emailVerifiedAt } : {}),
        ...(values.isAdmin ? { isAdmin: true } : {}),
        ...(values.inviteLinkId ? { inviteLinkId: values.inviteLinkId } : {}),
      })
      .returning();
  }

  /**
   * The accounts a user knows, whom an invite of theirs suggests: live ones who hold a live seat in a live campaign the
   * user holds one in, or own or actively contribute to a live ruleset or character the user owns or actively
   * contributes to; but the user, and those in the record the invite is to already (`excluding`, `membersOf`). Each its
   * id, username and address, by name (its username, else its address), those whose username or address holds
   * `search`, `limit` at most.
   */
  async findKnownTo(db: Db, where: { excluding?: InviteeRecord; limit: number; search?: string; userId: string }) {
    const { userId } = where;
    // Who shares something with the user, by the records they share: a live campaign, a ruleset, a character
    const known = sql`(
      SELECT other.user_id FROM ${playersInCampaign} AS other
        WHERE other.deleted_at IS NULL AND other.campaign_id IN (${this.campaignsOf(userId)})
      UNION
      SELECT ${rulesetsInRules.userId} FROM ${rulesetsInRules} WHERE ${rulesetsInRules.id} IN (${this.rulesetsOf(userId)})
      UNION
      SELECT ${contributorsInRules.userId} FROM ${contributorsInRules}
        WHERE ${contributorsInRules.status} = 'Active' AND ${contributorsInRules.rulesetId} IN (${this.rulesetsOf(userId)})
      UNION
      SELECT ${charactersInCharacter.userId} FROM ${charactersInCharacter}
        WHERE ${charactersInCharacter.id} IN (${this.charactersOf(userId)})
      UNION
      SELECT ${contributorsInCharacter.userId} FROM ${contributorsInCharacter}
        WHERE ${contributorsInCharacter.status} = 'Active'
          AND ${contributorsInCharacter.characterId} IN (${this.charactersOf(userId)})
    )`;
    const members = where.excluding && this.membersOf(userId, where.excluding);
    return await db
      .select({ emailAddress: this.table.emailAddress, id: this.table.id, username: this.table.username })
      .from(this.table)
      .where(
        and(
          isNull(this.table.deletedAt),
          isNull(this.table.deactivatedAt),
          ne(this.table.id, userId),
          sql`${this.table.id} IN ${known}`,
          members &&
            sql`${this.table.id} NOT IN (SELECT member.user_id FROM (${members}) AS member WHERE member.user_id IS NOT NULL)`,
          this.search(where.search, [this.table.username, this.table.emailAddress]) || undefined,
        ),
      )
      .orderBy(this.orderBy(sql`coalesce(${this.table.username}, ${this.table.emailAddress})`, "asc"))
      .limit(where.limit);
  }

  async findOne(
    db: Db,
    where: { id: string } | { emailAddress: string } | { username: string },
    visibility: Visibility = Visibility.UnarchivedOnly,
  ) {
    return await db.query.usersInAccount.findFirst({
      where: this.branchWhere(
        [
          "id" in where && eq(this.table.id, where.id),
          "emailAddress" in where && eq(this.table.emailAddress, where.emailAddress),
          "username" in where && eq(this.table.username, where.username),
        ],
        [this.visibility(visibility)],
      ),
    });
  }

  /**
   * The instance's accounts, as its admins list them (`LISTED_COLUMNS`), the newest first: their deleted ones aside,
   * those whose address or username holds `search`.
   */
  async findPage(db: Db, where: { search?: string }, pagination: Pagination) {
    return await this.withPagination(pagination, async ({ limit, offset }) =>
      db
        .select(LISTED_COLUMNS)
        .from(this.table)
        .leftJoin(inviteLinksInAccount, eq(inviteLinksInAccount.id, this.table.inviteLinkId))
        .where(
          and(
            isNull(this.table.deletedAt),
            this.search(where.search, [this.table.emailAddress, this.table.username]) || undefined,
          ),
        )
        .orderBy(...this.pageOrder(this.orderBy(this.table.createdAt, "desc")))
        .limit(limit)
        .offset(offset),
    );
  }

  async update(db: Db, values: Partial<InferInsertModel<typeof usersInAccount>>, where: { id: string }) {
    return await db
      .update(this.table)
      .set({ ...values, updatedAt: new Date().toISOString() })
      .where(and(eq(this.table.id, where.id), isNull(this.table.deletedAt)))
      .returning();
  }
}

export default UsersRepository;
