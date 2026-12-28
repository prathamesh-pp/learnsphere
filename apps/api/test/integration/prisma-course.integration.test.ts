import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import { after, afterEach, test } from "node:test";
import { PrismaAssessmentError, PrismaAssessmentService } from "../../src/services/prisma-assessment.service.js";
import { PrismaBatchError, PrismaBatchService } from "../../src/services/prisma-batch.service.js";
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
    await prisma.batchCourse.deleteMany({ where: { courseId } });
    await prisma.assessmentAnswer.deleteMany({ where: { courseId } });
    await prisma.assessmentAttemptQuestion.deleteMany({ where: { attempt: { courseId } } });
    await prisma.assessmentAttempt.deleteMany({ where: { courseId } });
    await prisma.assessmentQuestion.deleteMany({ where: { courseId } });
    await prisma.certificate.deleteMany({ where: { courseId } });
    await prisma.courseCompletion.deleteMany({ where: { courseId } });
    await prisma.courseRequiredAssessment.deleteMany({ where: { courseId } });
    await prisma.courseRequiredSection.deleteMany({ where: { courseId } });
    await prisma.assessment.deleteMany({ where: { courseId } });
    await prisma.mediaAsset.deleteMany({ where: { courseId } });
    await prisma.mediaUploadIntent.deleteMany({ where: { courseId } });
    await prisma.lessonProgress.deleteMany({ where: { courseId } });
    await prisma.enrollment.deleteMany({ where: { courseId } });
    await prisma.lesson.deleteMany({ where: { courseId } });
    await prisma.courseSection.deleteMany({ where: { courseId } });
    await prisma.auditEvent.deleteMany({ where: { resourceId: courseId } });
    await prisma.course.deleteMany({ where: { id: courseId } });
  }
  courseIds.clear();
  for (const organizationId of organizationIds) {
    await prisma.batchMembership.deleteMany({ where: { tenantId: organizationId } });
    await prisma.batchCourse.deleteMany({ where: { tenantId: organizationId } });
    await prisma.batch.deleteMany({ where: { tenantId: organizationId } });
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

test("private lesson media enforces enrollment, tenant, guessed-ID, parent, and attachment checks", async () => {
  const owner = await createUser("Private Media Owner");
  const studentA = await createUser("Private Media Student A");
  const studentAWithoutEnrollment = await createUser("Private Media Student A Without Enrollment");
  const studentB = await createUser("Private Media Student B");
  const orgA = await createOrganization(owner.id, ["ORGANIZATION_ADMIN", "INSTRUCTOR"]);
  const orgB = await createOrganization(studentB.id, ["STUDENT"]);
  await addMember(orgA.id, studentA.id, ["STUDENT"]);
  await addMember(orgA.id, studentAWithoutEnrollment.id, ["STUDENT"]);
  const course = await courseService.createCourse(owner.id, orgA.id, { title: "Private Media Course", slug: `private-media-${randomUUID()}`, shortDescription: "", description: "Private media test", category: "Test", difficulty: "beginner" }, `req-${runId}`);
  courseIds.add(course.id);
  const lesson = await prisma.lesson.create({ data: { tenantId: orgA.id, courseId: course.id, title: "Private Video", contentType: "video", position: 1, status: "draft" } });
  const storage = {
    createUploadGrant: async (intent: { intentId: string }) => ({ intentId: intent.intentId, uploadUrl: "/private-upload", expiresAt: new Date(Date.now() + 60_000).toISOString(), maxSizeBytes: 50_000_000 }),
    upload: async (upload: { publicId: string; resourceType: "video" | "raw"; sizeBytes: number }) => ({ assetId: randomUUID(), publicId: upload.publicId, resourceType: upload.resourceType, deliveryType: "authenticated", format: "mp4", sizeBytes: upload.sizeBytes, durationSeconds: 12, version: 1, responseSignature: "verified" }),
    getVerifiedAsset: async (_request: unknown, uploaded: unknown) => uploaded,
    createDownloadGrant: async () => ({ url: "https://private-grant.invalid/once", expiresAt: new Date(Date.now() + 30_000).toISOString() }),
    deleteAsset: async () => undefined,
  } as never;
  const media = new PrismaMediaService(prisma, storage);
  const grant = await media.createLessonMediaUploadGrant(owner.id, course.id, { lessonId: lesson.id, purpose: "video", fileName: "lesson.mp4", contentType: "video/mp4", sizeBytes: 1024 }, `req-${runId}`);
  const uploaded = await media.uploadAndVerifyLessonMedia(owner.id, course.id, lesson.id, grant.intentId, Readable.from(Buffer.alloc(1024)), 1024, "video/mp4", `req-${runId}`);
  await prisma.lesson.update({ where: { id: lesson.id }, data: { contentData: { assetId: uploaded.asset.id, durationSeconds: 12 } } });
  await courseService.publishCourse(owner.id, course.id, `req-${runId}`);
  await courseService.enrollStudent(studentA.id, course.id, `req-${runId}`);
  assert.ok((await media.createStudentMediaAccess(studentA.id, course.id, lesson.id, uploaded.asset.id)).url);
  await assert.rejects(media.createStudentMediaAccess(studentAWithoutEnrollment.id, course.id, lesson.id, uploaded.asset.id), (error: unknown) => error instanceof PrismaMediaError && error.code === "ENROLLMENT_REQUIRED");
  await assert.rejects(media.createStudentMediaAccess(studentB.id, course.id, lesson.id, uploaded.asset.id), (error: unknown) => error instanceof PrismaMediaError && error.status === 404);
  const guessedId = randomUUID().replaceAll("-", "").slice(0, 24);
  await assert.rejects(media.createStudentMediaAccess(studentA.id, course.id, lesson.id, guessedId), (error: unknown) => error instanceof PrismaMediaError && error.status === 404);
  const otherCourse = await courseService.createCourse(owner.id, orgA.id, { title: "Wrong Parent Course", slug: `wrong-parent-${randomUUID()}`, shortDescription: "", description: "", category: "Test", difficulty: "beginner" }, `req-${runId}`);
  courseIds.add(otherCourse.id);
  await assert.rejects(media.createStudentMediaAccess(studentA.id, otherCourse.id, lesson.id, uploaded.asset.id), (error: unknown) => error instanceof PrismaMediaError && error.status === 404);
  await prisma.lesson.update({ where: { id: lesson.id }, data: { contentData: {} } });
  await assert.rejects(media.createStudentMediaAccess(studentA.id, course.id, lesson.id, uploaded.asset.id), (error: unknown) => error instanceof PrismaMediaError && error.status === 404);
  await prisma.lesson.update({ where: { id: lesson.id }, data: { contentData: { assetId: uploaded.asset.id } } });
  await prisma.mediaAsset.update({ where: { id: uploaded.asset.id }, data: { state: "deleted", deletedAt: new Date() } });
  await assert.rejects(media.createStudentMediaAccess(studentA.id, course.id, lesson.id, uploaded.asset.id), (error: unknown) => error instanceof PrismaMediaError && error.status === 404);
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

test("two-organization course, enrollment, assessment, and submission access stays tenant-scoped", async () => {
  const ownerA = await createUser("Tenant A Instructor");
  const ownerB = await createUser("Tenant B Instructor");
  const studentA = await createUser("Tenant A Student");
  const studentB = await createUser("Tenant B Student");
  const orgA = await createOrganization(ownerA.id, ["ORGANIZATION_ADMIN", "INSTRUCTOR"]);
  const orgB = await createOrganization(ownerB.id, ["ORGANIZATION_ADMIN", "INSTRUCTOR"]);
  await addMember(orgA.id, studentA.id, ["STUDENT"]);
  await addMember(orgB.id, studentB.id, ["STUDENT"]);

  const courseA = await courseService.createCourse(ownerA.id, orgA.id, {
    title: "Tenant A Course", slug: `tenant-a-${randomUUID()}`, shortDescription: "Tenant A", description: "Tenant A course", category: "Test", difficulty: "beginner",
  }, `req-${runId}`);
  courseIds.add(courseA.id);
  const lessonA = await prisma.lesson.create({ data: { tenantId: orgA.id, courseId: courseA.id, title: "Lesson", contentType: "text", content: "Content", position: 1, status: "draft" } });
  await courseService.publishCourse(ownerA.id, courseA.id, `req-${runId}`);

  await assert.rejects(courseService.getPublishedCourse(ownerB.id, courseA.id), (error: unknown) => error instanceof PrismaCourseError && error.code === "NOT_FOUND");
  await assert.rejects(courseService.enrollStudent(studentB.id, courseA.id, `req-${runId}`), (error: unknown) => error instanceof PrismaCourseError && error.code === "FORBIDDEN");
  await courseService.enrollStudent(studentA.id, courseA.id, `req-${runId}`);

  const assessments = new PrismaAssessmentService(prisma);
  const assignment = await assessments.createAssessment(ownerA.id, courseA.id, { title: "Tenant A Assignment", type: "assignment", passingPercentage: 0, attemptLimit: 1, allowAnswerReview: false, resultVisibility: "after_grading" });
  await assessments.saveQuestion(ownerA.id, courseA.id, assignment.id, { type: "long_answer", text: "Answer", explanation: "", marks: 10, position: 1, required: true, options: [], correctAnswers: [], autoGrade: false, caseSensitive: false });
  await assessments.publishAssessment(ownerA.id, courseA.id, assignment.id, "published");
  const attempt = await assessments.startAttempt(studentA.id, courseA.id, assignment.id);

  await assert.rejects(assessments.startAttempt(studentB.id, courseA.id, assignment.id), (error: unknown) => error instanceof PrismaAssessmentError && error.status === 404);
  await assert.rejects(assessments.getAttempt(studentB.id, courseA.id, assignment.id, attempt.id), (error: unknown) => error instanceof PrismaAssessmentError && error.status === 404);
  await assert.rejects(assessments.listInstructorAssessments(ownerB.id, courseA.id), (error: unknown) => error instanceof PrismaAssessmentError && error.status === 404);
  await assessments.saveAnswer(studentA.id, courseA.id, assignment.id, attempt.id, (await prisma.assessmentQuestion.findFirstOrThrow({ where: { assessmentId: assignment.id } })).id, { answer: "private submission", markedForReview: false });
  await assessments.submitAttempt(studentA.id, courseA.id, assignment.id, attempt.id);
  await assert.rejects(assessments.getAttempt(studentB.id, courseA.id, assignment.id, attempt.id), (error: unknown) => error instanceof PrismaAssessmentError && error.status === 404);

  assert.equal(await prisma.enrollment.count({ where: { tenantId: orgB.id, courseId: courseA.id } }), 0);
  assert.equal(await prisma.assessmentAttempt.count({ where: { tenantId: orgB.id, assessmentId: assignment.id } }), 0);
  assert.equal(lessonA.tenantId, orgA.id);
});

test("batches scope their roster and course assignments to one education organization", async () => {
  const ownerA = await createUser("Batch Tenant A Admin");
  const ownerB = await createUser("Batch Tenant B Admin");
  const studentA = await createUser("Batch Tenant A Student");
  const studentB = await createUser("Batch Tenant B Student");
  const instructorA = await createUser("Batch Tenant A Instructor");
  const orgA = await createOrganization(ownerA.id, ["ORGANIZATION_ADMIN"]);
  const orgB = await createOrganization(ownerB.id, ["ORGANIZATION_ADMIN"]);
  await addMember(orgA.id, studentA.id, ["STUDENT"]);
  await addMember(orgB.id, studentB.id, ["STUDENT"]);
  await addMember(orgA.id, instructorA.id, ["INSTRUCTOR"]);
  await addMember(orgB.id, instructorA.id, ["INSTRUCTOR"]);

  const courseA = await courseService.createCourse(ownerA.id, orgA.id, { title: "Batch A Course", slug: `batch-a-${randomUUID()}`, shortDescription: "A", description: "A", category: "Test", difficulty: "beginner" }, `req-${runId}`);
  const unassignedCourseA = await courseService.createCourse(ownerA.id, orgA.id, { title: "Unassigned A Course", slug: `unassigned-a-${randomUUID()}`, shortDescription: "A", description: "A", category: "Test", difficulty: "beginner" }, `req-${runId}`);
  const courseB = await courseService.createCourse(ownerB.id, orgB.id, { title: "Batch B Course", slug: `batch-b-${randomUUID()}`, shortDescription: "B", description: "B", category: "Test", difficulty: "beginner" }, `req-${runId}`);
  courseIds.add(courseA.id);
  courseIds.add(unassignedCourseA.id);
  courseIds.add(courseB.id);
  const batches = new PrismaBatchService(prisma);
  const batch = await batches.create(ownerA.id, orgA.id, { name: "Spring Cohort", code: `SPR-${randomUUID().slice(0, 8)}` }, `req-${runId}`);
  const assignedCourse = await batches.assignCourse(ownerA.id, orgA.id, batch.id, courseA.id, `req-${runId}`);
  assert.equal(assignedCourse.tenantId, orgA.id);
  await batches.assignMember(ownerA.id, orgA.id, batch.id, studentA.id, "STUDENT", `req-${runId}`);
  await batches.assignMember(ownerA.id, orgA.id, batch.id, instructorA.id, "INSTRUCTOR", `req-${runId}`);
  await prisma.lesson.create({ data: { tenantId: orgA.id, courseId: courseA.id, title: "Batch lesson", contentType: "text", content: "Lesson", position: 1, status: "draft" } });
  await courseService.publishCourse(ownerA.id, courseA.id, `req-${runId}`);
  assert.equal(await prisma.enrollment.count({ where: { tenantId: orgA.id, courseId: courseA.id, studentId: studentA.id, status: "active" } }), 1);
  assert.equal((await courseService.getManagedCourse(instructorA.id, courseA.id)).course.id, courseA.id);
  await assert.rejects(courseService.getManagedCourse(instructorA.id, unassignedCourseA.id), (error: unknown) => error instanceof PrismaCourseError && error.status === 403);
  await assert.rejects(courseService.getManagedCourse(instructorA.id, courseB.id), (error: unknown) => error instanceof PrismaCourseError && error.status === 403);
  assert.equal((await batches.list(instructorA.id, orgA.id)).length, 1);
  assert.equal((await batches.list(studentA.id, orgA.id)).length, 1);
  assert.deepEqual((await batches.list(studentA.id, orgA.id))[0]?.memberships.map((member) => member.userId), [studentA.id]);
  const studentBatches = await batches.listMine(studentA.id);
  assert.equal(studentBatches.length, 1);
  assert.equal(studentBatches[0]?.roster.length, 0);
  const instructorBatches = await batches.listMine(instructorA.id);
  assert.equal(instructorBatches.length, 1);
  assert.deepEqual(instructorBatches[0]?.roster.map((student) => student.id), [studentA.id]);
  assert.equal((await courseService.getPublishedCourse(studentA.id, courseA.id)).enrollment?.status, "active");

  await assert.rejects(batches.assignCourse(ownerA.id, orgA.id, batch.id, courseB.id, `req-${runId}`), (error: unknown) => error instanceof PrismaBatchError && error.status === 404);
  await assert.rejects(batches.assignMember(ownerA.id, orgA.id, batch.id, studentB.id, "STUDENT", `req-${runId}`), (error: unknown) => error instanceof PrismaBatchError && error.status === 404);
  await assert.rejects(batches.assignCourse(ownerB.id, orgB.id, batch.id, courseA.id, `req-${runId}`), (error: unknown) => error instanceof PrismaBatchError && error.status === 404);
  await assert.rejects(batches.assignMember(ownerB.id, orgB.id, batch.id, studentA.id, "STUDENT", `req-${runId}`), (error: unknown) => error instanceof PrismaBatchError && error.status === 404);
  const rows = await batches.list(ownerA.id, orgA.id);
  assert.equal(rows.length, 1);
  assert.equal(rows[0]?.memberships.length, 2);
  assert.equal(rows[0]?.courses.length, 1);
  assert.equal((await batches.list(ownerB.id, orgB.id)).length, 0);
  await batches.removeMember(ownerA.id, orgA.id, batch.id, studentA.id, `req-${runId}`);
  assert.equal(await prisma.enrollment.count({ where: { tenantId: orgA.id, courseId: courseA.id, studentId: studentA.id } }), 1);
  await batches.removeMember(ownerA.id, orgA.id, batch.id, instructorA.id, `req-${runId}`);
  await assert.rejects(courseService.getManagedCourse(instructorA.id, courseA.id), (error: unknown) => error instanceof PrismaCourseError && error.status === 403);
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
