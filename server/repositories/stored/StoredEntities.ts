import { and, count, eq, inArray, notInArray, or, type SQL, sql } from "drizzle-orm";
import type { PgInsertValue } from "drizzle-orm/pg-core";

import type { Db } from "@/drizzle/database.ts";
import {
  entitiesInRules,
  entityFieldsInRules,
  entityLinksInRules,
  entitySnapshotsInRules,
  rulesetsInRules,
} from "@/drizzle/schema.ts";
import {
  Engine,
  type EntityFilters,
  type EntityGroupMember,
  type EntityRecord,
  type EntityWrite,
  type FieldValue,
  type ShownTexts,
  type StoredEntity,
} from "@/engine/index.ts";
import { include } from "@/lib/mixins.ts";
import BaseRepository from "@/server/repositories/BaseRepository.ts";
import { GuardsStaleEdits } from "@/server/repositories/concerns/GuardsStaleEdits.ts";
import { Paginates, type Pagination } from "@/server/repositories/concerns/Paginates.ts";
import { Searches } from "@/server/repositories/concerns/Searches.ts";
import { buildLineageCondition } from "@/server/repositories/rulesets/rulesetLineage.ts";
import type { BaseRules } from "@/shared/enums.ts";

import { toFieldRows } from "./toFieldRows.ts";
import { toQualified } from "./toQualified.ts";

/**
 * A picker's page of a kind's entities, among `ids`, of the values of their `fields`, but `excludeIds`, searched as its
 * kind's list is (`buildSearchCondition`).
 */
interface OptionWhere {
  entityType: string;
  excludeIds?: string[];
  fields?: EntityFilters["fields"];
  ids: string[];
  search?: string;
  searchFields?: EntityFilters["searchFields"];
  texts?: readonly ShownTexts[];
}

/** A page's bounds: the rows it reads, and those it skips. */
interface PageBounds {
  limit: number;
  offset: number;
}

/** An entity's name and description as a list shows, orders and searches them: its view's (`ShownTexts`). */
interface TextColumns {
  description: SQL<string | null>;
  name: SQL<string>;
}

/**
 * A list of a kind's entities (`entityType`): a ruleset's own, and its source chain's less what its copy-on-write data
 * hides (`inherited`, `CowData.listFilters`); those of `ids`, of the values of their fields, the targets of
 * their single links and their partition (`EntityFilters`: an item's template flag, a feat's family, a race's `pc`),
 * the targets of the links of a role from a kind (`linkedBy`: an aptitude a feat is listed in); searched, in an order.
 */
export interface EntityListWhere extends EntityFilters {
  childOnly?: boolean;
  entityType: string;
  /** The entities listed first, in their order (a tracks picker's, `TrackFilters`), the others after them by name. */
  firstIds?: readonly string[];
  ids?: string[];
  /** The source chain's entities a list reads, less what the view hides: none without (`CowData.listFilters`). */
  inherited?: { hiddenIds: readonly string[]; snapshotRulesetIds: readonly string[]; sourceChain: readonly string[] };
  linkedBy?: { fromType: string; role: string };
  orderBy?: "createdAt" | "name" | "updatedAt";
  orderDir?: "asc" | "desc";
  rulesetId: string;
  search?: string;
  /** The texts the view shows entities under that their rows don't hold (`CowData.listFilters`): a list's by them. */
  texts?: readonly ShownTexts[];
}

/** A field's value as JSON, typed by the column that holds it: a text, a number or a flag. */
const FIELD_JSON = sql`coalesce(to_json(${entityFieldsInRules.textValue}), to_json(${entityFieldsInRules.numberValue}), to_json(${entityFieldsInRules.flagValue}))`;

/** An entity's own columns, as a stored entity carries them. */
const OWN_COLUMNS = {
  id: entitiesInRules.id,
  type: entitiesInRules.type,
  rulesetId: entitiesInRules.rulesetId,
  name: entitiesInRules.name,
  description: entitiesInRules.description,
  ownerId: entitiesInRules.ownerId,
  packKey: entitiesInRules.packKey,
  position: entitiesInRules.position,
  partition: entitiesInRules.partition,
  createdAt: entitiesInRules.createdAt,
  updatedAt: entitiesInRules.updatedAt,
};

/** The most rows one insert writes: a statement holds at most 65,535 parameters. */
const WRITE_BATCH = 2000;

/**
 * A page of groups' columns, a kind's entities grouped by a value (`value`: a feat's family), an entity holding none a
 * group alone: the group's name (`name`, as its read names it), its value (`group`), how many it holds (`count`), its
 * smallest id (`id`), which stands for it, and a text of it (`description`, its entity's as the list shows it, for a
 * group of one).
 */
function groupColumns(value: SQL<string | null>, name: SQL<string>, description: SQL<string | null>) {
  return {
    count: count().as("group_count"),
    description: sql<string | null>`min(${description})`.as("description"),
    group: sql<string | null>`min(${value})`.as("group"),
    id: sql<string>`min(${entitiesInRules.id}::text)`.as("group_id"),
    name: name.as("group_name"),
  };
}

/**
 * An entity's text (`column`: its name, its description) as the view shows it: the texts given (`texts`, by the
 * entity's id) where they hold one, else its own row's.
 */
function shownColumn<T>(
  column: typeof entitiesInRules.description | typeof entitiesInRules.name,
  texts: readonly ShownTexts[],
) {
  const key = column === entitiesInRules.name ? "name" : "description";
  const given = texts.filter((shown) => key in shown);
  if (given.length === 0) return sql<T>`${toQualified(column)}`;
  const cases = sql.join(
    given.map((shown) => sql`WHEN ${shown.id}::uuid THEN ${shown[key]}`),
    sql` `,
  );
  return sql<T>`(CASE ${toQualified(entitiesInRules.id)} ${cases} ELSE ${toQualified(column)} END)`;
}

/** The texts a list shows its entities under (`texts`: those its view gives that their rows don't hold). */
function textColumnsOf(texts: readonly ShownTexts[] = []): TextColumns {
  return {
    description: shownColumn<string | null>(entitiesInRules.description, texts),
    name: shownColumn<string>(entitiesInRules.name, texts),
  };
}

/**
 * Every module's ruleset entities, as the generic tables store them (`rules.entities`, its fields in `entity_fields`,
 * its links in `entity_links`, each row of its ruleset's base rules): read and written by kind (`entityType`), each as
 * its record (`EntityRecord`: its own columns, every field it holds by field, as its base rules' module declares it,
 * `Engine.forRules(baseRules).storage().fieldsOf`, its single links by role), each write as its module plans it
 * (`EntityWrite`: its fields and single links as a record holds them), of its ruleset's base rules, a new entity's
 * partition its kind's (`partitionOf`). A kind's list filters by its fields' values, its links' targets and its
 * partition, which its module's operation names: nothing here is any module's.
 */
class StoredEntities extends include(BaseRepository, GuardsStaleEdits, Paginates, Searches)<typeof entitiesInRules> {
  constructor() {
    super(entitiesInRules);
  }

  /**
   * The condition that an entity (of `type`, of `baseRules`) holds a field's value, or one of its values (`values`),
   * each in the column its kind holds: a flag's, a number's or a text's; or, among them the value it reads without a
   * row (its default, a flag's false: `DeclaredFields.absentValueOf`), that it holds no row of it, as its answer reads
   * it.
   */
  private static buildFieldCondition(
    baseRules: BaseRules,
    type: string,
    field: string,
    values: readonly FieldValue[],
  ): SQL {
    const flags = values.filter((value) => typeof value === "boolean");
    const numbers = values.filter((value) => typeof value === "number").map(String);
    const texts = values.filter((value) => typeof value === "string");
    const held = or(
      flags.length > 0 ? inArray(entityFieldsInRules.flagValue, flags) : undefined,
      numbers.length > 0 ? inArray(entityFieldsInRules.numberValue, numbers) : undefined,
      texts.length > 0 ? inArray(entityFieldsInRules.textValue, texts) : undefined,
    );
    const holds = sql`${entitiesInRules.id} IN (SELECT ${entityFieldsInRules.entityId} FROM ${entityFieldsInRules} WHERE ${entityFieldsInRules.field} = ${field} AND ${held})`;
    const absent = Engine.forRules(baseRules).storage().declaredFields().absentValueOf(type, field);
    if (absent === null || !values.includes(absent)) return holds;
    const holdsNone = sql`NOT EXISTS (SELECT 1 FROM ${entityFieldsInRules} WHERE ${entityFieldsInRules.entityId} = ${entitiesInRules.id} AND ${entityFieldsInRules.field} = ${field})`;
    return sql`(${holds} OR ${holdsNone})`;
  }

  /** The condition that an entity holds a link of a role to one of `ids`. */
  private static buildLinkCondition(role: string, ids: readonly string[]): SQL {
    return sql`${entitiesInRules.id} IN (SELECT ${entityLinksInRules.fromId} FROM ${entityLinksInRules} WHERE ${entityLinksInRules.role} = ${role} AND ${inArray(entityLinksInRules.toId, [...ids])})`;
  }

  /**
   * A list's filters' conditions (`EntityFilters`, on a kind: `entityType`, its fields as `baseRules` declare them):
   * one a field, a role, the partitions.
   */
  private static buildValueConditions(baseRules: BaseRules, where: EntityFilters & { entityType: string }): SQL[] {
    const { entityType, fields = {}, links = {}, partitions } = where;
    return [
      ...Object.entries(fields).map(([field, value]) =>
        StoredEntities.buildFieldCondition(
          baseRules,
          entityType,
          field,
          Array.isArray(value) ? value : [value as FieldValue],
        ),
      ),
      ...Object.entries(links).map(([role, ids]) => StoredEntities.buildLinkCondition(role, ids)),
      ...(partitions ? [inArray(entitiesInRules.partition, [...partitions])] : []),
    ];
  }

  /**
   * A picker's conditions: a kind's entities among `ids`, of its values (its fields as `baseRules` declare them),
   * searched as its kind's list is (`buildSearchCondition`), but `excludeIds`.
   */
  private buildOptionConditions(baseRules: BaseRules, where: OptionWhere): (SQL | false)[] {
    return [
      eq(entitiesInRules.type, where.entityType),
      inArray(entitiesInRules.id, where.ids),
      ...StoredEntities.buildValueConditions(baseRules, where),
      this.buildSearchCondition(where),
      where.excludeIds !== undefined && where.excludeIds.length > 0 && notInArray(entitiesInRules.id, where.excludeIds),
    ];
  }

  /**
   * A kind's entities in a ruleset's list: its own, and its source chain's less what its copy-on-write data hides
   * (`inherited`: the sources of the snapshots of `snapshotRulesetIds`, whichever copied them; `hiddenIds`, a book's
   * copy that lost to another book's, a book's entity the ruleset's own of its name shadows).
   */
  private buildRulesetCondition(db: Db, where: Pick<EntityListWhere, "childOnly" | "inherited" | "rulesetId">): SQL {
    const childOwned = eq(entitiesInRules.rulesetId, where.rulesetId);
    if (where.childOnly || !where.inherited || where.inherited.sourceChain.length === 0) return childOwned;
    const { hiddenIds, snapshotRulesetIds, sourceChain } = where.inherited;
    const copied =
      snapshotRulesetIds.length > 0
        ? notInArray(
            entitiesInRules.id,
            db
              .select({ id: entitySnapshotsInRules.sourceEntityId })
              .from(entitySnapshotsInRules)
              .where(inArray(entitySnapshotsInRules.rulesetId, [...snapshotRulesetIds])),
          )
        : undefined;
    const hidden = hiddenIds.length > 0 ? notInArray(entitiesInRules.id, [...hiddenIds]) : undefined;
    return or(childOwned, and(inArray(entitiesInRules.rulesetId, [...sourceChain]), copied, hidden))!;
  }

  /**
   * A search of a kind's entities, its list's, its groups' and its pickers' alike: an entity whose name or text holds
   * the text, or whose name the text is a typo of (`fuzzySearch` over its name, then its text, as its view shows them:
   * `texts`), or one holding the text in one of the fields its kind's search reads too (`searchFields`: a feat's
   * family). None without a search.
   */
  private buildSearchCondition(where: {
    search?: string;
    searchFields?: EntityFilters["searchFields"];
    texts?: readonly ShownTexts[];
  }): SQL | false {
    const { description, name } = textColumnsOf(where.texts);
    const found = this.fuzzySearch(where.search, [name, description]);
    const fields = entityFieldsInRules;
    const held = this.heldSearch(where.search, entitiesInRules.id, {
      key: fields.field,
      keys: where.searchFields ?? [],
      owner: fields.entityId,
      text: fields.textValue,
    });
    return found && held ? or(found, held)! : found;
  }

  /**
   * The order of a list that lists some of its entities first (`firstIds`), in their order, then the others by the
   * name it shows (`name`).
   */
  private orderFirst(firstIds: readonly string[], name: SQL<string>): SQL[] {
    const ids = sql.join(
      firstIds.map((id) => sql`${id}`),
      sql`, `,
    );
    // The others' position is null, which an ascending order puts last
    return [this.orderBy(sql`array_position(ARRAY[${ids}]::uuid[], ${entitiesInRules.id})`), this.orderBy(name)];
  }

  /**
   * Records a condition picks (`where`), in `order`, a page of them if `page` says: each entity's own columns, every
   * field it holds by field, typed as stored (read as pairs of a field and a value, a set's in their stored order; a
   * set's values in their declared order, as its base rules' module declares them:
   * `Engine.forRules(baseRules).storage().fieldsOf`), and its single links' targets by role. A page is picked by its
   * ids first, then read whole. Its name and description are those its view shows (`texts`), its row's without.
   */
  private async read<R>(
    db: Db,
    where: SQL | undefined,
    order: SQL[],
    page?: PageBounds,
    texts?: readonly ShownTexts[],
  ): Promise<R[]> {
    const picked = page
      ? inArray(
          entitiesInRules.id,
          db
            .select({ id: entitiesInRules.id })
            .from(entitiesInRules)
            .where(where)
            .orderBy(...order)
            .limit(page.limit)
            .offset(page.offset),
        )
      : where;
    const id = toQualified(entitiesInRules.id);
    const fields = entityFieldsInRules;
    const links = entityLinksInRules;
    const rows = await db
      .select({
        ...OWN_COLUMNS,
        ...(texts && texts.length > 0 ? textColumnsOf(texts) : {}),
        baseRules: entitiesInRules.baseRules,
        // An entity's fields' values and its single links in the query that reads it
        fields: sql<[string, FieldValue][]>`(
          SELECT coalesce(json_agg(json_build_array(${fields.field}, ${FIELD_JSON}) ORDER BY ${fields.ordinal}), '[]')
          FROM ${fields} WHERE ${fields.entityId} = ${id})`,
        links: sql<EntityRecord["links"]>`(
          SELECT coalesce(json_object_agg(${links.role}, ${links.toId} ORDER BY ${links.role}), '{}')
          FROM ${links} WHERE ${links.fromId} = ${id} AND ${links.single})`,
      })
      .from(entitiesInRules)
      .where(picked)
      .orderBy(...order);
    return rows.map(({ baseRules, ...row }) => ({
      ...row,
      fields: Engine.forRules(baseRules as BaseRules)
        .storage()
        .fieldsOf(row.type, row.fields),
    })) as R[];
  }

  /**
   * A page of a kind's entities its conditions pick (`conditions`, among `ids` when it says), each group's as one row,
   * the groups an entity is in given (`groups`: a feat's families it's a variant of), one in none a row of its own; or,
   * of one group (`group`), its entities, each a row of its own. Each row is its group's columns (`groupColumns`), named
   * for its entity when it holds one, else for its group, in the order of its name, a search's best match first (its
   * best entity's, then its name's, as a list orders a search).
   */
  private async readGroupPage(
    db: Db,
    where: {
      conditions: (SQL | false)[];
      group?: string;
      groups: EntityGroupMember[];
      ids?: string[];
      search?: string;
      texts?: readonly ShownTexts[];
    },
    pagination: Pagination,
  ) {
    const { conditions, group, groups, ids, search } = where;
    const texts = textColumnsOf(where.texts);
    if (ids !== undefined && ids.length === 0) return this.paginated([], pagination);
    const { limit, offset } = this.paginate(pagination);
    // Each entity's group, as one parameter: a row per entity and group
    const members = sql`jsonb_to_recordset(${JSON.stringify(groups)}::jsonb) AS member(id uuid, "group" text)`;
    const groupName = sql<string | null>`member."group"`;
    const name = sql<string>`CASE WHEN count(*) = 1 THEN min(${texts.name}) ELSE coalesce(min(${groupName}), min(${texts.name})) END`;
    const rows = await db
      .select(groupColumns(groupName, name, texts.description))
      .from(entitiesInRules)
      .leftJoin(members, sql`member.id = ${entitiesInRules.id}`)
      .where(
        this.where([
          ...conditions,
          ids !== undefined && inArray(entitiesInRules.id, ids),
          group !== undefined && sql`${groupName} = ${group}`,
        ]),
      )
      // A group's entities as one row, but those of the group asked for, each its own
      .groupBy(group === undefined ? sql`coalesce(${groupName}, ${entitiesInRules.id}::text)` : entitiesInRules.id)
      // A group is a value or an entity alone: its smallest id is its own
      .orderBy(
        ...this.pageOrder(
          this.searchOrderBy(search, [texts.name, texts.description], name, name),
          sql`min(${entitiesInRules.id}::text)`,
        ),
      )
      .limit(limit)
      .offset(offset);
    return this.paginated(rows, pagination);
  }

  /** Entities by id, as their records, in the order of `ids`. */
  private async readRecords<R extends Pick<EntityRecord, "id">>(db: Db, ids: string[]): Promise<R[]> {
    if (ids.length === 0) return [];
    const records = await this.read<R>(db, inArray(entitiesInRules.id, ids), [this.orderBy(entitiesInRules.id)]);
    const byId = new Map(records.map((record) => [record.id, record]));
    return ids.flatMap((id) => byId.get(id) ?? []);
  }

  /**
   * Stored entities a condition picks (`where`), whole, in `order`: each with every field's values and every link,
   * what a view's raw data reads, their timestamps as Postgres's text.
   */
  private async readStored(db: Db, where: SQL | undefined, order: SQL[]): Promise<StoredEntity[]> {
    const id = toQualified(entitiesInRules.id);
    const fields = entityFieldsInRules;
    const links = entityLinksInRules;
    return (await db
      .select({
        ...OWN_COLUMNS,
        fields: sql<StoredEntity["fields"]>`(
          SELECT coalesce(json_agg(json_build_object('field', ${fields.field}, 'ordinal', ${fields.ordinal}, 'value', ${FIELD_JSON}, 'createdAt', ${fields.createdAt}::text, 'updatedAt', ${fields.updatedAt}::text)), '[]')
          FROM ${fields} WHERE ${fields.entityId} = ${id})`,
        links: sql<StoredEntity["links"]>`(
          SELECT coalesce(json_agg(json_build_object('id', ${links.id}, 'role', ${links.role}, 'toId', ${links.toId}, 'toType', ${links.toType}, 'viaId', ${links.viaId}, 'tier', ${links.tier}, 'amount', ${links.amount}, 'free', ${links.free}, 'ordinal', ${links.ordinal}, 'createdAt', ${links.createdAt}::text, 'updatedAt', ${links.updatedAt}::text)), '[]')
          FROM ${links} WHERE ${links.fromId} = ${id})`,
      })
      .from(entitiesInRules)
      .where(where)
      .orderBy(...order)) as StoredEntity[];
  }

  /**
   * Writes entities' fields and single links (`writes`: each entity's ids and what it sets, by field and by role; each
   * of `baseRules`), in batches, each field as every write stores it, a seed's, a form's or an import's
   * (`Engine.forRules(baseRules).storage().writtenFields`: a set's values once, no false flag, default number or empty
   * text, the default of one always written that holds no value, none whose condition doesn't hold), each value in its
   * field's column by its declaration (`toFieldRows`), a set's in its order, and each link to its role's kind:
   * replacing what they held of each it names when `replacing` (an update's; a new entity holds none). None (no value,
   * null) writes none. A copy's fields (`copied`: its source's rows, as they're stored) are written as they are.
   */
  private async writeParts(
    db: Db,
    baseRules: BaseRules,
    entityType: string,
    writes: { ids: string[]; write: Pick<EntityWrite, "fields" | "links"> }[],
    replacing: boolean,
    copied = false,
  ) {
    const storage = Engine.forRules(baseRules).storage();
    const fieldRows: PgInsertValue<typeof entityFieldsInRules>[] = [];
    const linkRows: (typeof entityLinksInRules.$inferInsert)[] = [];
    for (const { ids, write } of writes) {
      const given = write.fields ?? {};
      const fields = Object.entries(copied ? given : storage.writtenFields(entityType, given, !replacing));
      const links = Object.entries(write.links ?? {});
      if (ids.length === 0) continue;
      if (replacing && fields.length > 0) {
        await db.delete(entityFieldsInRules).where(
          and(
            inArray(entityFieldsInRules.entityId, ids),
            inArray(
              entityFieldsInRules.field,
              fields.map(([field]) => field),
            ),
          ),
        );
      }
      if (replacing && links.length > 0) {
        await db.delete(entityLinksInRules).where(
          and(
            inArray(entityLinksInRules.fromId, ids),
            inArray(
              entityLinksInRules.role,
              links.map(([role]) => role),
            ),
          ),
        );
      }
      for (const [field, write] of fields) {
        const rows = toFieldRows(storage, entityType, field, write);
        for (const entityId of ids) fieldRows.push(...rows.map((row) => ({ baseRules, entityId, entityType, ...row })));
      }
      for (const [role, toId] of links) {
        const def = storage.registries().linkRoles.find((held) => held.role === role && held.fromType === entityType);
        if (!def) throw new Error(`${baseRules} declares no role ${role} from ${entityType}`);
        if (toId === null || toId === undefined) continue;
        for (const fromId of ids) {
          linkRows.push({
            baseRules,
            fromId,
            fromType: entityType,
            role,
            single: def.single,
            toId,
            toType: def.toType,
          });
        }
      }
    }
    for (let i = 0; i < fieldRows.length; i += WRITE_BATCH)
      await db.insert(entityFieldsInRules).values(fieldRows.slice(i, i + WRITE_BATCH));
    for (let i = 0; i < linkRows.length; i += WRITE_BATCH)
      await db.insert(entityLinksInRules).values(linkRows.slice(i, i + WRITE_BATCH));
  }

  /** Clears every stored field and single link on the given entities (`ids`), ahead of a full replacement write. */
  async clearParts(db: Db, where: { ids: string[] }): Promise<void> {
    if (where.ids.length === 0) return;
    for (let i = 0; i < where.ids.length; i += WRITE_BATCH) {
      const chunk = where.ids.slice(i, i + WRITE_BATCH);
      await db.delete(entityFieldsInRules).where(inArray(entityFieldsInRules.entityId, chunk));
      await db
        .delete(entityLinksInRules)
        .where(and(inArray(entityLinksInRules.fromId, chunk), eq(entityLinksInRules.single, true)));
    }
  }

  /**
   * Writes a kind's new entity (`write`, an owned one under its owner, `ownerId`; a copy's, `copied`, as `createIds`
   * writes it), of its ruleset's base rules (`baseRules`): answers its record.
   */
  async create<R extends Pick<EntityRecord, "id"> = EntityRecord>(
    db: Db,
    baseRules: BaseRules,
    entityType: string,
    write: EntityWrite,
    copied = false,
  ) {
    return await this.createMany<R>(db, baseRules, entityType, [write], copied);
  }

  /**
   * Writes a kind's new entities (`writes`), each an entity, its fields (one always written it leaves out, or clears,
   * its default: `writtenFields`) and its single links, its partition its kind's default when it gives none. An owned
   * entity takes its owner's ruleset. Their fields are stored as every write stores them, but a copy's (`copied`:
   * copy-on-write's of another entity, its source's rows as they're stored), which keeps them as they are. Each is of
   * its ruleset's base rules (`baseRules`), whose module's declarations it's written by, as its rows say. Answers their
   * ids, in order.
   */
  async createIds(
    db: Db,
    baseRules: BaseRules,
    entityType: string,
    writes: EntityWrite[],
    copied = false,
  ): Promise<string[]> {
    if (writes.length === 0) return [];
    const storage = Engine.forRules(baseRules).storage();
    const ownerType = storage.registries().entityTypes.find((def) => def.type === entityType)?.ownerType ?? null;
    const owners = new Map<string, { rulesetId: string }>();
    const ownerIds = [...new Set(writes.flatMap((write) => (write.ownerId ? [write.ownerId] : [])))];
    if (ownerIds.length > 0) {
      const found = await db
        .select({ id: entitiesInRules.id, rulesetId: entitiesInRules.rulesetId })
        .from(entitiesInRules)
        .where(inArray(entitiesInRules.id, ownerIds));
      for (const row of found) owners.set(row.id, row);
    }
    const entityRows = writes.map((write) => {
      const owner = write.ownerId ? owners.get(write.ownerId) : undefined;
      if (ownerType && !owner) throw new Error(`A ${entityType} names an owner that doesn't exist: ${write.ownerId}`);
      return {
        id: write.id,
        baseRules,
        type: entityType,
        rulesetId: owner?.rulesetId ?? write.rulesetId!,
        name: ownerType ? null : write.name!,
        description: ownerType ? null : (write.description ?? null),
        ownerId: write.ownerId ?? null,
        ownerType,
        packKey: ownerType ? null : (write.packKey ?? null),
        position: write.position ?? null,
        partition: write.partition ?? storage.partitionOf(entityType),
        createdAt: write.createdAt,
        updatedAt: write.updatedAt,
      };
    });
    const ids: string[] = [];
    for (let i = 0; i < entityRows.length; i += WRITE_BATCH) {
      const inserted = await db
        .insert(entitiesInRules)
        .values(entityRows.slice(i, i + WRITE_BATCH))
        .returning({ id: entitiesInRules.id });
      ids.push(...inserted.map((row) => row.id));
    }
    await this.writeParts(
      db,
      baseRules,
      entityType,
      writes.map((write, index) => ({ ids: [ids[index]], write })),
      false,
      copied,
    );
    return ids;
  }

  /**
   * Writes a kind's new entities (a copy's, `copied`) of a base rules, as `createIds` does: answers their records, in
   * order.
   */
  async createMany<R extends Pick<EntityRecord, "id"> = EntityRecord>(
    db: Db,
    baseRules: BaseRules,
    entityType: string,
    writes: EntityWrite[],
    copied = false,
  ): Promise<R[]> {
    return await this.readRecords<R>(db, await this.createIds(db, baseRules, entityType, writes, copied));
  }

  /**
   * Deletes an entity of a kind: its fields and links go with it, and what deleting it does to others' its roles say.
   * Answers its record as it was.
   */
  async delete<R extends Pick<EntityRecord, "id"> = EntityRecord>(db: Db, where: { entityType: string; id: string }) {
    const rows = await this.readRecords<R>(db, [where.id]);
    await db
      .delete(entitiesInRules)
      .where(and(eq(entitiesInRules.type, where.entityType), eq(entitiesInRules.id, where.id)));
    return rows;
  }

  /** An entity's base rules (`id`'s), its ruleset's: none once it's gone, or for an id no entity has. */
  async findBaseRules(db: Db, where: { id: string }): Promise<BaseRules | undefined> {
    const [entity] = await db
      .select({ baseRules: entitiesInRules.baseRules })
      .from(entitiesInRules)
      .where(eq(entitiesInRules.id, where.id))
      .limit(1);
    // A ruleset's base rules are a registered module's, by their foreign key to `rules.modules`
    return entity?.baseRules as BaseRules | undefined;
  }

  /**
   * A ruleset's list of a kind, its entities grouped as its rules group them (`groups`: each entity and a group it's in,
   * a feat and a family it's a variant of), one in none a group alone, searched as its list is (its name, its text, and
   * its `searchFields`): each group's name, its value (`group`), how many it holds, and its smallest id
   * (`groupColumns`). Or, of one group (`family`), its entities, read by the same conditions, so a group's row counts
   * what it lists.
   */
  async findGroupPage(
    db: Db,
    where: Omit<EntityListWhere, "fields" | "linkedBy" | "links" | "orderBy" | "orderDir" | "partitions"> & {
      family?: string;
      groups: EntityGroupMember[];
    },
    pagination: Pagination,
  ) {
    const conditions = [
      eq(entitiesInRules.type, where.entityType),
      this.buildRulesetCondition(db, where),
      this.buildSearchCondition(where),
    ];
    const { family, groups, ids, search, texts } = where;
    return await this.readGroupPage(db, { conditions, group: family, groups, ids, search, texts }, pagination);
  }

  /**
   * A ruleset's whole list of a kind (`where`, as a page's, of `baseRules`), by `order` (its name, or its id), as
   * records: of the rulesets built on it too when `lineage` says (a fork of it, a ruleset subscribing to it), whose
   * views read its entities (a template's copies, which a change to it reaches).
   */
  async findList<R extends Pick<EntityRecord, "id"> = EntityRecord>(
    db: Db,
    baseRules: BaseRules,
    where: EntityListWhere & { lineage?: boolean; order: "id" | "name" },
  ): Promise<R[]> {
    if (where.ids !== undefined && where.ids.length === 0) return [];
    const scope = this.buildRulesetCondition(db, where);
    const lineage =
      where.lineage &&
      inArray(
        entitiesInRules.rulesetId,
        db.select({ id: rulesetsInRules.id }).from(rulesetsInRules).where(buildLineageCondition(where.rulesetId)),
      );
    return await this.read<R>(
      db,
      this.where([
        eq(entitiesInRules.type, where.entityType),
        lineage ? or(scope, lineage)! : scope,
        where.ids !== undefined && inArray(entitiesInRules.id, where.ids),
        ...StoredEntities.buildValueConditions(baseRules, where),
      ]),
      where.order === "id"
        ? [this.orderBy(entitiesInRules.id)]
        : [this.orderBy(textColumnsOf(where.texts).name), this.orderBy(entitiesInRules.id)],
      undefined,
      where.texts,
    );
  }

  /**
   * Entities of a kind by id, by name; those its owners own (`ownerIds`: a class's levels, by position); or those
   * of rulesets as their views show them (`rulesetIds`).
   */
  async findMany<R extends Pick<EntityRecord, "id"> = EntityRecord>(
    db: Db,
    where:
      | { entityType: string; ids: string[] }
      | { entityType: string; ownerIds: string[] }
      | { entityType: string; rulesetIds: string[] },
  ): Promise<R[]> {
    if ("ids" in where && where.ids.length === 0) return [];
    if ("ownerIds" in where && where.ownerIds.length === 0) return [];
    if ("rulesetIds" in where && where.rulesetIds.length === 0) return [];
    return await this.read<R>(
      db,
      this.branchWhere(
        [
          "ids" in where && inArray(entitiesInRules.id, where.ids),
          "ownerIds" in where && inArray(entitiesInRules.ownerId, where.ownerIds),
          "rulesetIds" in where && inArray(entitiesInRules.rulesetId, where.rulesetIds),
        ],
        [eq(entitiesInRules.type, where.entityType)],
      ),
      "ownerIds" in where
        ? [this.orderBy(entitiesInRules.position), this.orderBy(entitiesInRules.ownerId)]
        : [this.orderBy(entitiesInRules.name), this.orderBy(entitiesInRules.id)],
    );
  }

  /**
   * An entity of a kind, by id or by name, in a ruleset if `rulesetId` says, owned by `ownerId` if it says (a
   * class's level).
   */
  async findOne<R extends Pick<EntityRecord, "id"> = EntityRecord>(
    db: Db,
    where: { entityType: string; ownerId?: string; rulesetId?: string } & ({ id: string } | { name: string }),
  ): Promise<R | undefined> {
    const [entity] = await this.read<R>(
      db,
      this.where([
        eq(entitiesInRules.type, where.entityType),
        "id" in where ? eq(entitiesInRules.id, where.id) : eq(entitiesInRules.name, where.name),
        where.rulesetId !== undefined && eq(entitiesInRules.rulesetId, where.rulesetId),
        where.ownerId !== undefined && eq(entitiesInRules.ownerId, where.ownerId),
      ]),
      [this.orderBy(entitiesInRules.id)],
      { limit: 1, offset: 0 },
    );
    return entity;
  }

  /**
   * A picker's page of a kind's entities (a list's, as the ruleset composes it), a group's entities as one row (a
   * feat's family): the groups an entity is in are given (`groups`), and one in none is a row of its own. Each row is
   * its group's columns (`groupColumns`: its name an entity's alone, its group's), and its text. Its values are read as
   * `baseRules` declare its fields.
   */
  async findOptionGroupPage(
    db: Db,
    baseRules: BaseRules,
    where: OptionWhere & { groups: EntityGroupMember[] },
    pagination: Pagination,
  ) {
    return await this.readGroupPage(
      db,
      {
        conditions: this.buildOptionConditions(baseRules, where),
        groups: where.groups,
        search: where.search,
        texts: where.texts,
      },
      pagination,
    );
  }

  /**
   * A picker's page of a kind's entities (a list's, as the ruleset composes it), by name, a search's best match first
   * as its list orders it: each its name and text. Its values are read as `baseRules` declare its fields.
   */
  async findOptionPage(db: Db, baseRules: BaseRules, where: OptionWhere, pagination: Pagination) {
    const { description, name } = textColumnsOf(where.texts);
    const order = this.searchOrderBy(where.search, [name, description], this.orderBy(name));
    const rows = await db
      .select({ id: entitiesInRules.id, name, description })
      .from(entitiesInRules)
      .where(this.where(this.buildOptionConditions(baseRules, where)))
      .orderBy(...this.pageOrder(order))
      .limit(this.paginate(pagination).limit)
      .offset(this.paginate(pagination).offset);
    return this.paginated(rows as { description: string | null; id: string; name: string }[], pagination);
  }

  /** A page of a ruleset's list of a kind (`where`, its fields as `baseRules` declare them), each as its record. */
  async findPage<R extends Pick<EntityRecord, "id"> = EntityRecord>(
    db: Db,
    baseRules: BaseRules,
    where: EntityListWhere,
    pagination: Pagination,
  ) {
    if (where.ids !== undefined && where.ids.length === 0) return this.paginated<R>([], pagination);
    const { search, orderBy = "name", orderDir = "asc", linkedBy } = where;
    const conditions = [
      eq(entitiesInRules.type, where.entityType),
      this.buildRulesetCondition(db, where),
      this.buildSearchCondition(where),
      where.ids !== undefined && inArray(entitiesInRules.id, where.ids),
      linkedBy !== undefined &&
        sql`${entitiesInRules.id} IN (SELECT ${entityLinksInRules.toId} FROM ${entityLinksInRules} WHERE ${and(eq(entityLinksInRules.role, linkedBy.role), eq(entityLinksInRules.fromType, linkedBy.fromType), eq(entityLinksInRules.toType, where.entityType))})`,
      ...StoredEntities.buildValueConditions(baseRules, where),
    ];
    // A tracks picker's pages go in its order whatever its search, none of its own listed first included
    const texts = textColumnsOf(where.texts);
    const ordered = orderBy === "name" ? texts.name : entitiesInRules[orderBy];
    const order = where.firstIds
      ? this.orderFirst(where.firstIds, texts.name)
      : [this.searchOrderBy(search, [texts.name, texts.description], this.orderBy(ordered, orderDir))];
    return await this.withPagination(
      pagination,
      async (page) => await this.read<R>(db, this.where(conditions), this.pageOrder(order), page, where.texts),
    );
  }

  /**
   * The ids a character names entities of a kind by (`entityType`, of `baseRules`; `ids`): their own, or, of a kind
   * that owns others, those of the entities they own (a class's levels, which a character advances in).
   */
  async findPickedIds(db: Db, baseRules: BaseRules, where: { entityType: string; ids: string[] }): Promise<string[]> {
    const ownedKinds = Engine.forRules(baseRules).storage().ownedKinds(where.entityType);
    if (ownedKinds.length === 0) return where.ids;
    const owned = [];
    for (const entityType of ownedKinds) owned.push(...(await this.findMany(db, { entityType, ownerIds: where.ids })));
    return owned.map((entity) => entity.id);
  }

  /**
   * Entities of an owned kind, each with its owner and its place on its track (a level's number): by id (`ids`), or
   * those its owners own (`ownerIds`), by owner, then place.
   */
  async findPositions(
    db: Db,
    where: { entityType: string } & ({ ids: string[] } | { ownerIds: string[] }),
  ): Promise<{ id: string; ownerId: string; position: number }[]> {
    const ids = "ids" in where ? where.ids : where.ownerIds;
    if (ids.length === 0) return [];
    const rows = await db
      .select({ id: entitiesInRules.id, ownerId: entitiesInRules.ownerId, position: entitiesInRules.position })
      .from(entitiesInRules)
      .where(
        and(
          eq(entitiesInRules.type, where.entityType),
          inArray("ids" in where ? entitiesInRules.id : entitiesInRules.ownerId, ids),
        ),
      )
      .orderBy(
        this.orderBy(entitiesInRules.ownerId),
        this.orderBy(entitiesInRules.position),
        this.orderBy(entitiesInRules.id),
      );
    return rows.flatMap(({ id, ownerId, position }) =>
      ownerId === null || position === null ? [] : [{ id, ownerId, position }],
    );
  }

  /**
   * Entities as stored, each with its fields and links: by id (`ids`, in no order), or a ruleset's own, every kind's,
   * none of its sources', by name then id.
   */
  async findStored(db: Db, where: { rulesetId: string } | { ids: string[] }): Promise<StoredEntity[]> {
    if ("ids" in where && where.ids.length === 0) return [];
    if ("ids" in where)
      return await this.readStored(db, inArray(entitiesInRules.id, where.ids), [this.orderBy(entitiesInRules.id)]);

    return await this.readStored(db, this.buildRulesetCondition(db, { rulesetId: where.rulesetId }), [
      this.orderBy(entitiesInRules.name),
      this.orderBy(entitiesInRules.id),
    ]);
  }

  /**
   * The ids of a ruleset's own entities that a link with a tier points at, from any ruleset's entity (a spell list's
   * spell at a level).
   */
  async findTierListIds(db: Db, where: { rulesetId: string }): Promise<Set<string>> {
    const own = db
      .select({ id: entitiesInRules.id })
      .from(entitiesInRules)
      .where(this.buildRulesetCondition(db, { rulesetId: where.rulesetId }));
    const rows = await db
      .selectDistinct({ id: entityLinksInRules.toId })
      .from(entityLinksInRules)
      .where(and(inArray(entityLinksInRules.toId, own), sql`${entityLinksInRules.tier} IS NOT NULL`))
      .orderBy(this.orderBy(entityLinksInRules.toId));
    return new Set(rows.map((row) => row.id));
  }

  /** Whether an entity of a kind has the id, and, given its version (`updatedAt`), is still at it. */
  async has(db: Db, where: { entityType: string; id: string; updatedAt?: string }) {
    const [entity] = await db
      .select({ id: entitiesInRules.id })
      .from(entitiesInRules)
      .where(
        this.where([
          eq(entitiesInRules.type, where.entityType),
          eq(entitiesInRules.id, where.id),
          where.updatedAt !== undefined && eq(entitiesInRules.updatedAt, where.updatedAt),
        ]),
      )
      .limit(1);
    return entity !== undefined;
  }

  /**
   * Writes a change to an entity of a kind (`write`: the own columns, fields and single links it sets; a field always
   * written it clears, its default), of its ruleset's base rules (`baseRules`), if it's still the version the editor
   * read (`expectedUpdatedAt`), its `updatedAt` moved as any change moves it. With `replaceParts`, clears all prior
   * fields and single links first and restores `write: "always"` defaults identically to a create. Answers its record
   * as written, or nothing.
   */
  async update<R extends Pick<EntityRecord, "id"> = EntityRecord>(
    db: Db,
    baseRules: BaseRules,
    entityType: string,
    write: EntityWrite,
    where: { expectedUpdatedAt?: string; id: string; replaceParts?: boolean },
  ): Promise<R[]> {
    const { name, description, packKey, partition, position } = write;
    const updated = await db
      .update(entitiesInRules)
      .set({
        ...(name !== undefined && { name }),
        ...(description !== undefined && { description }),
        ...(packKey !== undefined && { packKey }),
        ...(partition !== undefined && { partition }),
        ...(position !== undefined && { position }),
        updatedAt: write.updatedAt ?? new Date().toISOString(),
      })
      .where(
        this.where([
          eq(entitiesInRules.type, entityType),
          eq(entitiesInRules.id, where.id),
          this.casUpdatedAt(where.expectedUpdatedAt),
        ]),
      )
      .returning({ id: entitiesInRules.id });
    const ids = updated.map((row) => row.id);
    if (where.replaceParts && ids.length > 0) await this.clearParts(db, { ids });
    await this.writeParts(db, baseRules, entityType, [{ ids, write }], !where.replaceParts);
    return await this.readRecords<R>(db, ids);
  }
}

export default StoredEntities;
