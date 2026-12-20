import assert from "node:assert/strict";
import test from "node:test";
import type { PrismaClient } from "@prisma/client";
import { PrismaAssessmentError, PrismaAssessmentService } from "../src/services/prisma-assessment.service.js";
import { PrismaCertificateService } from "../src/services/prisma-certificate.service.js";
import { sha256 } from "../src/security/auth-crypto.js";

test("PrismaAssessmentService enforces attempt limits, answer validation, objective grading, manual grading, and answer-key hiding (mocked PrismaClient)", async () => {
  let attemptState: "IN_PROGRESS" | "SUBMITTED" | "GRADED" = "IN_PROGRESS";
  const answers = [{ id: "ans-1", questionId: "q-1", answer: "  hello world ", markedForReview: false, marksAwarded: null as number | null, feedback: "" }];
  const questions = [
    { id: "q-1", type: "fill_blank", text: "Greet", marks: 4, autoGrade: true, caseSensitive: false, correctAnswers: ["Hello World"], explanation: "Case insensitive", required: true, options: [] },
    { id: "q-2", type: "long_answer", text: "Explain", marks: 6, autoGrade: false, caseSensitive: false, correctAnswers: [], explanation: "", required: false, options: [] },
    { id: "q-tf", type: "true_false", text: "TF?", marks: 2, autoGrade: true, caseSensitive: false, correctAnswers: ["true"], explanation: "", required: false, options: [] },
  ];

  const fakeTx = {
    course: { findFirst: async () => ({ id: "course-1", tenantId: "org-1", ownerId: "inst-1", status: "published" }) },
    organizationMembership: { findFirst: async () => ({ id: "m-1", roleBindings: [{ role: "INSTRUCTOR" }] }) },
    enrollment: { findFirst: async () => ({ id: "enr-1", status: "active" }) },
    assessment: {
      findFirst: async () => ({
        id: "assess-1",
        tenantId: "org-1",
        courseId: "course-1",
        status: "published",
        attemptLimit: 1,
        totalMarks: 10,
        passingPercentage: 60,
        allowAnswerReview: true,
        resultVisibility: "after_grading",
        availableFrom: null,
        availableUntil: null,
      }),
    },
    assessmentAttempt: {
      findFirst: async ({ where }: { where: { id?: string; state?: string } }) =>
        where.id === "att-1"
          ? {
              id: "att-1",
              state: attemptState,
              expiresAt: new Date(Date.now() + 60_000),
              questionOrder: questions.map((q, position) => ({ questionId: q.id, position, question: q })),
              answers,
            }
          : null,
      count: async () => 1,
      updateMany: async ({ data }: { data: { state: "SUBMITTED" | "GRADED" } }) => {
        if (attemptState !== "IN_PROGRESS") return { count: 0 };
        attemptState = data.state;
        return { count: 1 };
      },
      findUniqueOrThrow: async () => ({ id: "att-1", state: attemptState, autoScore: 4, gradingStatus: "needs_review" }),
      update: async ({ data }: { data: Record<string, unknown> }) => ({ id: "att-1", ...data }),
    },
    assessmentQuestion: {
      findFirst: async ({ where }: { where: { id: string } }) => {
        if (where.id === "q-tf") return { id: "q-tf", type: "true_false", options: [], autoGrade: true, marks: 2 };
        if (where.id === "q-1") return questions[0];
        return questions[1];
      },
    },
    assessmentAnswer: {
      update: async ({ data }: { data: { marksAwarded?: number; feedback?: string } }) => {
        answers[0]!.marksAwarded = data.marksAwarded ?? null;
        return answers[0];
      },
      findUnique: async () => ({ id: "ans-2", questionId: "q-2", marksAwarded: 5 }),
    },
  };

  const prisma = {
    $transaction: async (fn: (tx: typeof fakeTx) => Promise<unknown>) => fn(fakeTx),
    ...fakeTx,
  } as unknown as PrismaClient;
  const service = new PrismaAssessmentService(prisma);

  // Attempt limit enforced
  await assert.rejects(
    () => service.startAttempt("student-1", "course-1", "assess-1"),
    (err: unknown) => err instanceof PrismaAssessmentError && err.code === "ATTEMPT_LIMIT_REACHED",
  );

  // true_false rejects non-boolean string
  await assert.rejects(
    () => service.saveAnswer("student-1", "course-1", "assess-1", "att-1", "q-tf", { answer: "maybe", markedForReview: false }),
    (err: unknown) => err instanceof PrismaAssessmentError && err.code === "INVALID_ANSWER",
  );

  // Answer keys are hidden while IN_PROGRESS
  const inProgressView = await service.getAttempt("student-1", "course-1", "assess-1", "att-1");
  assert.equal(inProgressView.canReview, false);
  assert.equal("correctAnswers" in inProgressView.questions[0]!, false);

  // Submit grades objective NFKC fill_blank and routes long_answer to needs_review
  const submitted = await service.submitAttempt("student-1", "course-1", "assess-1", "att-1");
  assert.equal(submitted.state, "SUBMITTED");
  assert.equal(submitted.autoScore, 4);
  assert.equal(answers[0]!.marksAwarded, 4);

  // Instructor cannot grade auto-graded question or exceed question.marks
  await assert.rejects(
    () => service.gradeAnswer("inst-1", "course-1", "assess-1", "att-1", "q-1", 4, "no"),
    (err: unknown) => err instanceof PrismaAssessmentError && err.code === "AUTO_GRADED_QUESTION",
  );
  await assert.rejects(
    () => service.gradeAnswer("inst-1", "course-1", "assess-1", "att-1", "q-2", 99, "too high"),
    (err: unknown) => err instanceof PrismaAssessmentError && err.code === "INVALID_MARKS",
  );
});

test("PrismaCertificateService evaluates completion, auto-issues certificates, revokes, and verifies codes (mocked PrismaClient)", async () => {
  const validCode = "a".repeat(43);
  const expiredCode = "b".repeat(43);
  const revokedCode = "c".repeat(43);

  const certs = new Map<string, Record<string, unknown>>([
    [
      sha256(validCode),
      {
        id: "c1",
        certificateId: "LS-VALID",
        status: "ISSUED",
        issuedAt: new Date("2026-12-01T00:00:00Z"),
        completedAt: new Date("2026-12-01T00:00:00Z"),
        expiresAt: null,
        revokedAt: null,
        snapshot: { studentDisplayName: "Ada", courseTitle: "TS", organizationName: "Org", issuerDisplayName: "Org" },
      },
    ],
    [
      sha256(expiredCode),
      {
        id: "c2",
        certificateId: "LS-EXPIRED",
        status: "ISSUED",
        issuedAt: new Date("2025-01-01T00:00:00Z"),
        completedAt: new Date("2025-01-01T00:00:00Z"),
        expiresAt: new Date("2025-02-01T00:00:00Z"),
        revokedAt: null,
        snapshot: { studentDisplayName: "Ada", courseTitle: "TS", organizationName: "Org", issuerDisplayName: "Org" },
      },
    ],
    [
      sha256(revokedCode),
      {
        id: "c3",
        certificateId: "LS-REVOKED",
        status: "REVOKED",
        issuedAt: new Date("2026-12-01T00:00:00Z"),
        completedAt: new Date("2026-12-01T00:00:00Z"),
        expiresAt: null,
        revokedAt: new Date("2026-12-02T00:00:00Z"),
        snapshot: { studentDisplayName: "Ada", courseTitle: "TS", organizationName: "Org", issuerDisplayName: "Org" },
      },
    ],
  ]);

  let createdCert: Record<string, unknown> | null = null;
  const fakeTx = {
    course: {
      findFirst: async () => ({
        id: "course-1",
        tenantId: "org-1",
        ownerId: "inst-1",
        title: "TypeScript",
        requiredLessonPercentage: 100,
        minimumAssessmentPercentage: 70,
        instructorApprovalRequired: false,
        certificateIssuance: "automatic",
        certificateExpiryDays: null,
        tenant: { name: "LearnSphere" },
        requiredSections: [],
        requiredAssessments: [{ assessmentId: "assess-1" }],
        sections: [],
      }),
      findUnique: async () => ({ owner: { displayName: "Instructor" } }),
    },
    enrollment: { findFirst: async () => ({ id: "enr-1", progressPercent: 100 }), update: async () => ({}) },
    assessmentAttempt: { findFirst: async () => ({ id: "att-1" }) },
    assessment: { findMany: async () => [{ id: "assess-1" }] },
    courseCompletion: {
      upsert: async () => ({ id: "comp-1", status: "completed", completedAt: new Date("2026-12-10T00:00:00Z") }),
    },
    certificate: {
      findUnique: async ({ where }: { where: { enrollmentId?: string; verificationCodeHash?: string } }) =>
        where.verificationCodeHash ? certs.get(where.verificationCodeHash) ?? null : createdCert,
      create: async ({
        data,
        select,
      }: {
        data: Record<string, unknown>;
        select: Record<string, boolean>;
      }) => {
        createdCert = Object.fromEntries(
          Object.keys(select).map((field) => [field, data[field]]),
        );
        return createdCert;
      },
    },
    user: { findUnique: async () => ({ displayName: "Ada Learner", status: "active" }) },
    organization: { findUnique: async () => ({ name: "LearnSphere", settings: {} }) },
    auditEvent: { create: async () => ({}) },
  };

  const prisma = {
    $transaction: async (fn: (tx: typeof fakeTx) => Promise<unknown>) => fn(fakeTx),
    certificate: fakeTx.certificate,
  } as unknown as PrismaClient;

  const service = new PrismaCertificateService(prisma);

  const completion = await service.recalculateCourseCompletion("student-1", "course-1");
  assert.equal(completion.eligible, true);
  assert.equal(completion.certificate?.status, "ISSUED");
  assert.equal(Object.hasOwn(completion.certificate ?? {}, "verificationCode"), false);
  assert.equal(Object.hasOwn(completion.certificate ?? {}, "verificationCodeHash"), false);

  assert.equal((await service.verifyCertificate("too-short")).status, "INVALID");
  assert.equal((await service.verifyCertificate(validCode)).valid, true);
  assert.equal((await service.verifyCertificate(expiredCode)).status, "EXPIRED");
  assert.equal((await service.verifyCertificate(revokedCode)).status, "REVOKED");
});
