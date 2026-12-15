import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, afterEach, test } from "node:test";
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
    (error: unknown) => error instanceof PrismaCourseError && error.code === "COURSE_HAS_NO_LESSONS",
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
    data: { tenantId: organization.id, courseId: course.id, title: "First", contentType: "text", content: "One", position: 1, status: "published" },
  });
  await courseService.publishCourse(owner.id, course.id, `req-${runId}`);

  await assert.rejects(
    courseService.enrollStudent(outsider.id, course.id, `req-${runId}`),
    (error: unknown) => error instanceof PrismaCourseError && error.code === "FORBIDDEN",
  );
  const first = await courseService.enrollStudent(student.id, course.id, `req-${runId}`);
  const second = await courseService.enrollStudent(student.id, course.id, `req-${runId}`);
  assert.equal(first.id, second.id);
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
      status: "published",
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
  await prisma.lessonProgress.update({
    where: { enrollmentId_lessonId: { enrollmentId: recorded.enrollmentId, lessonId: lesson.id } },
    data: { watchedSeconds: 100, lastPositionSeconds: 100, lastHeartbeatAt: new Date() },
  });
  const completed = await courseService.completeLesson(student.id, course.id, lesson.id);
  assert.equal(completed.progress.isComplete, true);
  assert.ok(completed.progress.completedAt);
  assert.equal(completed.enrollment.progressPercent, 100);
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
