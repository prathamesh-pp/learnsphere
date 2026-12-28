import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, afterEach, test } from "node:test";
import type { OrganizationRole, PrismaClient } from "@prisma/client";
import { createPostgresTestPrisma } from "./postgres-test-helper.js";
import { PrismaSupportError, PrismaSupportService } from "../../src/services/prisma-support.service.js";
import { PrismaSubscriptionError, PrismaSubscriptionService } from "../../src/services/prisma-subscription.service.js";

const prisma = createPostgresTestPrisma("PG_ORGANIZATION_TEST_URL");
const users = new Set<string>();
const orgs = new Set<string>();
const plans = new Set<string>();

after(async () => prisma.$disconnect());
afterEach(async () => {
  const tenantIds = [...orgs]; const userIds = [...users];
  await prisma.supportTicket.deleteMany({ where: { OR: [{ requesterId: { in: userIds } }, ...(tenantIds.length ? [{ tenantId: { in: tenantIds } }] : [])] } });
  if (tenantIds.length) {
    await prisma.organizationSubscription.deleteMany({ where: { tenantId: { in: tenantIds } } });
    await prisma.organizationMembershipRole.deleteMany({ where: { membership: { tenantId: { in: tenantIds } } } });
    await prisma.organizationMembership.deleteMany({ where: { tenantId: { in: tenantIds } } });
    await prisma.auditEvent.deleteMany({ where: { OR: [{ actorId: { in: userIds } }, { tenantId: { in: tenantIds } }] } });
    await prisma.organization.deleteMany({ where: { id: { in: tenantIds } } });
  }
  if (plans.size) await prisma.subscriptionPlan.deleteMany({ where: { id: { in: [...plans] } } });
  if (userIds.length) {
    await prisma.auditEvent.deleteMany({ where: { actorId: { in: userIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  }
  users.clear(); orgs.clear(); plans.clear();
});

test("Phase 4 support persistence enforces ticket ownership, org-admin visibility, and cross-tenant isolation", async () => {
  const run = randomUUID().slice(0, 8);
  async function makeUser(label: string) {
    const user = await prisma.user.create({ data: { emailNormalized: `phase4-${label}-${run}@example.test`, displayName: label, status: "active" } });
    users.add(user.id); return user;
  }
  async function makeOrg(ownerId: string, slug: string, role: OrganizationRole) {
    const org = await prisma.organization.create({ data: { name: slug, slug: `${slug}-${run}`, kind: "institution", status: "active", createdBy: ownerId, memberships: { create: { userId: ownerId, status: "active", roleBindings: { create: [{ role }] } } } } });
    orgs.add(org.id); return org;
  }
  const student = await makeUser("student"); const orgAdmin = await makeUser("org-admin"); const otherAdmin = await makeUser("other-admin");
  const institute = await makeOrg(orgAdmin.id, "phase4-academy", "ORGANIZATION_ADMIN");
  const otherInstitute = await makeOrg(otherAdmin.id, "phase4-other", "ORGANIZATION_ADMIN");
  await prisma.organizationMembership.create({ data: { tenantId: institute.id, userId: student.id, status: "active", roleBindings: { create: [{ role: "STUDENT" }] } } });

  const support = new PrismaSupportService(prisma);
  const created = await support.create(student.id, { tenantId: institute.id, subject: "Cannot access a lesson", description: "My assigned lesson gives an access error.", category: "COURSE" });
  await support.reply(created.id, student.id, "I can reproduce this after signing in.");
  const persisted = await prisma.supportTicket.findUniqueOrThrow({ where: { id: created.id }, include: { replies: true } });
  assert.equal(persisted.replies.length, 2);
  assert.equal((await support.list(orgAdmin.id)).items.some((item) => item.id === created.id), true);
  assert.equal((await support.list(student.id)).items.length, 1);
  await assert.rejects(() => support.get(created.id, otherAdmin.id), (error: unknown) => error instanceof PrismaSupportError && error.status === 404);

  const unrelated = await support.create(otherAdmin.id, { tenantId: otherInstitute.id, subject: "Other institute issue", description: "This belongs to another organization.", category: "TECHNICAL" });
  assert.equal((await support.list(orgAdmin.id)).items.some((item) => item.id === unrelated.id), false);
});

test("Phase 4 subscription records persist and enforce assigned student-seat limits", async () => {
  const run = randomUUID().slice(0, 8);
  const admin = await prisma.user.create({ data: { emailNormalized: `phase4-plan-admin-${run}@example.test`, displayName: "Plan Admin", status: "active" } }); users.add(admin.id);
  const student = await prisma.user.create({ data: { emailNormalized: `phase4-plan-student-${run}@example.test`, displayName: "Plan Student", status: "active" } }); users.add(student.id);
  const organization = await prisma.organization.create({ data: { name: `Plan Academy ${run}`, slug: `plan-academy-${run}`, kind: "institution", status: "active", createdBy: admin.id, memberships: { create: { userId: student.id, status: "active", roleBindings: { create: [{ role: "STUDENT" }] } } } } }); orgs.add(organization.id);
  const subscriptions = new PrismaSubscriptionService(prisma);
  const plan = await subscriptions.savePlan(admin.id, { name: "Phase 4 Test", code: `phase4-${run}`, active: true, studentLimit: 1, instructorLimit: 2, courseLimit: 3, storageLimitBytes: 1024, features: ["support"] }, `phase4-plan-create-${run}`);
  plans.add(plan.id);
  const assigned = await subscriptions.assign(admin.id, organization.id, plan.id, "TRIAL", new Date(Date.now() - 1000).toISOString(), null, `phase4-plan-assign-${run}`);
  assert.equal(assigned.plan.code, plan.code);
  const overview = await subscriptions.organizationOverview(organization.id);
  assert.equal(overview.subscription?.status, "TRIAL");
  assert.equal(overview.usage.students, 1);
  await assert.rejects(() => subscriptions.assertCanAdd(prisma as never, organization.id, "STUDENT"), (error: unknown) => error instanceof PrismaSubscriptionError && error.code === "STUDENT_LIMIT_REACHED");
  const stored = await prisma.organizationSubscription.findUniqueOrThrow({ where: { id: assigned.id } });
  assert.equal(stored.planId, plan.id);
});
