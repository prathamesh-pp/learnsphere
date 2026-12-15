import { Prisma, type PrismaClient } from "@prisma/client";
import type { CourseDifficulty, LessonContentType } from "@lms/shared";
import { rolesAllow } from "./organization.service.js";

export class PrismaCourseError extends Error {
  constructor(readonly status: 400 | 403 | 404 | 409 | 422, readonly code: string) {
    super(code);
    this.name = "PrismaCourseError";
  }
}

export class PrismaCourseService {
  constructor(private readonly prisma: PrismaClient) {}

  private async assertManagedCourse(
    tx: Prisma.TransactionClient,
    courseId: string,
    actorId: string,
  ) {
    const course = await tx.course.findFirst({
      where: { id: courseId, ownerScope: "organization" },
      include: { sections: { orderBy: { position: "asc" } } },
    });
    if (!course || !course.tenantId) throw new PrismaCourseError(404, "NOT_FOUND");
    const membership = await tx.organizationMembership.findFirst({
      where: { tenantId: course.tenantId, userId: actorId, status: "active", organization: { status: "active" } },
      include: { roleBindings: { select: { role: true } } },
    });
    if (!membership) throw new PrismaCourseError(404, "NOT_FOUND");
    const roles = membership.roleBindings.map((r) => r.role);
    const canManageAny = rolesAllow(roles, "course.manage");
    const canManageOwn = rolesAllow(roles, "course.manage.own") && course.ownerId === actorId;
    if (!canManageAny && !canManageOwn) throw new PrismaCourseError(403, "FORBIDDEN");
    return { course, tenantId: course.tenantId };
  }

  async createCourse(
    actorId: string,
    organizationId: string,
    input: {
      title: string;
      slug: string;
      shortDescription: string;
      description: string;
      category: string;
      subcategory?: string;
      difficulty: CourseDifficulty;
      language?: string;
      estimatedDurationMinutes?: number;
      tags?: string[];
      learningObjectives?: string[];
      prerequisites?: string[];
    },
    requestId: string,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const membership = await tx.organizationMembership.findFirst({
        where: { tenantId: organizationId, userId: actorId, status: "active", organization: { status: "active" } },
        include: { roleBindings: { select: { role: true } } },
      });
      if (!membership) throw new PrismaCourseError(404, "NOT_FOUND");
      const roles = membership.roleBindings.map((r) => r.role);
      if (!rolesAllow(roles, "course.create")) throw new PrismaCourseError(403, "FORBIDDEN");

      const course = await tx.course.create({
        data: {
          ownerScope: "organization",
          tenantId: organizationId,
          ownerId: actorId,
          createdBy: actorId,
          title: input.title,
          slug: input.slug,
          shortDescription: input.shortDescription,
          description: input.description,
          category: input.category,
          subcategory: input.subcategory ?? "",
          difficulty: input.difficulty,
          language: input.language ?? "en",
          estimatedDurationMinutes: input.estimatedDurationMinutes ?? 0,
          tags: input.tags ?? [],
          learningObjectives: input.learningObjectives ?? [],
          prerequisites: input.prerequisites ?? [],
          status: "draft",
        },
      });
      await tx.auditEvent.create({
        data: {
          tenantId: organizationId,
          actorId,
          action: "course.created",
          resourceType: "course",
          resourceId: course.id,
          requestId,
          metadata: { slug: course.slug },
        },
      });
      return course;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  }

  async publishCourse(actorId: string, courseId: string, requestId: string) {
    return this.prisma.$transaction(async (tx) => {
      const { course, tenantId } = await this.assertManagedCourse(tx, courseId, actorId);
      if (course.status === "archived") throw new PrismaCourseError(409, "COURSE_ARCHIVED");
      const lessonCount = await tx.lesson.count({ where: { tenantId, courseId: course.id } });
      if (lessonCount < 1) throw new PrismaCourseError(409, "COURSE_HAS_NO_LESSONS");

      const publishedAt = new Date();
      await tx.lesson.updateMany({
        where: { tenantId, courseId: course.id, status: "draft" },
        data: { status: "published" },
      });
      await tx.courseSection.updateMany({
        where: { courseId: course.id, status: "draft" },
        data: { status: "published" },
      });
      const updated = await tx.course.update({
        where: { id: course.id },
        data: { status: "published", publishedAt, mutationVersion: { increment: 1 } },
      });
      await tx.auditEvent.create({
        data: {
          tenantId,
          actorId,
          action: "course.published",
          resourceType: "course",
          resourceId: course.id,
          requestId,
          metadata: { lessonCount },
        },
      });
      return updated;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  }

  async getPublishedCourse(actorId: string, courseId: string) {
    const course = await this.prisma.course.findFirst({
      where: { id: courseId, ownerScope: "organization", status: "published" },
      include: {
        tenant: { select: { name: true } },
        sections: { where: { status: "published" }, orderBy: { position: "asc" } },
      },
    });
    if (!course || !course.tenantId) throw new PrismaCourseError(404, "NOT_FOUND");
    const membership = await this.prisma.organizationMembership.findFirst({
      where: { tenantId: course.tenantId, userId: actorId, status: "active", organization: { status: "active" } },
      select: { id: true },
    });
    if (!membership) throw new PrismaCourseError(404, "NOT_FOUND");
    const [lessons, enrollment] = await Promise.all([
      this.prisma.lesson.findMany({
        where: { tenantId: course.tenantId, courseId: course.id, status: "published" },
        orderBy: { position: "asc" },
        select: { id: true, sectionId: true, title: true, description: true, contentType: true, estimatedDurationMinutes: true, position: true },
      }),
      this.prisma.enrollment.findFirst({
        where: { tenantId: course.tenantId, courseId: course.id, studentId: actorId, status: { in: ["active", "completed"] } },
        select: { id: true, status: true, completedLessons: true, totalLessons: true, progressPercent: true },
      }),
    ]);
    return {
      course: { ...course, organizationName: course.tenant?.name ?? "" },
      lessons,
      enrollment: enrollment
        ? {
            id: enrollment.id,
            status: enrollment.status,
            progress: {
              completedLessons: enrollment.completedLessons,
              totalLessons: enrollment.totalLessons,
              percent: enrollment.progressPercent,
            },
          }
        : null,
    };
  }

  async enrollStudent(actorId: string, courseId: string, requestId: string) {
    return this.prisma.$transaction(async (tx) => {
      const course = await tx.course.findFirst({
        where: { id: courseId, ownerScope: "organization", status: "published" },
      });
      if (!course || !course.tenantId) throw new PrismaCourseError(404, "NOT_FOUND");
      const membership = await tx.organizationMembership.findFirst({
        where: { tenantId: course.tenantId, userId: actorId, status: "active", organization: { status: "active" } },
        select: { id: true },
      });
      if (!membership) throw new PrismaCourseError(403, "FORBIDDEN");
      const totalLessons = await tx.lesson.count({
        where: { tenantId: course.tenantId, courseId: course.id, status: "published" },
      });
      if (totalLessons < 1) throw new PrismaCourseError(409, "COURSE_HAS_NO_PUBLISHED_LESSONS");
      if (course.pricingMode === "PAID") throw new PrismaCourseError(409, "PAYMENT_REQUIRED");

      const existing = await tx.enrollment.findUnique({
        where: { tenantId_courseId_studentId: { tenantId: course.tenantId, courseId: course.id, studentId: actorId } },
      });
      if (existing && existing.status !== "revoked") return existing;

      const enrollment = existing
        ? await tx.enrollment.update({
            where: { id: existing.id },
            data: { status: "active", totalLessons, progressVersion: { increment: 1 } },
          })
        : await tx.enrollment.create({
            data: {
              tenantId: course.tenantId,
              courseId: course.id,
              studentId: actorId,
              status: "active",
              totalLessons,
              completedLessons: 0,
              progressPercent: 0,
            },
          });
      await tx.auditEvent.create({
        data: {
          tenantId: course.tenantId,
          actorId,
          action: "course.enrolled",
          resourceType: "enrollment",
          resourceId: enrollment.id,
          requestId,
          metadata: { courseId: course.id },
        },
      });
      return enrollment;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  }

  async recordVideoProgress(actorId: string, courseId: string, lessonId: string, positionSeconds: number) {
    return this.prisma.$transaction(async (tx) => {
      const lesson = await tx.lesson.findFirst({
        where: { id: lessonId, courseId, status: "published" },
      });
      if (!lesson) throw new PrismaCourseError(404, "NOT_FOUND");
      const enrollment = await tx.enrollment.findFirst({
        where: { tenantId: lesson.tenantId, courseId, studentId: actorId, status: { in: ["active", "completed"] } },
      });
      if (!enrollment) throw new PrismaCourseError(404, "NOT_FOUND");

      const contentType = lesson.contentType as LessonContentType;
      if (contentType !== "video" && contentType !== "external_video") {
        throw new PrismaCourseError(409, "NOT_A_VIDEO_LESSON");
      }
      const data = lesson.contentData as { durationSeconds?: number } | null;
      const duration = data?.durationSeconds && data.durationSeconds > 0
        ? data.durationSeconds
        : Math.max(1, lesson.estimatedDurationMinutes * 60);

      const existing = await tx.lessonProgress.findUnique({
        where: { enrollmentId_lessonId: { enrollmentId: enrollment.id, lessonId: lesson.id } },
      });
      const now = new Date();
      const boundedPosition = Math.min(Math.max(0, positionSeconds), duration);
      const prevHeartbeat = existing?.lastHeartbeatAt?.getTime() ?? now.getTime() - 10_000;
      const elapsedSeconds = Math.min(30, Math.max(0, (now.getTime() - prevHeartbeat) / 1000));
      const forwardSeconds = Math.max(0, boundedPosition - (existing?.lastPositionSeconds ?? 0));
      const creditedSeconds = Math.min(forwardSeconds, elapsedSeconds * 1.25);
      const watchedSeconds = Math.min(duration, (existing?.watchedSeconds ?? 0) + creditedSeconds);

      return tx.lessonProgress.upsert({
        where: { enrollmentId_lessonId: { enrollmentId: enrollment.id, lessonId: lesson.id } },
        create: {
          tenantId: lesson.tenantId,
          courseId,
          enrollmentId: enrollment.id,
          lessonId: lesson.id,
          studentId: actorId,
          watchedSeconds,
          lastPositionSeconds: boundedPosition,
          lastHeartbeatAt: now,
          lastAccessedAt: now,
        },
        update: {
          watchedSeconds,
          lastPositionSeconds: boundedPosition,
          lastHeartbeatAt: now,
          lastAccessedAt: now,
        },
      });
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  }

  async completeLesson(actorId: string, courseId: string, lessonId: string) {
    return this.prisma.$transaction(async (tx) => {
      const lesson = await tx.lesson.findFirst({
        where: { id: lessonId, courseId, status: "published" },
      });
      if (!lesson) throw new PrismaCourseError(404, "NOT_FOUND");
      const enrollment = await tx.enrollment.findFirst({
        where: { tenantId: lesson.tenantId, courseId, studentId: actorId, status: { in: ["active", "completed"] } },
      });
      if (!enrollment) throw new PrismaCourseError(404, "NOT_FOUND");

      const existing = await tx.lessonProgress.findUnique({
        where: { enrollmentId_lessonId: { enrollmentId: enrollment.id, lessonId: lesson.id } },
      });
      const contentType = lesson.contentType as LessonContentType;
      if (contentType === "video" || contentType === "external_video") {
        const data = lesson.contentData as { durationSeconds?: number } | null;
        const duration = data?.durationSeconds && data.durationSeconds > 0
          ? data.durationSeconds
          : Math.max(1, lesson.estimatedDurationMinutes * 60);
        if ((existing?.watchedSeconds ?? 0) < Math.ceil(duration * 0.9)) {
          throw new PrismaCourseError(409, "VIDEO_WATCH_THRESHOLD_NOT_MET");
        }
      }

      const now = new Date();
      const progress = await tx.lessonProgress.upsert({
        where: { enrollmentId_lessonId: { enrollmentId: enrollment.id, lessonId: lesson.id } },
        create: {
          tenantId: lesson.tenantId,
          courseId,
          enrollmentId: enrollment.id,
          lessonId: lesson.id,
          studentId: actorId,
          isComplete: true,
          completedAt: now,
          lastAccessedAt: now,
        },
        update: {
          isComplete: true,
          completedAt: existing?.completedAt ?? now,
          lastAccessedAt: now,
        },
      });

      const [completedLessons, totalLessons] = await Promise.all([
        tx.lessonProgress.count({
          where: { tenantId: lesson.tenantId, courseId, enrollmentId: enrollment.id, studentId: actorId, isComplete: true },
        }),
        tx.lesson.count({
          where: { tenantId: lesson.tenantId, courseId, status: "published" },
        }),
      ]);
      const percent = totalLessons ? Math.floor((completedLessons * 100) / totalLessons) : 0;
      const updatedEnrollment = await tx.enrollment.update({
        where: { id: enrollment.id },
        data: {
          completedLessons,
          totalLessons,
          progressPercent: percent,
          progressVersion: { increment: 1 },
        },
      });
      return { progress, enrollment: updatedEnrollment };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  }
}
