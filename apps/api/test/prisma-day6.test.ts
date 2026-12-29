import assert from "node:assert/strict";
import test from "node:test";
import type { PrismaClient } from "@prisma/client";
import { PrismaCourseError, PrismaCourseService } from "../src/services/prisma-course.service.js";
import { PrismaOrganizationError, PrismaOrganizationService } from "../src/services/prisma-organization.service.js";
import { sha256 } from "../src/security/auth-crypto.js";

test("PrismaOrganizationService acceptInvitation enforces email match, expiry, and atomic claim", async () => {
  const token = "invite-token-12345";
  const inviteRow = {
    id: "inv-1",
    tenantId: "org-1",
    emailNormalized: "invited@example.com",
    tokenHash: sha256(token),
    invitedBy: "admin-1",
    status: "pending",
    expiresAt: new Date(Date.now() + 60_000),
    roleBindings: [{ role: "INSTRUCTOR" }],
  };
  let accepted = false;
  const fakeTx = {
    organization: { findFirst: async () => ({ kind: "institution" }) },
    organizationInvitation: {
      findUnique: async () => ({ ...inviteRow }),
      update: async () => ({}),
      updateMany: async () => {
        if (accepted) return { count: 0 };
        accepted = true;
        return { count: 1 };
      },
    },
    user: {
      findFirst: async ({ where }: { where: { id: string } }) =>
        where.id === "user-ok"
          ? { emailNormalized: "invited@example.com" }
          : { emailNormalized: "other@example.com" },
    },
    organizationMembership: {
      upsert: async () => ({ id: "mem-1" }),
    },
    organizationMembershipRole: {
      deleteMany: async () => ({ count: 1 }),
      createMany: async () => ({ count: 1 }),
    },
    auditEvent: {
      create: async () => ({}),
    },
  };
  const prisma = { $transaction: async (fn: (tx: typeof fakeTx) => Promise<unknown>) => fn(fakeTx) } as unknown as PrismaClient;
  const service = new PrismaOrganizationService(prisma);

  await assert.rejects(
    () => service.acceptInvitation("user-wrong", token, "req-1"),
    (err: unknown) => err instanceof PrismaOrganizationError && err.code === "FORBIDDEN",
  );
  const res = await service.acceptInvitation("user-ok", token, "req-2");
  assert.equal(res.organizationId, "org-1");
  assert.deepEqual(res.roles, ["INSTRUCTOR"]);

  // Second claim fails
  await assert.rejects(
    () => service.acceptInvitation("user-ok", token, "req-3"),
    (err: unknown) => err instanceof PrismaOrganizationError && err.code === "INVITATION_INVALID",
  );
});

test("PrismaOrganizationService removeMember enforces LAST_OWNER protection", async () => {
  const fakeTx = {
    organization: { findFirst: async () => ({ kind: "institution" }) },
    organizationMembership: {
      findFirst: async ({ where }: { where: { userId: string } }) =>
        where.userId === "admin-1"
          ? { id: "m-1", roleBindings: [{ role: "ORGANIZATION_ADMIN" }] }
          : { id: "m-1", roleBindings: [{ role: "ORGANIZATION_ADMIN" }] },
      count: async () => 1,
    },
  };
  const prisma = { $transaction: async (fn: (tx: typeof fakeTx) => Promise<unknown>) => fn(fakeTx) } as unknown as PrismaClient;
  const service = new PrismaOrganizationService(prisma);
  await assert.rejects(
    () => service.removeMember("admin-1", "org-1", "admin-1", "req-1"),
    (err: unknown) => err instanceof PrismaOrganizationError && err.code === "LAST_OWNER",
  );
});

test("PrismaOrganizationService lists pending invitations and tenant-scopes revocation", async () => {
  const invitation = { id: "inv-1", emailNormalized: "member@example.test", status: "pending", expiresAt: new Date(Date.now() + 60_000), createdAt: new Date(), roleBindings: [{ role: "INSTRUCTOR" }] };
  const invitations = [invitation];
  const fakeTx = {
    organizationMembership: { findFirst: async ({ where }: { where: { userId: string } }) => where.userId === "admin-1" ? { roleBindings: [{ role: "ORGANIZATION_ADMIN" }] } : null },
    organizationInvitation: { updateMany: async ({ where, data }: { where: { id: string; tenantId: string }; data: { status: string } }) => { const row = invitations.find((item) => item.id === where.id); if (!row || where.tenantId !== "org-1" || row.status !== "pending") return { count: 0 }; row.status = data.status; return { count: 1 }; } },
    auditEvent: { create: async () => ({}) },
  };
  const fakePrisma = {
    organizationMembership: fakeTx.organizationMembership,
    organizationInvitation: {
      updateMany: async () => ({ count: 0 }),
      findMany: async () => invitations,
    },
    $transaction: async (fn: (tx: typeof fakeTx) => Promise<unknown>) => fn(fakeTx),
  } as unknown as PrismaClient;
  const service = new PrismaOrganizationService(fakePrisma);
  assert.equal((await service.listInvitations("admin-1", "org-1"))[0]?.status, "pending");
  await assert.rejects(service.listInvitations("outside-tenant", "org-1"), (error: unknown) => error instanceof PrismaOrganizationError && error.code === "NOT_FOUND");
  await assert.rejects(service.revokeInvitation("outside-tenant", "org-1", "inv-1", "req-1"), (error: unknown) => error instanceof PrismaOrganizationError && error.code === "NOT_FOUND");
  await service.revokeInvitation("admin-1", "org-1", "inv-1", "req-1");
  assert.equal((await service.listInvitations("admin-1", "org-1"))[0]?.status, "revoked");
});

test("PrismaCourseService enforces course permissions, publish rules, anti-fraud video cap, and completion threshold", async () => {
  const originalCompletedAt = new Date("2026-12-01T00:00:00.000Z");
  let savedProgress = { watchedSeconds: 0, lastPositionSeconds: 0, lastHeartbeatAt: new Date(Date.now() - 10_000), isComplete: false, completedAt: null as Date | null };

  const fakeTx = {
    organizationMembership: {
      findFirst: async ({ where }: { where: { userId: string } }) =>
        where.userId === "student-1"
          ? { id: "m-s", roleBindings: [{ role: "STUDENT" }] }
          : { id: "m-i", roleBindings: [{ role: "INSTRUCTOR" }] },
    },
    course: {
      findFirst: async () => ({ id: "course-1", tenantId: "org-1", ownerId: "inst-1", status: "draft", pricingMode: "FREE", sections: [] }),
    },
    lesson: {
      count: async () => 0,
      findMany: async () => [],
      findFirst: async () => ({ id: "lesson-1", tenantId: "org-1", courseId: "course-1", contentType: "video", contentData: { durationSeconds: 100 }, estimatedDurationMinutes: 2, status: "published" }),
    },
    enrollment: {
      findFirst: async () => ({ id: "enr-1", tenantId: "org-1", courseId: "course-1", studentId: "student-1", status: "active" }),
      update: async ({ data }: { data: { completedLessons: number; totalLessons: number; progressPercent: number } }) => data,
    },
    lessonProgress: {
      findUnique: async () => savedProgress,
      upsert: async ({ create, update }: { create: typeof savedProgress; update: Partial<typeof savedProgress> }) => {
        savedProgress = { ...savedProgress, ...create, ...update };
        return savedProgress;
      },
      count: async () => 1,
    },
  };

  const prisma = { $transaction: async (fn: (tx: typeof fakeTx) => Promise<unknown>) => fn(fakeTx), enrollment: { findUnique: async () => null } } as unknown as PrismaClient;
  const service = new PrismaCourseService(prisma);

  // Student cannot create course
  await assert.rejects(
    () => service.createCourse("student-1", "org-1", { title: "T", slug: "t", shortDescription: "S", description: "D", category: "Cat", difficulty: "beginner" }, "req-1"),
    (err: unknown) => err instanceof PrismaCourseError && err.code === "FORBIDDEN",
  );

  // Cannot publish course with 0 lessons
  await assert.rejects(
    () => service.publishCourse("inst-1", "course-1", "req-2"),
    (err: unknown) => err instanceof PrismaCourseError && err.status === 422 && err.code === "COURSE_REQUIRES_LESSONS",
  );

  // Anti-fraud video heartbeat: seeking directly to 95s after 10s elapsed credits <= 12.5s
  const progressAfterSeek = await service.recordVideoProgress("student-1", "course-1", "lesson-1", 95);
  assert.equal(progressAfterSeek.watchedSeconds <= 13, true);

  // Completion blocked before 90% threshold (90s of 100s)
  await assert.rejects(
    () => service.completeLesson("student-1", "course-1", "lesson-1"),
    (err: unknown) => err instanceof PrismaCourseError && err.code === "VIDEO_WATCH_THRESHOLD_NOT_MET",
  );

  // Once threshold met, completion succeeds and preserves existing completedAt
  savedProgress = { ...savedProgress, watchedSeconds: 95, isComplete: true, completedAt: originalCompletedAt };
  fakeTx.lesson.count = async () => 2;
  const completed = await service.completeLesson("student-1", "course-1", "lesson-1");
  assert.equal(completed.progress.completedAt?.getTime(), originalCompletedAt.getTime());
  assert.equal(completed.enrollment.progressPercent, 50);
});
