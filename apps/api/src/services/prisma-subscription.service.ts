import { Prisma, type PrismaClient } from "@prisma/client";

type PlanInput = { name: string; code: string; description?: string; active: boolean; studentLimit?: number | null; instructorLimit?: number | null; courseLimit?: number | null; storageLimitBytes?: number | null; features: string[] };
export class PrismaSubscriptionError extends Error {
  constructor(readonly status: 400 | 403 | 404 | 409, readonly code: string) { super(code); }
}

export class PrismaSubscriptionService {
  constructor(private readonly prisma: PrismaClient) {}
  private planView<T extends { storageLimitBytes: bigint | null }>(plan: T) { return { ...plan, storageLimitBytes: plan.storageLimitBytes?.toString() ?? null }; }
  listPlans() { return this.prisma.subscriptionPlan.findMany({ orderBy: [{ active: "desc" }, { name: "asc" }] }).then((rows) => rows.map((row) => this.planView(row))); }
  async savePlan(actorId: string, input: PlanInput, requestId: string, id?: string) {
    const data = { name: input.name, code: input.code.toLowerCase(), description: input.description ?? "", active: input.active, studentLimit: input.studentLimit ?? null, instructorLimit: input.instructorLimit ?? null, courseLimit: input.courseLimit ?? null, storageLimitBytes: input.storageLimitBytes == null ? null : BigInt(input.storageLimitBytes), features: [...new Set(input.features)] };
    return this.prisma.$transaction(async (tx) => {
      let plan;
      try { plan = id ? await tx.subscriptionPlan.update({ where: { id }, data }) : await tx.subscriptionPlan.create({ data }); }
      catch (error) { if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2025") throw new PrismaSubscriptionError(404, "NOT_FOUND"); if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") throw new PrismaSubscriptionError(409, "PLAN_CODE_EXISTS"); throw error; }
      await tx.auditEvent.create({ data: { actorId, action: id ? "subscription.plan.updated" : "subscription.plan.created", resourceType: "subscriptionPlan", resourceId: plan.id, requestId, metadata: { code: plan.code, active: plan.active } } });
      return this.planView(plan);
    });
  }
  async listSubscriptions() {
    return this.prisma.organizationSubscription.findMany({ include: { organization: { select: { id: true, name: true, kind: true, status: true } }, plan: true }, orderBy: { createdAt: "desc" }, take: 200 }).then((rows) => rows.map((row) => ({ ...row, status: this.effectiveStatus(row.status, row.endsAt), plan: this.planView(row.plan) })));
  }
  async assign(actorId: string, tenantId: string, planId: string, status: "TRIAL" | "ACTIVE" | "SUSPENDED", startsAt: string, endsAt: string | null, requestId: string) {
    const [organization, plan] = await Promise.all([
      this.prisma.organization.findUnique({ where: { id: tenantId }, select: { id: true } }),
      this.prisma.subscriptionPlan.findFirst({ where: { id: planId, active: true }, select: { id: true } }),
    ]);
    if (!organization || !plan) throw new PrismaSubscriptionError(404, "NOT_FOUND");
    if (endsAt && new Date(endsAt) <= new Date(startsAt)) throw new PrismaSubscriptionError(400, "INVALID_DATE_RANGE");
    return this.prisma.$transaction(async (tx) => {
      await tx.organizationSubscription.updateMany({ where: { tenantId, status: { in: ["TRIAL", "ACTIVE", "SUSPENDED"] } }, data: { status: "CANCELLED" } });
      const row = await tx.organizationSubscription.create({ data: { tenantId, planId, status, startsAt: new Date(startsAt), endsAt: endsAt ? new Date(endsAt) : null, assignedBy: actorId }, include: { plan: true } });
      await tx.auditEvent.create({ data: { tenantId, actorId, action: "subscription.assigned", resourceType: "organizationSubscription", resourceId: row.id, requestId, metadata: { planId, status, endsAt } } });
      return { ...row, plan: this.planView(row.plan) };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  }
  async updateStatus(actorId: string, subscriptionId: string, status: "TRIAL" | "ACTIVE" | "EXPIRED" | "SUSPENDED" | "CANCELLED", requestId: string) {
    const existing = await this.prisma.organizationSubscription.findUnique({ where: { id: subscriptionId }, select: { id: true, tenantId: true, status: true } });
    if (!existing) throw new PrismaSubscriptionError(404, "NOT_FOUND");
    return this.prisma.$transaction(async (tx) => {
      const row = await tx.organizationSubscription.update({ where: { id: subscriptionId }, data: { status }, include: { plan: true, organization: { select: { id: true, name: true, kind: true, status: true } } } });
      await tx.auditEvent.create({ data: { tenantId: existing.tenantId, actorId, action: "subscription.status.updated", resourceType: "organizationSubscription", resourceId: subscriptionId, requestId, metadata: { previousStatus: existing.status, status } } });
      return { ...row, plan: this.planView(row.plan) };
    });
  }
  private effectiveStatus(status: string, endsAt: Date | null) {
    const now = new Date();
    return ["TRIAL", "ACTIVE"].includes(status) && endsAt && endsAt <= now ? "EXPIRED" : status;
  }
  async organizationOverview(tenantId: string) {
    const subscription = await this.prisma.organizationSubscription.findFirst({ where: { tenantId }, include: { plan: true }, orderBy: [{ startsAt: "desc" }, { createdAt: "desc" }] });
    const [students, instructors, courses, bytes] = await Promise.all([
      this.prisma.organizationMembership.count({ where: { tenantId, status: "active", roleBindings: { some: { role: "STUDENT" } } } }),
      this.prisma.organizationMembership.count({ where: { tenantId, status: "active", roleBindings: { some: { role: "INSTRUCTOR" } } } }),
      this.prisma.course.count({ where: { tenantId } }),
      this.prisma.mediaAsset.aggregate({ where: { tenantId, deletedAt: null }, _sum: { sizeBytes: true } }),
    ]);
    return { subscription: subscription ? { ...subscription, status: this.effectiveStatus(subscription.status, subscription.endsAt), plan: this.planView(subscription.plan) } : null, usage: { students, instructors, courses, storageBytes: Number(bytes._sum.sizeBytes ?? 0n) } };
  }
  async assertCanAdd(tx: Prisma.TransactionClient, tenantId: string, kind: "STUDENT" | "INSTRUCTOR" | "COURSE", excludeUserId?: string) {
    const now = new Date();
    const subscription = await tx.organizationSubscription.findFirst({ where: { tenantId, status: { in: ["TRIAL", "ACTIVE"] }, startsAt: { lte: now }, OR: [{ endsAt: null }, { endsAt: { gt: now } }] }, include: { plan: true }, orderBy: { startsAt: "desc" } });
    if (!subscription) return;
    const current = kind === "COURSE"
      ? await tx.course.count({ where: { tenantId } })
      : await tx.organizationMembership.count({ where: { tenantId, status: "active", ...(excludeUserId ? { userId: { not: excludeUserId } } : {}), roleBindings: { some: { role: kind } } } }) + await tx.organizationInvitation.count({ where: { tenantId, status: "pending", expiresAt: { gt: now }, roleBindings: { some: { role: kind } } } });
    const limit = kind === "STUDENT" ? subscription.plan.studentLimit : kind === "INSTRUCTOR" ? subscription.plan.instructorLimit : subscription.plan.courseLimit;
    if (limit != null && current >= limit) throw new PrismaSubscriptionError(409, `${kind}_LIMIT_REACHED`);
  }
  async assertStorageAvailable(tx: Prisma.TransactionClient, tenantId: string, requestedBytes: number) {
    const now = new Date();
    const subscription = await tx.organizationSubscription.findFirst({ where: { tenantId, status: { in: ["TRIAL", "ACTIVE"] }, startsAt: { lte: now }, OR: [{ endsAt: null }, { endsAt: { gt: now } }] }, include: { plan: true }, orderBy: { startsAt: "desc" } });
    const limit = subscription?.plan.storageLimitBytes;
    if (!subscription || limit == null) return;
    const [stored, reserved] = await Promise.all([
      tx.mediaAsset.aggregate({ where: { tenantId, deletedAt: null }, _sum: { sizeBytes: true } }),
      tx.mediaUploadIntent.aggregate({ where: { tenantId, state: "pending", expiresAt: { gt: now } }, _sum: { expectedSizeBytes: true } }),
    ]);
    const used = (stored._sum.sizeBytes ?? 0n) + (reserved._sum.expectedSizeBytes ?? 0n);
    if (used + BigInt(requestedBytes) > limit) throw new PrismaSubscriptionError(409, "STORAGE_LIMIT_REACHED");
  }
}
