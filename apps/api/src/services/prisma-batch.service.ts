import { Prisma, type BatchMemberRole, type PrismaClient } from "@prisma/client";
import { rolesAllow } from "../authorization/organization-policy.js";

const ID = /^[a-f\d]{24}$/i;

export class PrismaBatchError extends Error {
  constructor(readonly status: 403 | 404 | 409 | 422, readonly code: string) {
    super(code);
    this.name = "PrismaBatchError";
  }
}

type ActorScope = { tenantId: string; organizationKind: string; roles: string[] };

export class PrismaBatchService {
  constructor(private readonly prisma: PrismaClient) {}

  private async authorize(db: Prisma.TransactionClient | PrismaClient, actorId: string, tenantId: string, permission: string): Promise<ActorScope> {
    if (!ID.test(actorId) || !ID.test(tenantId)) throw new PrismaBatchError(404, "NOT_FOUND");
    const membership = await db.organizationMembership.findFirst({
      where: { tenantId, userId: actorId, status: "active", organization: { status: "active" } },
      include: { organization: { select: { kind: true } }, roleBindings: { select: { role: true } } },
    });
    if (!membership) throw new PrismaBatchError(404, "NOT_FOUND");
    const roles = membership.roleBindings.map((binding) => binding.role);
    if (!rolesAllow(roles, permission)) throw new PrismaBatchError(403, "FORBIDDEN");
    return { tenantId, organizationKind: membership.organization.kind, roles };
  }

  async list(actorId: string, tenantId: string) {
    const scope = await this.authorize(this.prisma, actorId, tenantId, "batch.read");
    const canSeeAll = rolesAllow(scope.roles, "batch.manage");
    const isInstructor = scope.roles.includes("INSTRUCTOR");
    const isStudent = scope.roles.includes("STUDENT");
    const rows = await this.prisma.batch.findMany({
      where: {
        tenantId: scope.tenantId,
        ...(canSeeAll ? {} : { memberships: { some: { tenantId: scope.tenantId, userId: actorId, ...(isInstructor ? { role: "INSTRUCTOR" } : isStudent ? { role: "STUDENT" } : {}) } } }),
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      include: {
        memberships: { where: { tenantId: scope.tenantId, ...(!canSeeAll && !isInstructor ? { userId: actorId } : {}) }, include: { user: { select: { id: true, displayName: true } } }, orderBy: [{ role: "asc" }, { userId: "asc" }] },
        courses: { where: { tenantId: scope.tenantId }, include: { course: { select: { id: true, title: true, status: true } } }, orderBy: { courseId: "asc" } },
      },
    });
    return rows;
  }

  async listMine(actorId: string) {
    const organizations = await this.prisma.organizationMembership.findMany({
      where: { userId: actorId, status: "active", organization: { status: "active" }, roleBindings: { some: { role: { in: ["STUDENT", "INSTRUCTOR"] } } } },
      select: { tenantId: true, roleBindings: { select: { role: true } } },
    });
    const instructorTenants = organizations.filter((membership) => membership.roleBindings.some((binding) => binding.role === "INSTRUCTOR")).map((membership) => membership.tenantId);
    const batches = await this.prisma.batch.findMany({
      where: { tenantId: { in: organizations.map((membership) => membership.tenantId) }, memberships: { some: { userId: actorId, role: { in: ["STUDENT", "INSTRUCTOR"] } } } },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      include: {
        memberships: { where: { userId: actorId }, select: { userId: true, role: true } },
        courses: { include: { course: { select: { id: true, title: true, status: true } } }, orderBy: { courseId: "asc" } },
      },
    });
    const instructorBatchIds = batches.filter((batch) => instructorTenants.includes(batch.tenantId) && batch.memberships.some((membership) => membership.role === "INSTRUCTOR")).map((batch) => batch.id);
    const rosters = instructorBatchIds.length ? await this.prisma.batchMembership.findMany({
      where: { tenantId: { in: instructorTenants }, batchId: { in: instructorBatchIds }, role: "STUDENT" },
      include: { user: { select: { id: true, displayName: true } } },
      orderBy: [{ batchId: "asc" }, { userId: "asc" }],
    }) : [];
    return batches.map((batch) => ({
      ...batch,
      roster: rosters.filter((membership) => membership.batchId === batch.id).map((membership) => membership.user),
    }));
  }

  async create(actorId: string, tenantId: string, input: { name: string; code: string; description?: string; startsAt?: string | null; endsAt?: string | null }, requestId: string) {
    return this.prisma.$transaction(async (tx) => {
      const scope = await this.authorize(tx, actorId, tenantId, "batch.manage");
      if (scope.organizationKind !== "institution" && scope.organizationKind !== "program") throw new PrismaBatchError(422, "BATCH_REQUIRES_EDUCATION_ORGANIZATION");
      const name = input.name.trim();
      const code = input.code.trim().toUpperCase();
      if (!name || name.length > 120 || !/^[A-Z0-9][A-Z0-9_-]{1,39}$/.test(code)) throw new PrismaBatchError(422, "VALIDATION_ERROR");
      const startsAt = input.startsAt ? new Date(input.startsAt) : null;
      const endsAt = input.endsAt ? new Date(input.endsAt) : null;
      if ((startsAt && !Number.isFinite(startsAt.getTime())) || (endsAt && !Number.isFinite(endsAt.getTime())) || (startsAt && endsAt && endsAt <= startsAt)) throw new PrismaBatchError(422, "INVALID_BATCH_DATES");
      const existing = await tx.batch.findFirst({ where: { tenantId, code }, select: { id: true } });
      if (existing) throw new PrismaBatchError(409, "BATCH_CODE_EXISTS");
      const batch = await tx.batch.create({ data: { tenantId, name, code, description: (input.description ?? "").trim(), startsAt, endsAt, createdBy: actorId } });
      await tx.auditEvent.create({ data: { tenantId, actorId, action: "organization.batch.created", resourceType: "batch", resourceId: batch.id, requestId, metadata: { code } } });
      return batch;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  }

  async assignCourse(actorId: string, tenantId: string, batchId: string, courseId: string, requestId: string) {
    if (!ID.test(batchId) || !ID.test(courseId)) throw new PrismaBatchError(404, "NOT_FOUND");
    return this.prisma.$transaction(async (tx) => {
      await this.authorize(tx, actorId, tenantId, "batch.manage");
      const batch = await tx.batch.findFirst({ where: { id: batchId, tenantId, status: "active" }, select: { id: true } });
      const course = await tx.course.findFirst({ where: { id: courseId, tenantId, ownerScope: "organization" }, select: { id: true } });
      if (!batch || !course) throw new PrismaBatchError(404, "NOT_FOUND");
      try {
        const assignment = await tx.batchCourse.create({ data: { batchId, tenantId, courseId } });
        await this.syncBatchEnrollments(tx, tenantId, batchId, courseId);
        await tx.auditEvent.create({ data: { tenantId, actorId, action: "organization.batch.course_assigned", resourceType: "batch", resourceId: batchId, requestId, metadata: { courseId } } });
        return assignment;
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") throw new PrismaBatchError(409, "COURSE_ALREADY_ASSIGNED");
        throw error;
      }
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  }

  async assignMember(actorId: string, tenantId: string, batchId: string, userId: string, role: BatchMemberRole, requestId: string) {
    if (!ID.test(batchId) || !ID.test(userId)) throw new PrismaBatchError(404, "NOT_FOUND");
    return this.prisma.$transaction(async (tx) => {
      await this.authorize(tx, actorId, tenantId, "batch.manage");
      const batch = await tx.batch.findFirst({ where: { id: batchId, tenantId, status: "active" }, select: { id: true } });
      const membership = await tx.organizationMembership.findFirst({
        where: { tenantId, userId, status: "active", organization: { status: "active" }, roleBindings: { some: { role } } },
        select: { id: true },
      });
      if (!batch || !membership) throw new PrismaBatchError(404, "MEMBER_NOT_FOUND");
      const assigned = await tx.batchMembership.upsert({
        where: { batchId_userId: { batchId, userId } },
        create: { batchId, tenantId, userId, role },
        update: { tenantId, role },
      });
      if (role === "STUDENT") {
        const assignments = await tx.batchCourse.findMany({ where: { tenantId, batchId }, select: { courseId: true } });
        for (const assignment of assignments) await this.syncOneEnrollment(tx, tenantId, assignment.courseId, userId);
      }
      await tx.auditEvent.create({ data: { tenantId, actorId, action: "organization.batch.member_assigned", resourceType: "batch", resourceId: batchId, requestId, metadata: { userId, role } } });
      return assigned;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  }

  async removeMember(actorId: string, tenantId: string, batchId: string, userId: string, requestId: string) {
    if (!ID.test(batchId) || !ID.test(userId)) throw new PrismaBatchError(404, "NOT_FOUND");
    return this.prisma.$transaction(async (tx) => {
      await this.authorize(tx, actorId, tenantId, "batch.manage");
      const removed = await tx.batchMembership.deleteMany({ where: { batchId, tenantId, userId, batch: { tenantId } } });
      if (!removed.count) throw new PrismaBatchError(404, "NOT_FOUND");
      await tx.auditEvent.create({ data: { tenantId, actorId, action: "organization.batch.member_removed", resourceType: "batch", resourceId: batchId, requestId, metadata: { userId } } });
      return { removed: true };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  }

  async removeCourse(actorId: string, tenantId: string, batchId: string, courseId: string, requestId: string) {
    if (!ID.test(batchId) || !ID.test(courseId)) throw new PrismaBatchError(404, "NOT_FOUND");
    return this.prisma.$transaction(async (tx) => {
      await this.authorize(tx, actorId, tenantId, "batch.manage");
      const removed = await tx.batchCourse.deleteMany({ where: { batchId, tenantId, courseId, batch: { tenantId } } });
      if (!removed.count) throw new PrismaBatchError(404, "NOT_FOUND");
      await tx.auditEvent.create({ data: { tenantId, actorId, action: "organization.batch.course_removed", resourceType: "batch", resourceId: batchId, requestId, metadata: { courseId } } });
      return { removed: true };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  }

  private async syncBatchEnrollments(tx: Prisma.TransactionClient, tenantId: string, batchId: string, courseId: string) {
    const students = await tx.batchMembership.findMany({ where: { tenantId, batchId, role: "STUDENT" }, select: { userId: true } });
    for (const student of students) await this.syncOneEnrollment(tx, tenantId, courseId, student.userId);
  }

  private async syncOneEnrollment(tx: Prisma.TransactionClient, tenantId: string, courseId: string, studentId: string) {
    const course = await tx.course.findFirst({ where: { id: courseId, tenantId, ownerScope: "organization", status: "published" }, select: { id: true } });
    if (!course) return;
    const totalLessons = await tx.lesson.count({ where: { tenantId, courseId, status: "published" } });
    if (!totalLessons) return;
    await tx.enrollment.upsert({
      where: { tenantId_courseId_studentId: { tenantId, courseId, studentId } },
      create: { tenantId, courseId, studentId, status: "active", totalLessons, completedLessons: 0, progressPercent: 0 },
      // Preserve existing progress, completion, and revoked enrollment history.
      update: {},
    });
  }
}
