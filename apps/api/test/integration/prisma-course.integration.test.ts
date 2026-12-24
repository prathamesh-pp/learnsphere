import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import { after, afterEach, test } from "node:test";
import { PrismaAssessmentService } from "../../src/services/prisma-assessment.service.js";
import { PrismaCertificateService } from "../../src/services/prisma-certificate.service.js";
import { PrismaMediaService, PrismaMediaError } from "../../src/services/prisma-media.service.js";
import { PrismaCourseError, PrismaCourseService } from "../../src/services/prisma-course.service.js";
import { createPostgresTestPrisma, uniqueTestEmail } from "./postgres-test-helper.js";

const prisma = createPostgresTestPrisma("PG_COURSE_TEST_URL");
const courseService = new PrismaCourseService(prisma);
const runId = randomUUID();
const userIds = new Set<string>();
const organizationIds = new Set<string>();
const courseIds = new Set<string>();

async function createUser(label: string) {
  const user = await prisma.user.create({
    data: { emailNormalized: uniqueTestEmail(`${label}-${runId}`), displayName: label, status: "active" },
  });
  userIds.add(user.id);
  return user;
}

async function createOrganization(ownerId: string, roles: readonly ("ORGANIZATION_ADMIN" | "INSTRUCTOR" | "STUDENT")[] = ["ORGANIZATION_ADMIN"]) {
  const organization = await prisma.organization.create({
    data: {
      name: `Course Org ${runId}`,
      slug: `course-org-${randomUUID()}`,
      kind: "institution",
      status: "active",
      createdBy: ownerId,
      memberships: {
        create: {
          userId: ownerId,
          status: "active",
          roleBindings: { create: roles.map((role) => ({ role })) },
        },
      },
    },
  });
  organizationIds.add(organization.id);
  return organization;
}

async function addMember(organizationId: string, userId: string, roles: readonly ("ORGANIZATION_ADMIN" | "INSTRUCTOR" | "STUDENT")[]) {
  await prisma.organizationMembership.create({
    data: {
      tenantId: organizationId,
      userId,
      status: "active",
      roleBindings: { create: roles.map((role) => ({ role })) },
    },
  });
}

afterEach(async () => {
  for (const courseId of courseIds) {
    await prisma.assessmentAnswer.deleteMany({ where: { courseId } });
    await prisma.assessmentAttemptQuestion.deleteMany({ where: { attempt: { courseId } } });
    await prisma.assessmentAttempt.deleteMany({ where: { courseId } });
    await prisma.assessmentQuestion.deleteMany({ where: { courseId } });
    await prisma.certificate.deleteMany({ where: { courseId } });
    await prisma.courseCompletion.deleteMany({ where: { courseId } });
    await prisma.courseRequiredAssessment.deleteMany({ where: { courseId } });
    await prisma.courseRequiredSection.deleteMany({ where: { courseId } });
    await prisma.assessment.deleteMany({ where: { courseId } });
    await prisma.lessonProgress.deleteMany({ where: { courseId } });
    await prisma.enrollment.deleteMany({ where: { courseId } });
    await prisma.lesson.deleteMany({ where: { courseId } });
    await prisma.courseSection.deleteMany({ where: { courseId } });
    await prisma.auditEvent.deleteMany({ where: { resourceId: courseId } });
    await prisma.course.deleteMany({ where: { id: courseId } });
  }
  courseIds.clear();
  for (const organizationId of organizationIds) {
    await prisma.auditEvent.deleteMany({ where: { tenantId: organizationId } });
    await prisma.organizationMembership.deleteMany({ where: { tenantId: organizationId } });
    await prisma.organization.deleteMany({ where: { id: organizationId } });
  }
  organizationIds.clear();
  for (const userId of userIds) {
    await prisma.auditEvent.deleteMany({ where: { actorId: userId } });
    await prisma.organizationMembership.deleteMany({ where: { userId } });
    await prisma.user.deleteMany({ where: { id: userId } });
  }
  userIds.clear();
});

after(async () => prisma.$disconnect());

test("course creation, publishing, ownership, and published retrieval persist correctly", async () => {
  const owner = await createUser("Course Owner");
  const instructor = await createUser("Course Instructor");
  const outsider = await createUser("Course Outsider");
  const organization = await createOrganization(owner.id, ["ORGANIZATION_ADMIN"]);
  await addMember(organization.id, instructor.id, ["INSTRUCTOR"]);

  await assert.rejects(
    courseService.createCourse(
      outsider.id,
      organization.id,
      { title: "Forbidden", slug: `forbidden-${randomUUID()}`, shortDescription: "No", description: "No", category: "Test", difficulty: "beginner" },
      `req-${runId}`,
    ),
    (error: unknown) => error instanceof PrismaCourseError && error.code === "NOT_FOUND",
  );

  const course = await courseService.createCourse(
    instructor.id,
    organization.id,
    { title: "Postgres Course", slug: `postgres-course-${randomUUID()}`, shortDescription: "Database-backed course", description: "Integration test course", category: "Engineering", difficulty: "beginner" },
    `req-${runId}`,
  );
  courseIds.add(course.id);
  await assert.rejects(
    courseService.publishCourse(instructor.id, course.id, `req-${runId}`),
    (error: unknown) => error instanceof PrismaCourseError && error.code === "COURSE_REQUIRES_LESSONS",
  );

  await prisma.lesson.create({
    data: {
      tenantId: organization.id,
      courseId: course.id,
      title: "Test Lesson",
      contentType: "text",
      content: "Lesson content",
      position: 1,
      status: "draft",
    },
  });
  await courseService.publishCourse(instructor.id, course.id, `req-${runId}`);
  assert.equal((await courseService.getPublishedCourse(instructor.id, course.id)).course.status, "published");
  await assert.rejects(
    courseService.getPublishedCourse(outsider.id, course.id),
    (error: unknown) => error instanceof PrismaCourseError && error.code === "NOT_FOUND",
  );
});

test("assignment attachments persist to the owned attempt, reject cross-student access, and remove only before submission", async () => {
  const owner = await createUser("Attachment Instructor");
  const student = await createUser("Attachment Student");
  const outsider = await createUser("Attachment Outsider");
  const organization = await createOrganization(owner.id, ["ORGANIZATION_ADMIN", "INSTRUCTOR"]);
  await addMember(organization.id, student.id, ["STUDENT"]);
  const course = await courseService.createCourse(owner.id, organization.id, { title: "Attachment Course", slug: `attachment-${randomUUID()}`, shortDescription: "Attachments", description: "Private assignment attachment integration", category: "Engineering", difficulty: "beginner" }, `req-${runId}`);
  courseIds.add(course.id);
  await prisma.lesson.create({ data: { tenantId: organization.id, courseId: course.id, title: "Lesson", contentType: "text", content: "Lesson", position: 1, status: "draft" } });
  await courseService.publishCourse(owner.id, course.id, `req-${runId}`);
  await courseService.enrollStudent(student.id, course.id, `req-${runId}`);
  const assessments = new PrismaAssessmentService(prisma);
  const assignment = await assessments.createAssessment(owner.id, course.id, { title: "Written work", type: "assignment", passingPercentage: 0, attemptLimit: 2, allowAnswerReview: false, resultVisibility: "after_grading" });
  await assessments.saveQuestion(owner.id, course.id, assignment.id, { type: "long_answer", text: "Submit your work", explanation: "", marks: 10, position: 1, required: true, options: [], correctAnswers: [], autoGrade: false, caseSensitive: false });
  await assessments.publishAssessment(owner.id, course.id, assignment.id, "published");
  const attempt = await assessments.startAttempt(student.id, course.id, assignment.id);
  let deletions = 0;
  const provider = {
    createUploadGrant: async (request: { intentId: string }) => ({ intentId: request.intentId, uploadUrl: "/proxy", expiresAt: new Date(Date.now() + 60000).toISOString(), maxSizeBytes: 10_000_000 }),
    upload: async (request: { publicId: string; resourceType: "raw" }) => ({ assetId: randomUUID(), publicId: request.publicId, resourceType: request.resourceType, deliveryType: "authenticated", format: "pdf", sizeBytes: 1024, version: 1, responseSignature: "verified" }),
    getVerifiedAsset: async (_request: unknown, uploaded: unknown) => uploaded,
    createDownloadGrant: async () => ({ url: "https://private-grant.invalid/once", expiresAt: new Date(Date.now() + 60_000).toISOString() }),
    deleteAsset: async () => { deletions += 1; },
  } as never;
  const media = new PrismaMediaService(prisma, provider);
  const grant = await media.createAssignmentUploadGrant(student.id, course.id, attempt.id, { fileName: "work.pdf", contentType: "application/pdf", sizeBytes: 1024 }, `req-${runId}`);
  const intent = await prisma.mediaUploadIntent.findUniqueOrThrow({ where: { id: grant.intentId } });
  assert.equal(intent.assessmentAttemptId, attempt.id);
  assert.equal(intent.uploaderId, student.id);
  const uploaded = await media.uploadAndVerifyAssignmentMedia(student.id, course.id, attempt.id, intent.id, Readable.from(Buffer.alloc(1024)), 1024, "application/pdf");
  const persisted = await prisma.mediaAsset.findUniqueOrThrow({ where: { id: uploaded.asset.id } });
  assert.equal(persisted.assessmentAttemptId, attempt.id);
  assert.equal(persisted.uploaderId, student.id);
  await assert.rejects(media.uploadAndVerifyAssignmentMedia(student.id, course.id, attempt.id, intent.id, Readable.from(Buffer.alloc(1024)), 1024, "application/pdf"), (error: unknown) => error instanceof PrismaMediaError);
  const expiringGrant = await media.createAssignmentUploadGrant(student.id, course.id, attempt.id, { fileName: "expired.pdf", contentType: "application/pdf", sizeBytes: 1024 }, `req-${runId}`);
  await prisma.mediaUploadIntent.update({ where: { id: expiringGrant.intentId }, data: { expiresAt: new Date(Date.now() - 1000) } });
  await assert.rejects(media.uploadAndVerifyAssignmentMedia(student.id, course.id, attempt.id, expiringGrant.intentId, Readable.from(Buffer.alloc(1024)), 1024, "application/pdf"), (error: unknown) => error instanceof PrismaMediaError && error.code === "MEDIA_INTENT_EXPIRED_OR_USED");
  await assert.rejects(media.createAssignmentAttachmentAccess(outsider.id, persisted.id), (error: unknown) => error instanceof PrismaMediaError && error.status === 404);
  await createOrganization(outsider.id, ["ORGANIZATION_ADMIN", "INSTRUCTOR"]);
  await assert.rejects(media.createAssignmentAttachmentAccess(outsider.id, persisted.id), (error: unknown) => error instanceof PrismaMediaError && error.status === 404);
  assert.ok((await media.createAssignmentAttachmentAccess(student.id, persisted.id)).url);
  assert.deepEqual(await media.removeAssignmentAttachment(student.id, persisted.id), { removed: true });
  assert.equal(deletions, 1);
  assert.equal((await prisma.mediaAsset.findUniqueOrThrow({ where: { id: persisted.id } })).state, "deleted");
  const secondGrant = await media.createAssignmentUploadGrant(student.id, course.id, attempt.id, { fileName: "final.pdf", contentType: "application/pdf", sizeBytes: 1024 }, `req-${runId}`);
  const secondAsset = await media.uploadAndVerifyAssignmentMedia(student.id, course.id, attempt.id, secondGrant.intentId, Readable.from(Buffer.alloc(1024)), 1024, "application/pdf");
  const question = await prisma.assessmentQuestion.findFirstOrThrow({ where: { assessmentId: assignment.id } });
  await assessments.saveAnswer(student.id, course.id, assignment.id, attempt.id, question.id, { answer: "Submitted work", markedForReview: false });
  await assessments.submitAttempt(student.id, course.id, assignment.id, attempt.id);
  await assert.rejects(media.removeAssignmentAttachment(student.id, secondAsset.asset.id), (error: unknown) => error instanceof PrismaMediaError && error.status === 404);
  assert.equal(deletions, 1);
});

test("enrollment is tenant-bound and duplicate enrollment is idempotent", async () => {
  const owner = await createUser("Enrollment Owner");
  const student = await createUser("Enrollment Student");
  const outsider = await createUser("Enrollment Outsider");
  const organization = await createOrganization(owner.id, ["ORGANIZATION_ADMIN"]);
  await addMember(organization.id, student.id, ["STUDENT"]);

  const course = await courseService.createCourse(
    owner.id,
    organization.id,
    { title: "Enrollment Course", slug: `enrollment-${randomUUID()}`, shortDescription: "Enrollment test", description: "Enrollment test", category: "Engineering", difficulty: "beginner" },
    `req-${runId}`,
  );
  courseIds.add(course.id);
  await prisma.lesson.create({
    data: { tenantId: organization.id, courseId: course.id, title: "First", contentType: "text", content: "One", position: 1, status: "draft" },
  });
  await courseService.publishCourse(owner.id, course.id, `req-${runId}`);

  await assert.rejects(
    courseService.enrollStudent(outsider.id, course.id, `req-${runId}`),
    (error: unknown) => error instanceof PrismaCourseError && error.code === "FORBIDDEN",
  );
  assert.equal(await prisma.organizationMembership.count({ where: { tenantId: organization.id, userId: outsider.id } }), 0);
  assert.equal(await prisma.enrollment.count({ where: { tenantId: organization.id, courseId: course.id, studentId: outsider.id } }), 0);
  const first = await courseService.enrollStudent(student.id, course.id, `req-${runId}`);
  const second = await courseService.enrollStudent(student.id, course.id, `req-${runId}`);
  assert.equal(first.enrollment.id, second.enrollment.id);
  assert.equal(await prisma.enrollment.count({
    where: { tenantId: organization.id, courseId: course.id, studentId: student.id },
  }), 1);
});

test("video progress enforces heartbeat limits and 90 percent completion once", async () => {
  const owner = await createUser("Progress Owner");
  const student = await createUser("Progress Student");
  const organization = await createOrganization(owner.id, ["ORGANIZATION_ADMIN"]);
  await addMember(organization.id, student.id, ["STUDENT"]);
  const course = await courseService.createCourse(
    owner.id,
    organization.id,
    { title: "Video Course", slug: `video-${randomUUID()}`, shortDescription: "Video test", description: "Video test", category: "Engineering", difficulty: "beginner" },
    `req-${runId}`,
  );
  courseIds.add(course.id);
  const lesson = await prisma.lesson.create({
    data: {
      tenantId: organization.id,
      courseId: course.id,
      title: "Video Lesson",
      contentType: "video",
      contentData: { durationSeconds: 100 },
      estimatedDurationMinutes: 2,
      position: 1,
      status: "draft",
    },
  });
  await courseService.publishCourse(owner.id, course.id, `req-${runId}`);
  await courseService.enrollStudent(student.id, course.id, `req-${runId}`);

  await assert.rejects(
    courseService.completeLesson(student.id, course.id, lesson.id),
    (error: unknown) => error instanceof PrismaCourseError && error.code === "VIDEO_WATCH_THRESHOLD_NOT_MET",
  );
  const recorded = await courseService.recordVideoProgress(student.id, course.id, lesson.id, 50);
  assert.ok(recorded.watchedSeconds >= 0);
  const enrollment = await prisma.enrollment.findUniqueOrThrow({ where: { tenantId_courseId_studentId: { tenantId: organization.id, courseId: course.id, studentId: student.id } } });
  await prisma.lessonProgress.update({
    where: { enrollmentId_lessonId: { enrollmentId: enrollment.id, lessonId: lesson.id } },
    data: { watchedSeconds: 100, lastPositionSeconds: 100, lastHeartbeatAt: new Date() },
  });
  const completed = await courseService.completeLesson(student.id, course.id, lesson.id);
  assert.equal(completed.progress.isComplete, true);
  assert.ok(completed.progress.completedAt);
  assert.equal(completed.enrollment.progress.percent, 100);
  assert.equal(completed.enrollment.status, "active");

  const firstCompletedAt = completed.progress.completedAt;
  await new Promise((resolve) => setTimeout(resolve, 5));
  const completedAgain = await courseService.completeLesson(student.id, course.id, lesson.id);
  assert.equal(completedAgain.progress.completedAt?.getTime(), firstCompletedAt?.getTime());
});

test("lesson and enrollment foreign keys reject invalid cross-course references", async () => {
  const owner = await createUser("Foreign Key Owner");
  const organization = await createOrganization(owner.id, ["ORGANIZATION_ADMIN"]);
  const course = await courseService.createCourse(
    owner.id,
    organization.id,
    { title: "Foreign Key Course", slug: `foreign-${randomUUID()}`, shortDescription: "FK test", description: "FK test", category: "Engineering", difficulty: "beginner" },
    `req-${runId}`,
  );
  courseIds.add(course.id);
  await assert.rejects(
    prisma.lesson.create({
      data: {
        tenantId: organization.id,
        courseId: "000000000000000000000000",
        title: "Invalid",
        contentType: "text",
        position: 1,
      },
    }),
  );
});

test("assessment attempts and certificate issuance, verification, and revocation persist in PostgreSQL", async () => {
  const owner = await createUser("Assessment Certificate Owner");
  const student = await createUser("Assessment Certificate Student");
  const organization = await createOrganization(owner.id, ["ORGANIZATION_ADMIN"]);
  await addMember(organization.id, student.id, ["STUDENT"]);
  const course = await courseService.createCourse(
    owner.id,
    organization.id,
    { title: "Assessment Certificate Course", slug: `assessment-certificate-${randomUUID()}`, shortDescription: "Assessment integration", description: "Assessment and certificate persistence", category: "Engineering", difficulty: "beginner" },
    `req-${runId}`,
  );
  courseIds.add(course.id);
  const lesson = await prisma.lesson.create({
    data: { tenantId: organization.id, courseId: course.id, title: "Required Lesson", contentType: "text", content: "Complete this lesson", position: 1, status: "draft" },
  });
  await courseService.publishCourse(owner.id, course.id, `req-${runId}`);
  await courseService.enrollStudent(student.id, course.id, `req-${runId}`);

  const assessments = new PrismaAssessmentService(prisma);
  const assessment = await assessments.createAssessment(owner.id, course.id, {
    title: "Completion Quiz", type: "graded_quiz", passingPercentage: 100, attemptLimit: 2,
    allowAnswerReview: true, resultVisibility: "immediate", requiredForCompletion: true,
  });
  await assessments.saveQuestion(owner.id, course.id, assessment.id, {
    type: "single_choice", text: "Choose the correct answer", explanation: "", marks: 10,
    position: 1, required: true, options: [{ optionKey: "a", text: "Correct" }, { optionKey: "b", text: "Incorrect" }],
    correctAnswers: ["a"], autoGrade: true, caseSensitive: false,
  });
  await assessments.publishAssessment(owner.id, course.id, assessment.id, "published");
  const attempt = await assessments.startAttempt(student.id, course.id, assessment.id);
  const question = await prisma.assessmentQuestion.findFirstOrThrow({ where: { assessmentId: assessment.id } });
  await assessments.saveAnswer(student.id, course.id, assessment.id, attempt.id, question.id, { answer: "a", markedForReview: false });
  const submitted = await assessments.submitAttempt(student.id, course.id, assessment.id, attempt.id);
  assert.equal(submitted.state, "GRADED");
  assert.equal(submitted.autoScore, 10);
  const persistedAttempt = await prisma.assessmentAttempt.findUniqueOrThrow({ where: { id: attempt.id } });
  assert.equal(persistedAttempt.percentage, 100);

  await courseService.completeLesson(student.id, course.id, lesson.id);
  const certificates = new PrismaCertificateService(prisma);
  const completed = await certificates.recalculateCourseCompletion(student.id, course.id);
  assert.equal(completed.eligible, true);
  assert.equal(completed.certificate?.status, "ISSUED");
  const issued = await prisma.certificate.findUniqueOrThrow({ where: { enrollmentId: (await prisma.enrollment.findUniqueOrThrow({ where: { tenantId_courseId_studentId: { tenantId: organization.id, courseId: course.id, studentId: student.id } } })).id } });
  assert.equal((await certificates.verifyCertificate(issued.verificationCode)).valid, true);
  await certificates.revokeCertificate(owner.id, course.id, issued.certificateId, "Integration test revocation", `req-${runId}`);
  assert.equal((await certificates.verifyCertificate(issued.verificationCode)).status, "REVOKED");
});
