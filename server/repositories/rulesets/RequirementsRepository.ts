import { eq, inArray } from "drizzle-orm";

import type { Db } from "@/drizzle/database.ts";
import { requirementsInCustomization } from "@/drizzle/schema.ts";
import CustomizationRepository from "@/server/repositories/CustomizationRepository.ts";

class RequirementsRepository extends CustomizationRepository<typeof requirementsInCustomization> {
  constructor() {
    super(requirementsInCustomization);
  }

  async delete(db: Db, where: { id: string } | { ids: string[] } | { entityIds: string[]; entityType?: string }) {
    if ("ids" in where && where.ids.length === 0) return [];
    if ("entityIds" in where && where.entityIds.length === 0) return [];
    return await db
      .delete(this.table)
      .where(
        this.branchWhere(
          [
            "id" in where && eq(this.table.id, where.id),
            "ids" in where && inArray(this.table.id, where.ids),
            "entityIds" in where && inArray(this.table.entityId, where.entityIds),
          ],
          ["entityType" in where && where.entityType !== undefined && eq(this.table.entityType, where.entityType)],
        ),
      )
      .returning();
  }

  async findMany(db: Db, where: { entityIds: string[]; entityType: string } | { entityIds: string[] }) {
    if (where.entityIds.length === 0) return [];
    return await db.query.requirementsInCustomization.findMany({
      where: this.branchWhere(
        [inArray(this.table.entityId, where.entityIds)],
        ["entityType" in where && eq(this.table.entityType, where.entityType)],
      ),
      orderBy: [this.orderBy(this.table.createdAt), this.orderBy(this.table.entityId), this.orderBy(this.table.level)],
    });
  }

  async findOne(
    db: Db,
    where:
      | { entityId: string; entityType: string; id: string }
      | { entityId: string; entityType: string; level: string }
      | { expectedUpdatedAt?: string; id: string },
  ) {
    return await db.query.requirementsInCustomization.findFirst({
      where: this.branchWhere(
        ["id" in where && eq(this.table.id, where.id), "level" in where && eq(this.table.level, where.level)],
        [
          "entityId" in where && eq(this.table.entityId, where.entityId),
          "entityType" in where && eq(this.table.entityType, where.entityType),
          "expectedUpdatedAt" in where && this.casUpdatedAt(where.expectedUpdatedAt),
        ],
      ),
    });
  }
}

export default RequirementsRepository;
