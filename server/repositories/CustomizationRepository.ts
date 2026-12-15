import { eq, inArray, type InferInsertModel, type InferSelectModel } from "drizzle-orm";

import type { Db } from "@/drizzle/database.ts";
import type { modifiersInCustomization, requirementsInCustomization } from "@/drizzle/schema.ts";
import { include } from "@/lib/mixins.ts";

import BaseRepository from "./BaseRepository.ts";
import { ChecksExistence } from "./concerns/ChecksExistence.ts";
import { GuardsStaleEdits } from "./concerns/GuardsStaleEdits.ts";

type CustomizationTable = typeof modifiersInCustomization | typeof requirementsInCustomization;

/** What every customization's repository includes: `exists`, and its edits' stale guard. */
const CustomizationBase = include(BaseRepository, ChecksExistence, GuardsStaleEdits);

/** The most rows one insert writes: a statement holds at most 65,535 parameters. */
const WRITE_BATCH = 2000;

/**
 * A customization's repository (a modifier's, a requirement's): the writes every customization's service makes the
 * same way, on its own table, and how many of the rows it's given exist. Each reads its own way, and deletes its own (a
 * modifier takes its requirements).
 */
abstract class CustomizationRepository<T extends CustomizationTable> extends CustomizationBase<T> {
  // Through the concerns, `table` reads as `Table & T`: its own type is T.
  declare protected readonly table: T;

  /**
   * Rewrites a row's text as a data step does (`NameRekey`: a name's key moved), its version (`updatedAt`) kept, since
   * no edit made it: a dialog open on it still saves. None when a write changed the row since that version.
   */
  async backfillText(db: Db, values: Partial<InferInsertModel<T>>, where: { id: string; updatedAt: string }) {
    return await db
      .update(this.table)
      .set({ ...values, updatedAt: where.updatedAt })
      .where(this.where([eq(this.table.id, where.id), eq(this.table.updatedAt, where.updatedAt)]))
      .returning();
  }

  /** How many of the rows `ids` names exist, at their version (`updatedAt`) when it's given. */
  async count(db: Db, where: { ids: string[]; updatedAt?: string }) {
    if (where.ids.length === 0) return 0;
    return await db.$count(
      this.table,
      this.where([
        inArray(this.table.id, where.ids),
        where.updatedAt !== undefined && eq(this.table.updatedAt, where.updatedAt),
      ]),
    );
  }

  async create(db: Db, values: InferInsertModel<T>) {
    return await db.insert(this.table).values(values).returning();
  }

  async createMany(db: Db, values: InferInsertModel<T>[]): Promise<InferSelectModel<T>[]> {
    if (values.length === 0) return [];
    const written: InferSelectModel<T>[] = [];
    for (let i = 0; i < values.length; i += WRITE_BATCH) {
      const batch = (await db
        .insert(this.table)
        .values(values.slice(i, i + WRITE_BATCH))
        .returning()) as InferSelectModel<T>[];
      written.push(...batch);
    }
    return written;
  }

  async update(db: Db, values: Partial<InferInsertModel<T>>, where: { expectedUpdatedAt?: string; id: string }) {
    return await db
      .update(this.table)
      .set({ ...values, updatedAt: new Date().toISOString() })
      .where(this.where([eq(this.table.id, where.id), this.casUpdatedAt(where.expectedUpdatedAt)]))
      .returning();
  }
}

export default CustomizationRepository;
