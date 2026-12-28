import type { Prisma, PrismaClient } from "@prisma/client";

export async function hasAssignedBatchCourseAccess(tx: Prisma.TransactionClient | PrismaClient, tenantId: string, courseId: string, actorId: string): Promise<boolean> {
  // Small unit-test doubles may omit this Phase 2 delegate. A real Prisma client always has it.
  if (!tx.batchCourse) return false;
  return Boolean(await tx.batchCourse.findFirst({
    where: {
      tenantId,
      courseId,
      batch: { tenantId, memberships: { some: { tenantId, userId: actorId, role: "INSTRUCTOR" } } },
    },
    select: { courseId: true },
  }));
}
