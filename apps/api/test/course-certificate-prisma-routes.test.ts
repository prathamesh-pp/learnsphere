import assert from "node:assert/strict";
import test from "node:test";
import type { PrismaClient } from "@prisma/client";
import { PrismaCertificateService } from "../src/services/prisma-certificate.service.js";
import { PrismaCourseError, PrismaCourseService } from "../src/services/prisma-course.service.js";

test("Prisma course writes reject users without course ownership permission", async () => {
  const tx = {
    course: { findFirst: async () => ({ id: "course-1", tenantId: "org-1", ownerId: "instructor-1", status: "draft", sections: [] }) },
    organizationMembership: { findFirst: async () => ({ id: "member-1", roleBindings: [{ role: "STUDENT" }] }) },
  };
  const prisma = { $transaction: async (fn: (client: typeof tx) => Promise<unknown>) => fn(tx) } as unknown as PrismaClient;
  const service = new PrismaCourseService(prisma);
  await assert.rejects(
    () => service.updateCourse("student-1", "course-1", { title: "changed" }, "req-1"),
    (error: unknown) => error instanceof PrismaCourseError && error.status === 403,
  );
});

test("deleting a lesson queues external-media cleanup and recalculates enrollment progress transactionally", async () => {
  let assetCleanupQueued = false;
  let intentExpired = false;
  let enrollmentProgress: Record<string, unknown> | undefined;
  let publishedCountCalls = 0;
  const tx = {
    course: {
      findFirst: async () => ({ id: "course-1", tenantId: "org-1", ownerId: "instructor-1", status: "published", sections: [] }),
      update: async () => ({}),
    },
    organizationMembership: { findFirst: async () => ({ id: "member-1", roleBindings: [{ role: "INSTRUCTOR" }] }) },
    lesson: {
      findFirst: async () => ({ id: "lesson-1", status: "published" }),
      count: async () => (++publishedCountCalls === 1 ? 3 : 2),
      delete: async () => ({}),
      findMany: async () => [],
      aggregate: async () => ({ _sum: { estimatedDurationMinutes: 10 } }),
    },
    mediaAsset: { updateMany: async ({ where }: { where: { state: string } }) => { assetCleanupQueued = where.state === "ready"; return { count: 1 }; } },
    mediaUploadIntent: { updateMany: async ({ data }: { data: { state: string; expiresAt: Date } }) => { intentExpired = data.state === "failed"; return { count: 1 }; } },
    lessonProgress: { deleteMany: async () => ({}), count: async () => 1 },
    enrollment: {
      findMany: async () => [{ id: "enrollment-1", studentId: "student-1" }],
      update: async ({ data }: { data: Record<string, unknown> }) => { enrollmentProgress = data; return {}; },
    },
    auditEvent: { create: async () => ({}) },
  };
  const prisma = { $transaction: async (fn: (client: typeof tx) => Promise<unknown>) => fn(tx) } as unknown as PrismaClient;
  await new PrismaCourseService(prisma).deleteLesson("instructor-1", "course-1", "lesson-1", "req-delete");
  assert.equal(assetCleanupQueued, true);
  assert.equal(intentExpired, true);
  assert.deepEqual(enrollmentProgress, { totalLessons: 2, completedLessons: 1, progressPercent: 50, progressVersion: { increment: 1 } });
});

test("certificate revocation checks course ownership, audits once, and returns no verification code", async () => {
  let updateData: Record<string, unknown> | undefined;
  let auditCount = 0;
  const certificate = {
    id: "cert-row",
    certificateId: "LS-123",
    status: "ISSUED",
    issuedAt: new Date("2026-12-01T00:00:00Z"),
    completedAt: new Date("2026-11-30T00:00:00Z"),
    expiresAt: null,
    revokedAt: null,
    snapshot: { studentDisplayName: "Learner", courseTitle: "Course", organizationName: "Org", issuerDisplayName: "Instructor" },
  };
  const tx = {
    course: { findFirst: async () => ({ id: "course-1", tenantId: "org-1", ownerId: "instructor-1", ownerScope: "organization" }) },
    organizationMembership: { findFirst: async () => ({ id: "member-1", roleBindings: [{ role: "INSTRUCTOR" }] }) },
    certificate: {
      findFirst: async () => certificate,
      update: async ({ data, select }: { data: Record<string, unknown>; select: Record<string, boolean> }) => {
        updateData = data;
        return Object.fromEntries(Object.keys(select).map((field) => [field, field === "status" ? data.status : (certificate as Record<string, unknown>)[field]]));
      },
    },
    auditEvent: { create: async () => { auditCount++; return {}; } },
  };
  const prisma = { $transaction: async (fn: (client: typeof tx) => Promise<unknown>) => fn(tx) } as unknown as PrismaClient;
  const result = await new PrismaCertificateService(prisma).revokeCertificate("instructor-1", "course-1", "LS-123", "fraud review", "req-2");
  assert.equal(updateData?.status, "REVOKED");
  assert.equal(auditCount, 1);
  assert.equal(result.status, "REVOKED");
  assert.equal("verificationCode" in result, false);
  assert.equal("verificationCodeHash" in result, false);
});

test("student certificate listings expose only the student's verification code", async () => {
  let selected: Record<string, boolean> | undefined;
  const prisma = {
    certificate: { findMany: async ({ select }: { select: Record<string, boolean> }) => { selected = select; return [{ certificateId: "LS-1", status: "ISSUED", issuedAt: new Date(), completedAt: new Date(), expiresAt: null, revokedAt: null, snapshot: { studentDisplayName: "Learner", courseTitle: "Course", organizationName: "Org", issuerDisplayName: "Instructor" }, verificationCode: "private-code" }]; } },
  } as unknown as PrismaClient;
  const result = await new PrismaCertificateService(prisma).studentCertificates("student-1");
  assert.equal(selected?.verificationCode, true);
  assert.equal(selected?.verificationCodeHash, undefined);
  assert.equal(result[0]?.verificationCode, "private-code");
  assert.equal("verificationCodeHash" in (result[0] ?? {}), false);
});
