import { Prisma, type PrismaClient } from "@prisma/client";
import type { CourseDifficulty, LessonContentType } from "@lms/shared";
import { rolesAllow } from "../authorization/organization-policy.js";
import { hasAssignedBatchCourseAccess } from "../authorization/course-assignment.js";
import { computeCurrentPricePaise } from "./prisma-commerce.service.js";
import { PrismaSubscriptionError } from "./prisma-subscription.service.js";

export class PrismaCourseError extends Error {
  constructor(readonly status: 400 | 403 | 404 | 409 | 422, readonly code: string) {
    super(code);
    this.name = "PrismaCourseError";
  }
}

export class PrismaCourseService {
  constructor(private readonly prisma: PrismaClient, private readonly onCompletionChange?: (studentId: string, courseId: string) => Promise<unknown>, private readonly assertCourseEntitlement?: (tx: Prisma.TransactionClient, tenantId: string) => Promise<void>) {}

  private encodeCursor(date: Date, id: string) {
    return Buffer.from(JSON.stringify({ createdAt: date.toISOString(), id })).toString("base64url");
  }

  private decodeCursor(value?: string) {
    if (!value) return undefined;
    try {
      const parsed = JSON.parse(Buffer.from(value, "base64url").toString("utf8")) as { createdAt?: unknown; id?: unknown };
      if (typeof parsed.createdAt !== "string" || !Number.isFinite(Date.parse(parsed.createdAt)) ||
          typeof parsed.id !== "string" || !/^[a-f\d]{24}$/i.test(parsed.id)) throw new Error();
      return { createdAt: new Date(parsed.createdAt), id: parsed.id };
    } catch {
      throw new PrismaCourseError(400, "INVALID_CURSOR");
    }
  }

  private courseView<T extends { mutationVersion?: number; enrollmentVersion?: number }>(course: T) {
    const { mutationVersion: _mutationVersion, enrollmentVersion: _enrollmentVersion, ...view } = course;
    const dto = view as Record<string, unknown>;
    delete dto.tenant;
    const price = typeof dto.pricePaise === "bigint" ? Number(dto.pricePaise) : dto.pricePaise;
    const originalPrice = typeof dto.originalPricePaise === "bigint" ? Number(dto.originalPricePaise) : dto.originalPricePaise;
    dto.pricing = { mode: dto.pricingMode, pricePaise: price, originalPricePaise: originalPrice, offerStartsAt: dto.offerStartsAt, offerEndsAt: dto.offerEndsAt, refundWindowDays: dto.refundWindowDays, available: dto.pricingAvailable };
    dto.completionPolicy = { requiredLessonPercentage: dto.requiredLessonPercentage, requiredSectionIds: Array.isArray(dto.requiredSections) ? dto.requiredSections.map((entry) => (entry as { sectionId: string }).sectionId) : [], requiredAssessmentIds: Array.isArray(dto.requiredAssessments) ? dto.requiredAssessments.map((entry) => (entry as { assessmentId: string }).assessmentId) : [], minimumAssessmentPercentage: dto.minimumAssessmentPercentage, instructorApprovalRequired: dto.instructorApprovalRequired, certificateIssuance: dto.certificateIssuance, certificateExpiryDays: dto.certificateExpiryDays };
    for (const key of ["pricingMode", "pricePaise", "originalPricePaise", "offerStartsAt", "offerEndsAt", "refundWindowDays", "pricingAvailable", "requiredLessonPercentage", "requiredSections", "requiredAssessments", "minimumAssessmentPercentage", "instructorApprovalRequired", "certificateIssuance", "certificateExpiryDays"]) delete dto[key];
    return dto as Omit<T, "mutationVersion" | "enrollmentVersion">;
  }

  private enrollmentView<T extends { completedLessons: number; totalLessons: number; progressPercent: number }>(enrollment: T) {
    return { ...enrollment, progress: { completedLessons: enrollment.completedLessons, totalLessons: enrollment.totalLessons, percent: enrollment.progressPercent } };
  }

  private assertCourseEditable(status: string) {
    if (status === "archived") throw new PrismaCourseError(409, "COURSE_ARCHIVED");
  }

  async listManagedCourses(actorId: string, cursor?: string, limit = 12) {
    const memberships = await this.prisma.organizationMembership.findMany({
      where: { userId: actorId, status: "active", organization: { status: "active" } },
      include: { roleBindings: { select: { role: true } } },
    });
    const adminTenantIds = memberships.filter((membership) => rolesAllow(membership.roleBindings.map((r) => r.role), "course.manage")).map((m) => m.tenantId);
    const ownTenantIds = memberships.filter((membership) => rolesAllow(membership.roleBindings.map((r) => r.role), "course.manage.own")).map((m) => m.tenantId);
    const OR: Prisma.CourseWhereInput[] = [];
    if (adminTenantIds.length) OR.push({ tenantId: { in: adminTenantIds } });
    if (ownTenantIds.length) OR.push({ tenantId: { in: ownTenantIds }, ownerId: actorId });
    const assignedTenantIds = memberships.filter((membership) => rolesAllow(membership.roleBindings.map((r) => r.role), "batch.read")).map((m) => m.tenantId);
    if (assignedTenantIds.length) OR.push({ tenantId: { in: assignedTenantIds }, batchAssignments: { some: { tenantId: { in: assignedTenantIds }, batch: { memberships: { some: { userId: actorId, role: "INSTRUCTOR" } } } } } });
    if (!OR.length) return { items: [], nextCursor: null, hasMore: false };
    const after = this.decodeCursor(cursor);
    const pageSize = Math.min(50, Math.max(1, limit));
    const rows = await this.prisma.course.findMany({
      where: { ownerScope: "organization", OR, ...(after ? { AND: [{ OR: [{ updatedAt: { lt: after.createdAt } }, { updatedAt: after.createdAt, id: { lt: after.id } }] }] } : {}) },
      orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
      take: pageSize + 1,
      include: { sections: { orderBy: { position: "asc" } }, requiredSections: true, requiredAssessments: true },
    });
    const hasMore = rows.length > pageSize;
    const items = rows.slice(0, pageSize);
    const last = items.at(-1);
    return { items: items.map((course) => this.courseView(course)), hasMore, nextCursor: hasMore && last ? this.encodeCursor(last.updatedAt, last.id) : null };
  }

  async getManagedCourse(actorId: string, courseId: string) {
    const { course, tenantId } = await this.prisma.$transaction((tx) => this.assertManagedCourse(tx, courseId, actorId));
    const lessons = await this.prisma.lesson.findMany({ where: { tenantId, courseId }, orderBy: [{ position: "asc" }, { id: "asc" }] });
    return { course: this.courseView(course), lessons };
  }

  async updateCourse(actorId: string, courseId: string, input: Record<string, unknown>, requestId: string) {
    const permitted = ["title", "slug", "shortDescription", "description", "category", "subcategory", "difficulty", "language", "estimatedDurationMinutes", "tags", "learningObjectives", "prerequisites", "thumbnailReference"];
    const data: Record<string, unknown> = Object.fromEntries(Object.entries(input).filter(([key]) => permitted.includes(key)));
    const pricing = input.pricing as { mode: "FREE" | "PAID"; pricePaise: number; originalPricePaise: number | null; offerStartsAt: string | null; offerEndsAt: string | null; refundWindowDays: number; available: boolean } | undefined;
    if (pricing) Object.assign(data, {
      pricingMode: pricing.mode,
      pricePaise: BigInt(pricing.pricePaise),
      originalPricePaise: pricing.originalPricePaise == null ? null : BigInt(pricing.originalPricePaise),
      offerStartsAt: pricing.offerStartsAt ? new Date(pricing.offerStartsAt) : null,
      offerEndsAt: pricing.offerEndsAt ? new Date(pricing.offerEndsAt) : null,
      refundWindowDays: pricing.refundWindowDays,
      pricingAvailable: pricing.available,
    });
    const policy = input.completionPolicy as { requiredLessonPercentage: number; requiredSectionIds: string[]; requiredAssessmentIds: string[]; minimumAssessmentPercentage: number; instructorApprovalRequired: boolean; certificateIssuance: "automatic" | "instructor"; certificateExpiryDays: number | null } | undefined;
    if (policy) Object.assign(data, {
      requiredLessonPercentage: policy.requiredLessonPercentage,
      minimumAssessmentPercentage: policy.minimumAssessmentPercentage,
      instructorApprovalRequired: policy.instructorApprovalRequired,
      certificateIssuance: policy.certificateIssuance,
      certificateExpiryDays: policy.certificateExpiryDays,
    });
    try {
      return await this.prisma.$transaction(async (tx) => {
        const { course, tenantId } = await this.assertManagedCourse(tx, courseId, actorId);
        if (course.status === "archived") throw new PrismaCourseError(409, "COURSE_ARCHIVED");
        if (policy?.requiredSectionIds.length && (await tx.courseSection.count({ where: { courseId, id: { in: policy.requiredSectionIds } } })) !== policy.requiredSectionIds.length) throw new PrismaCourseError(422, "INVALID_SECTION");
        if (policy?.requiredAssessmentIds.length && (await tx.assessment.count({ where: { courseId, id: { in: policy.requiredAssessmentIds } } })) !== policy.requiredAssessmentIds.length) throw new PrismaCourseError(422, "INVALID_ASSESSMENT");
        const updated = await tx.course.update({ where: { id: courseId }, data: { ...data, mutationVersion: { increment: 1 } } });
        if (policy) {
          await tx.courseRequiredSection.deleteMany({ where: { courseId } });
          await tx.courseRequiredAssessment.deleteMany({ where: { courseId } });
          if (policy.requiredSectionIds.length) await tx.courseRequiredSection.createMany({ data: policy.requiredSectionIds.map((sectionId) => ({ courseId, sectionId })) });
          if (policy.requiredAssessmentIds.length) await tx.courseRequiredAssessment.createMany({ data: policy.requiredAssessmentIds.map((assessmentId) => ({ courseId, assessmentId })) });
        }
        await tx.auditEvent.create({ data: { tenantId, actorId, action: "course.updated", resourceType: "course", resourceId: courseId, requestId, metadata: { changedFields: Object.keys(data) } } });
        const full = await tx.course.findUnique({ where: { id: courseId }, include: { sections: { orderBy: { position: "asc" } }, requiredSections: true, requiredAssessments: true } });
        return this.courseView(full ?? updated);
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") throw new PrismaCourseError(409, "COURSE_SLUG_EXISTS");
      throw error;
    }
  }

  async archiveCourse(actorId: string, courseId: string, requestId: string) {
    return this.prisma.$transaction(async (tx) => {
      const { course, tenantId } = await this.assertManagedCourse(tx, courseId, actorId);
      if (course.status === "archived") return this.courseView(course);
      const updated = await tx.course.update({ where: { id: course.id }, data: { status: "archived", mutationVersion: { increment: 1 } } });
      await tx.auditEvent.create({ data: { tenantId, actorId, action: "course.archived", resourceType: "course", resourceId: course.id, requestId } });
      return this.courseView({ ...course, ...updated });
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  }

  async listCourseDiscovery(actorId: string, filters: { q?: string; category?: string; difficulty?: string; cursor?: string; limit: number }) {
    const memberships = await this.prisma.organizationMembership.findMany({ where: { userId: actorId, status: "active", organization: { status: "active" } }, select: { tenantId: true } });
    if (!memberships.length) return { items: [], nextCursor: null, hasMore: false };
    const after = this.decodeCursor(filters.cursor);
    const pageSize = Math.min(50, Math.max(1, filters.limit));
    const rows = await this.prisma.course.findMany({
      where: {
        ownerScope: "organization", status: "published", tenantId: { in: memberships.map((m) => m.tenantId) },
        ...(filters.category ? { category: filters.category } : {}),
        ...(filters.difficulty ? { difficulty: filters.difficulty as never } : {}),
        ...(filters.q ? { OR: [
          { title: { contains: filters.q, mode: "insensitive" } },
          { shortDescription: { contains: filters.q, mode: "insensitive" } },
          { description: { contains: filters.q, mode: "insensitive" } },
        ] } : {}),
        ...(after ? { AND: [{ OR: [{ createdAt: { lt: after.createdAt } }, { createdAt: after.createdAt, id: { lt: after.id } }] }] } : {}),
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: pageSize + 1,
        include: { sections: { where: { status: "published" }, orderBy: { position: "asc" } }, requiredSections: true, requiredAssessments: true },
    });
    const hasMore = rows.length > pageSize;
    const items = rows.slice(0, pageSize);
    const last = items.at(-1);
    return { items: items.map((course) => this.courseView(course)), hasMore, nextCursor: hasMore && last ? this.encodeCursor(last.createdAt, last.id) : null };
  }

  async listMyEnrollments(actorId: string) {
    const memberships = await this.prisma.organizationMembership.findMany({ where: { userId: actorId, status: "active", organization: { status: "active" } }, include: { roleBindings: { select: { role: true } } } });
    const tenantIds = memberships.filter((m) => rolesAllow(m.roleBindings.map((r) => r.role), "course.read")).map((m) => m.tenantId);
    if (!tenantIds.length) return [];
    const rows = await this.prisma.enrollment.findMany({
      where: { studentId: actorId, tenantId: { in: tenantIds }, status: { in: ["active", "completed"] }, tenant: { status: "active" }, course: { ownerScope: "organization", status: "published" } },
      include: { course: { include: { sections: { orderBy: { position: "asc" } }, requiredSections: true, requiredAssessments: true } } }, orderBy: [{ updatedAt: "desc" }, { id: "desc" }], take: 100,
    });
    return rows.map(({ course, ...enrollment }) => ({ enrollment: { id: enrollment.id, status: enrollment.status, progress: { completedLessons: enrollment.completedLessons, totalLessons: enrollment.totalLessons, percent: enrollment.progressPercent }, updatedAt: enrollment.updatedAt }, course: this.courseView(course) }));
  }

  async getMyEnrollment(actorId: string, enrollmentId: string) {
    const enrollment = await this.prisma.enrollment.findFirst({
      where: { id: enrollmentId, studentId: actorId, status: { in: ["active", "completed"] }, tenant: { status: "active" }, course: { ownerScope: "organization", status: "published" } },
      include: { course: { include: { sections: { orderBy: { position: "asc" } }, requiredSections: true, requiredAssessments: true } } },
    });
    if (!enrollment) throw new PrismaCourseError(404, "NOT_FOUND");
    const member = await this.prisma.organizationMembership.findFirst({ where: { tenantId: enrollment.tenantId, userId: actorId, status: "active", organization: { status: "active" } }, include: { roleBindings: { select: { role: true } } } });
    if (!member || !rolesAllow(member.roleBindings.map((r) => r.role), "course.read")) throw new PrismaCourseError(404, "NOT_FOUND");
    const [lessons, progressRows] = await Promise.all([
      this.prisma.lesson.findMany({ where: { tenantId: enrollment.tenantId, courseId: enrollment.courseId, status: "published" }, orderBy: [{ position: "asc" }, { id: "asc" }] }),
      this.prisma.lessonProgress.findMany({ where: { tenantId: enrollment.tenantId, courseId: enrollment.courseId, enrollmentId: enrollment.id, studentId: actorId } }),
    ]);
    const byLesson = new Map(progressRows.map((row) => [row.lessonId, row]));
    return { enrollment: { id: enrollment.id, status: enrollment.status, startedAt: enrollment.startedAt, completedAt: enrollment.completedAt, progress: { completedLessons: enrollment.completedLessons, totalLessons: enrollment.totalLessons, percent: enrollment.progressPercent } }, course: this.courseView(enrollment.course), lessons: lessons.map((lesson) => { const progress = byLesson.get(lesson.id); return { id: lesson.id, sectionId: lesson.sectionId, title: lesson.title, description: lesson.description, contentType: lesson.contentType, estimatedDurationMinutes: lesson.estimatedDurationMinutes, position: lesson.position, progress: progress ? { isComplete: progress.isComplete, completedAt: progress.completedAt, lastAccessedAt: progress.lastAccessedAt, videoProgress: { watchedSeconds: progress.watchedSeconds, lastPositionSeconds: progress.lastPositionSeconds } } : { isComplete: false, completedAt: null, lastAccessedAt: null, videoProgress: null } }; }) };
  }

  async accessLesson(actorId: string, courseId: string, lessonId: string) {
    const lesson = await this.prisma.lesson.findFirst({ where: { id: lessonId, courseId, status: "published", course: { status: "published", ownerScope: "organization" } } });
    if (!lesson) throw new PrismaCourseError(404, "NOT_FOUND");
    const [membership, enrollment] = await Promise.all([
      this.prisma.organizationMembership.findFirst({ where: { tenantId: lesson.tenantId, userId: actorId, status: "active", organization: { status: "active" } }, include: { roleBindings: { select: { role: true } } } }),
      this.prisma.enrollment.findFirst({ where: { tenantId: lesson.tenantId, courseId, studentId: actorId, status: { in: ["active", "completed"] } }, select: { id: true } }),
    ]);
    if (!membership || !rolesAllow(membership.roleBindings.map((r) => r.role), "course.read") || !enrollment) throw new PrismaCourseError(403, "ENROLLMENT_REQUIRED");
    return lesson;
  }

  async listManagedLessons(actorId: string, courseId: string) {
    const { tenantId } = await this.prisma.$transaction((tx) => this.assertManagedCourse(tx, courseId, actorId));
    return this.prisma.lesson.findMany({ where: { tenantId, courseId }, orderBy: [{ position: "asc" }, { id: "asc" }] });
  }

  async createSection(actorId: string, courseId: string, input: { title: string; description?: string; requiredForCompletion?: boolean }, requestId: string) {
    return this.prisma.$transaction(async (tx) => {
      const { course, tenantId } = await this.assertManagedCourse(tx, courseId, actorId);
      if (course.status === "archived") throw new PrismaCourseError(409, "COURSE_ARCHIVED");
      const position = await tx.courseSection.count({ where: { courseId } });
      if (position >= 100) throw new PrismaCourseError(409, "SECTION_LIMIT");
      const section = await tx.courseSection.create({ data: { courseId, title: input.title, description: input.description ?? "", requiredForCompletion: input.requiredForCompletion ?? false, position, status: course.status === "published" ? "published" : "draft" } });
      await tx.auditEvent.create({ data: { tenantId, actorId, action: "course.section.created", resourceType: "section", resourceId: section.id, requestId, metadata: { courseId } } });
      return { ...section, id: section.id };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  }

  async updateSection(actorId: string, courseId: string, sectionId: string, input: { title?: string; description?: string; requiredForCompletion?: boolean }, requestId: string) {
    return this.prisma.$transaction(async (tx) => {
      const { course, tenantId } = await this.assertManagedCourse(tx, courseId, actorId);
      this.assertCourseEditable(course.status);
      const section = await tx.courseSection.findFirst({ where: { id: sectionId, courseId } });
      if (!section) throw new PrismaCourseError(404, "NOT_FOUND");
      const updated = await tx.courseSection.update({ where: { id: sectionId }, data: input });
      await tx.auditEvent.create({ data: { tenantId, actorId, action: "course.section.updated", resourceType: "section", resourceId: sectionId, requestId, metadata: { courseId, changedFields: Object.keys(input) } } });
      return { ...updated, id: updated.id };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  }

  async deleteLesson(actorId: string, courseId: string, lessonId: string, requestId: string) {
    return this.prisma.$transaction(async (tx) => {
      const { course, tenantId } = await this.assertManagedCourse(tx, courseId, actorId);
      if (course.status === "archived") throw new PrismaCourseError(409, "COURSE_ARCHIVED");
      const lesson = await tx.lesson.findFirst({ where: { id: lessonId, tenantId, courseId } });
      if (!lesson) throw new PrismaCourseError(404, "NOT_FOUND");
      if (course.status === "published" && lesson.status === "published" && await tx.lesson.count({ where: { courseId, status: "published" } }) <= 1) throw new PrismaCourseError(409, "COURSE_REQUIRES_PUBLISHED_LESSON");
      const now = new Date();
      await tx.mediaAsset.updateMany({ where: { lessonId, state: "ready" }, data: { state: "deletion_requested", deletionRequestedAt: now } });
      await tx.mediaUploadIntent.updateMany({ where: { lessonId, state: { in: ["pending", "failed"] } }, data: { state: "failed", expiresAt: now } });
      await tx.lessonProgress.deleteMany({ where: { lessonId } });
      await tx.lesson.delete({ where: { id: lessonId } });
      const remaining = await tx.lesson.findMany({ where: { courseId }, orderBy: [{ position: "asc" }, { id: "asc" }] });
      for (let i = 0; i < remaining.length; i++) await tx.lesson.update({ where: { id: remaining[i]!.id }, data: { position: -(i + 1) } });
      for (let i = 0; i < remaining.length; i++) await tx.lesson.update({ where: { id: remaining[i]!.id }, data: { position: i } });
      const minutes = await tx.lesson.aggregate({ where: { courseId }, _sum: { estimatedDurationMinutes: true } });
      const publishedCount = await tx.lesson.count({ where: { courseId, status: "published" } });
      const enrollments = await tx.enrollment.findMany({ where: { tenantId, courseId } });
      for (const enrollment of enrollments) {
        const completedLessons = await tx.lessonProgress.count({ where: { tenantId, courseId, enrollmentId: enrollment.id, studentId: enrollment.studentId, isComplete: true } });
        await tx.enrollment.update({ where: { id: enrollment.id }, data: { totalLessons: publishedCount, completedLessons, progressPercent: publishedCount ? Math.floor(completedLessons * 100 / publishedCount) : 0, progressVersion: { increment: 1 } } });
      }
      await tx.course.update({ where: { id: courseId }, data: { estimatedDurationMinutes: minutes._sum.estimatedDurationMinutes ?? 0, mutationVersion: { increment: 1 } } });
      await tx.auditEvent.create({ data: { tenantId, actorId, action: "course.lesson.deleted", resourceType: "lesson", resourceId: lessonId, requestId, metadata: { courseId } } });
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  }

  async reorderLessons(actorId: string, courseId: string, lessonIds: string[], requestId: string) {
    return this.prisma.$transaction(async (tx) => {
      const { course, tenantId } = await this.assertManagedCourse(tx, courseId, actorId);
      this.assertCourseEditable(course.status);
      const lessons = await tx.lesson.findMany({ where: { tenantId, courseId }, orderBy: [{ position: "asc" }, { id: "asc" }] });
      if (lessons.length !== lessonIds.length || new Set(lessonIds).size !== lessonIds.length || lessonIds.some((id) => !lessons.some((lesson) => lesson.id === id))) throw new PrismaCourseError(422, "INVALID_LESSON_ORDER");
      for (let i = 0; i < lessonIds.length; i++) await tx.lesson.update({ where: { id: lessonIds[i]! }, data: { position: -(i + 1) } });
      for (let i = 0; i < lessonIds.length; i++) await tx.lesson.update({ where: { id: lessonIds[i]! }, data: { position: i } });
      await tx.auditEvent.create({ data: { tenantId, actorId, action: "course.lessons.reordered", resourceType: "course", resourceId: courseId, requestId, metadata: { lessonCount: lessonIds.length } } });
      return tx.lesson.findMany({ where: { courseId }, orderBy: [{ position: "asc" }, { id: "asc" }] });
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  }

  async moveLesson(actorId: string, courseId: string, lessonId: string, sectionId: string | null, position: number, requestId: string) {
    return this.prisma.$transaction(async (tx) => {
      const { course, tenantId } = await this.assertManagedCourse(tx, courseId, actorId);
      this.assertCourseEditable(course.status);
      if (sectionId && !await tx.courseSection.findFirst({ where: { id: sectionId, courseId } })) throw new PrismaCourseError(404, "NOT_FOUND");
      const lesson = await tx.lesson.findFirst({ where: { id: lessonId, tenantId, courseId } });
      if (!lesson) throw new PrismaCourseError(404, "NOT_FOUND");
      const peers = await tx.lesson.findMany({ where: { tenantId, courseId, sectionId, id: { not: lessonId } }, orderBy: [{ position: "asc" }, { id: "asc" }] });
      if (position > peers.length) throw new PrismaCourseError(422, "INVALID_LESSON_POSITION");
      const target = [...peers]; target.splice(position, 0, lesson);
      const others = await tx.lesson.findMany({ where: { tenantId, courseId, sectionId: { not: sectionId }, id: { not: lessonId } }, orderBy: [{ position: "asc" }, { id: "asc" }] });
      const ordered = [...others, ...target];
      for (let i = 0; i < ordered.length; i++) await tx.lesson.update({ where: { id: ordered[i]!.id }, data: { position: -(i + 1) } });
      let moved;
      for (let i = 0; i < ordered.length; i++) moved = await tx.lesson.update({ where: { id: ordered[i]!.id }, data: { position: i, ...(ordered[i]!.id === lessonId ? { sectionId } : {}) } });
      await tx.auditEvent.create({ data: { tenantId, actorId, action: "course.lesson.moved", resourceType: "lesson", resourceId: lessonId, requestId, metadata: { courseId, sectionId, position } } });
      return tx.lesson.findUnique({ where: { id: lessonId } });
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  }

  async deleteSection(actorId: string, courseId: string, sectionId: string, requestId: string) {
    return this.prisma.$transaction(async (tx) => {
      const { course, tenantId } = await this.assertManagedCourse(tx, courseId, actorId);
      this.assertCourseEditable(course.status);
      const section = await tx.courseSection.findFirst({ where: { id: sectionId, courseId } });
      if (!section) throw new PrismaCourseError(404, "NOT_FOUND");
      if (await tx.lesson.count({ where: { courseId, sectionId } })) throw new PrismaCourseError(409, "SECTION_NOT_EMPTY");
      await tx.courseRequiredSection.deleteMany({ where: { courseId, sectionId } });
      await tx.courseSection.delete({ where: { id: sectionId } });
      const sections = await tx.courseSection.findMany({ where: { courseId }, orderBy: [{ position: "asc" }, { id: "asc" }] });
      for (let i = 0; i < sections.length; i++) await tx.courseSection.update({ where: { id: sections[i]!.id }, data: { position: -(i + 1) } });
      for (let i = 0; i < sections.length; i++) await tx.courseSection.update({ where: { id: sections[i]!.id }, data: { position: i } });
      await tx.auditEvent.create({ data: { tenantId, actorId, action: "course.section.deleted", resourceType: "section", resourceId: sectionId, requestId, metadata: { courseId, title: section.title } } });
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  }

  async reorderSections(actorId: string, courseId: string, sectionIds: string[], requestId: string) {
    return this.prisma.$transaction(async (tx) => {
      const { course, tenantId } = await this.assertManagedCourse(tx, courseId, actorId);
      this.assertCourseEditable(course.status);
      const current = await tx.courseSection.findMany({ where: { courseId }, orderBy: { position: "asc" } });
      if (current.length !== sectionIds.length || new Set(sectionIds).size !== sectionIds.length || sectionIds.some((id) => !current.some((s) => s.id === id))) throw new PrismaCourseError(422, "INVALID_SECTION_ORDER");
      for (let i = 0; i < sectionIds.length; i++) await tx.courseSection.update({ where: { id: sectionIds[i]! }, data: { position: -(i + 1) } });
      for (let i = 0; i < sectionIds.length; i++) await tx.courseSection.update({ where: { id: sectionIds[i]! }, data: { position: i } });
      await tx.auditEvent.create({ data: { tenantId, actorId, action: "course.sections.reordered", resourceType: "course", resourceId: courseId, requestId, metadata: { sectionCount: sectionIds.length } } });
      return tx.courseSection.findMany({ where: { courseId }, orderBy: { position: "asc" } });
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  }

  async createLesson(actorId: string, courseId: string, input: Record<string, unknown> & { sectionId?: string | null }, requestId: string) {
    return this.prisma.$transaction(async (tx) => {
      const { course, tenantId } = await this.assertManagedCourse(tx, courseId, actorId);
      if (course.status === "archived") throw new PrismaCourseError(409, "COURSE_ARCHIVED");
      if (input.sectionId && !await tx.courseSection.findFirst({ where: { id: input.sectionId, courseId } })) throw new PrismaCourseError(404, "NOT_FOUND");
      const position = await tx.lesson.count({ where: { courseId } });
      if (position >= 200) throw new PrismaCourseError(409, "LESSON_LIMIT");
      const lesson = await tx.lesson.create({ data: {
        tenantId, courseId, sectionId: input.sectionId ?? null,
        title: String(input.title), description: String(input.description ?? ""),
        contentType: input.contentType as never, contentData: input.contentData as Prisma.InputJsonValue ?? Prisma.JsonNull,
        content: typeof input.content === "string" ? input.content : null,
        externalUrl: typeof input.externalUrl === "string" ? input.externalUrl : null,
        resourceLinks: (input.resourceLinks ?? []) as Prisma.InputJsonValue,
        estimatedDurationMinutes: Number(input.estimatedDurationMinutes ?? 0), position,
        status: course.status === "published" ? "published" : "draft",
      } });
      if (lesson.status === "published") {
        await tx.enrollment.updateMany({ where: { tenantId, courseId }, data: { totalLessons: { increment: 1 }, progressVersion: { increment: 1 } } });
      }
      const aggregate = await tx.lesson.aggregate({ where: { courseId }, _sum: { estimatedDurationMinutes: true } });
      await tx.course.update({ where: { id: courseId }, data: { estimatedDurationMinutes: aggregate._sum.estimatedDurationMinutes ?? 0, mutationVersion: { increment: 1 } } });
      await tx.auditEvent.create({ data: { tenantId, actorId, action: "course.lesson.created", resourceType: "lesson", resourceId: lesson.id, requestId, metadata: { courseId } } });
      return lesson;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  }

  async updateLesson(actorId: string, courseId: string, lessonId: string, input: Record<string, unknown>, requestId: string) {
    const fields = ["title", "description", "contentType", "contentData", "content", "externalUrl", "resourceLinks", "estimatedDurationMinutes", "sectionId"];
    const data = Object.fromEntries(Object.entries(input).filter(([key]) => fields.includes(key))) as Prisma.LessonUpdateInput;
    return this.prisma.$transaction(async (tx) => {
      const { course, tenantId } = await this.assertManagedCourse(tx, courseId, actorId);
      this.assertCourseEditable(course.status);
      const lesson = await tx.lesson.findFirst({ where: { id: lessonId, courseId, tenantId } });
      if (!lesson) throw new PrismaCourseError(404, "NOT_FOUND");
      if (typeof input.sectionId === "string" && !await tx.courseSection.findFirst({ where: { id: input.sectionId, courseId } })) throw new PrismaCourseError(404, "NOT_FOUND");
      const updated = await tx.lesson.update({ where: { id: lessonId }, data });
      if (Object.hasOwn(input, "estimatedDurationMinutes")) {
        const total = await tx.lesson.aggregate({ where: { courseId }, _sum: { estimatedDurationMinutes: true } });
        await tx.course.update({ where: { id: courseId }, data: { estimatedDurationMinutes: total._sum.estimatedDurationMinutes ?? 0 } });
      }
      await tx.auditEvent.create({ data: { tenantId, actorId, action: "course.lesson.updated", resourceType: "lesson", resourceId: lessonId, requestId, metadata: { courseId, changedFields: Object.keys(data) } } });
      return updated;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  }

  private async assertManagedCourse(
    tx: Prisma.TransactionClient,
    courseId: string,
    actorId: string,
  ) {
    const course = await tx.course.findFirst({
      where: { id: courseId, ownerScope: "organization" },
      include: { sections: { orderBy: { position: "asc" } }, requiredSections: true, requiredAssessments: true },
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
    const assignedInstructor = rolesAllow(roles, "batch.read") && await hasAssignedBatchCourseAccess(tx, course.tenantId, course.id, actorId);
    if (!canManageAny && !canManageOwn && !assignedInstructor) throw new PrismaCourseError(403, "FORBIDDEN");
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
      pricing?: { mode: "FREE" | "PAID"; pricePaise: number; originalPricePaise: number | null; offerStartsAt: string | null; offerEndsAt: string | null; refundWindowDays: number; available: boolean };
      completionPolicy?: { requiredLessonPercentage: number; requiredSectionIds: string[]; requiredAssessmentIds: string[]; minimumAssessmentPercentage: number; instructorApprovalRequired: boolean; certificateIssuance: "automatic" | "instructor"; certificateExpiryDays: number | null };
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
      if (input.completionPolicy?.requiredSectionIds.length) throw new PrismaCourseError(422, "INVALID_SECTION");
      try { if (this.assertCourseEntitlement) await this.assertCourseEntitlement(tx, organizationId); }
      catch (error) { if (error instanceof PrismaSubscriptionError) throw new PrismaCourseError(409, error.code); throw error; }

      const pricing = input.pricing;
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
          pricingMode: pricing?.mode ?? "FREE",
          pricePaise: BigInt(pricing?.pricePaise ?? 0),
          originalPricePaise: pricing?.originalPricePaise == null ? null : BigInt(pricing.originalPricePaise),
          offerStartsAt: pricing?.offerStartsAt ? new Date(pricing.offerStartsAt) : null,
          offerEndsAt: pricing?.offerEndsAt ? new Date(pricing.offerEndsAt) : null,
          refundWindowDays: pricing?.refundWindowDays ?? 7,
          pricingAvailable: pricing?.available ?? true,
          requiredLessonPercentage: input.completionPolicy?.requiredLessonPercentage ?? 100,
          minimumAssessmentPercentage: input.completionPolicy?.minimumAssessmentPercentage ?? 0,
          instructorApprovalRequired: input.completionPolicy?.instructorApprovalRequired ?? false,
          certificateIssuance: input.completionPolicy?.certificateIssuance ?? "automatic",
          certificateExpiryDays: input.completionPolicy?.certificateExpiryDays ?? null,
          status: "draft",
        },
      });
      const requiredSectionIds = input.completionPolicy?.requiredSectionIds ?? [];
      const requiredAssessmentIds = input.completionPolicy?.requiredAssessmentIds ?? [];
      if (requiredAssessmentIds.length && (await tx.assessment.count({ where: { courseId: course.id, id: { in: requiredAssessmentIds } } })) !== requiredAssessmentIds.length) throw new PrismaCourseError(422, "INVALID_ASSESSMENT");
      if (requiredAssessmentIds.length) await tx.courseRequiredAssessment.createMany({ data: requiredAssessmentIds.map((assessmentId) => ({ courseId: course.id, assessmentId })) });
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
      const full = await tx.course.findUnique({ where: { id: course.id }, include: { sections: { orderBy: { position: "asc" } }, requiredSections: true, requiredAssessments: true } });
      return this.courseView(full ?? course);
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  }

  async publishCourse(actorId: string, courseId: string, requestId: string) {
    return this.prisma.$transaction(async (tx) => {
      const { course, tenantId } = await this.assertManagedCourse(tx, courseId, actorId);
      if (course.status !== "draft") throw new PrismaCourseError(409, course.status === "archived" ? "COURSE_ARCHIVED" : "COURSE_NOT_DRAFT");
      const draftLessons = await tx.lesson.findMany({ where: { tenantId, courseId: course.id, status: "draft" }, select: { contentType: true, contentData: true } });
      const lessonCount = draftLessons.length;
      if (lessonCount < 1) throw new PrismaCourseError(422, "COURSE_REQUIRES_LESSONS");
      if (draftLessons.some((lesson) => ["video", "document", "resource"].includes(lesson.contentType) && !lesson.contentData)) throw new PrismaCourseError(422, "LESSON_MEDIA_REQUIRED");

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
      const assignedBatches = await tx.batchCourse.findMany({ where: { tenantId, courseId: course.id }, select: { batchId: true } });
      const students = assignedBatches.length ? await tx.batchMembership.findMany({ where: { tenantId, batchId: { in: assignedBatches.map((item) => item.batchId) }, role: "STUDENT" }, select: { userId: true } }) : [];
      for (const student of students) {
        await tx.enrollment.upsert({
          where: { tenantId_courseId_studentId: { tenantId, courseId: course.id, studentId: student.userId } },
          create: { tenantId, courseId: course.id, studentId: student.userId, status: "active", totalLessons: lessonCount, completedLessons: 0, progressPercent: 0 },
          update: {},
        });
      }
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
      const full = await tx.course.findUnique({ where: { id: course.id }, include: { sections: { orderBy: { position: "asc" } }, requiredSections: true, requiredAssessments: true } });
      return this.courseView(full ?? { ...course, ...updated });
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  }

  async getPublishedCourse(actorId: string, courseId: string) {
    const course = await this.prisma.course.findFirst({
      where: { id: courseId, ownerScope: "organization", status: "published" },
      include: {
        tenant: { select: { name: true } },
        sections: { where: { status: "published" }, orderBy: { position: "asc" } },
        requiredSections: true,
        requiredAssessments: true,
      },
    });
    if (!course || !course.tenantId) throw new PrismaCourseError(404, "NOT_FOUND");
    const membership = await this.prisma.organizationMembership.findFirst({
      where: { tenantId: course.tenantId, userId: actorId, status: "active", organization: { status: "active" } },
      include: { roleBindings: { select: { role: true } } },
    });
    if (!membership || !rolesAllow(membership.roleBindings.map((r) => r.role), "course.read")) throw new PrismaCourseError(404, "NOT_FOUND");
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
      course: { ...this.courseView(course), organizationName: course.tenant?.name ?? "" },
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
      let membership = await tx.organizationMembership.findUnique({
        where: { tenantId_userId: { tenantId: course.tenantId, userId: actorId } },
        include: { roleBindings: { select: { role: true } } },
      });
      if (!membership || membership.status !== "active" || !rolesAllow(membership.roleBindings.map((role) => role.role), "course.read")) {
        throw new PrismaCourseError(403, "FORBIDDEN");
      }
      const totalLessons = await tx.lesson.count({
        where: { tenantId: course.tenantId, courseId: course.id, status: "published" },
      });
      if (totalLessons < 1) throw new PrismaCourseError(409, "COURSE_HAS_NO_PUBLISHED_LESSONS");
      if (computeCurrentPricePaise(course) > 0) throw new PrismaCourseError(409, "PAYMENT_REQUIRED");

      const existing = await tx.enrollment.findUnique({
        where: { tenantId_courseId_studentId: { tenantId: course.tenantId, courseId: course.id, studentId: actorId } },
      });
      if (existing) return { enrollment: this.enrollmentView(existing), created: false };

      const enrollment = await tx.enrollment.create({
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
      return { enrollment: this.enrollmentView(enrollment), created: true };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  }

  async recordVideoProgress(actorId: string, courseId: string, lessonId: string, positionSeconds: number) {
    return this.prisma.$transaction(async (tx) => {
      const lesson = await tx.lesson.findFirst({
        where: { id: lessonId, courseId, status: "published", course: { status: "published", ownerScope: "organization" } },
      });
      if (!lesson) throw new PrismaCourseError(404, "NOT_FOUND");
      const membership = await tx.organizationMembership.findFirst({ where: { tenantId: lesson.tenantId, userId: actorId, status: "active", organization: { status: "active" } }, include: { roleBindings: { select: { role: true } } } });
      if (!membership || !rolesAllow(membership.roleBindings.map((r) => r.role), "course.read")) throw new PrismaCourseError(404, "NOT_FOUND");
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
        : lesson.estimatedDurationMinutes * 60;
      if (!duration) throw new PrismaCourseError(409, "VIDEO_DURATION_UNAVAILABLE");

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

      const progress = await tx.lessonProgress.upsert({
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
      return { lessonId: lesson.id, durationSeconds: duration, watchedSeconds: Math.floor(progress.watchedSeconds), completionThresholdSeconds: Math.ceil(duration * 0.9) };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  }

  async completeLesson(actorId: string, courseId: string, lessonId: string, requestId = "course.lesson.completed") {
    const result = await this.prisma.$transaction(async (tx) => {
      const lesson = await tx.lesson.findFirst({
        where: { id: lessonId, courseId, status: "published", course: { status: "published", ownerScope: "organization" } },
      });
      if (!lesson) throw new PrismaCourseError(404, "NOT_FOUND");
      const membership = await tx.organizationMembership.findFirst({ where: { tenantId: lesson.tenantId, userId: actorId, status: "active", organization: { status: "active" } }, include: { roleBindings: { select: { role: true } } } });
      if (!membership || !rolesAllow(membership.roleBindings.map((r) => r.role), "course.read")) throw new PrismaCourseError(404, "NOT_FOUND");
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
          : lesson.estimatedDurationMinutes * 60;
        if (!duration) throw new PrismaCourseError(409, "VIDEO_DURATION_UNAVAILABLE");
        if ((existing?.watchedSeconds ?? 0) < Math.ceil(duration * 0.9)) {
          throw new PrismaCourseError(409, "VIDEO_WATCH_THRESHOLD_NOT_MET");
        }
      }

      const now = new Date();
      const newlyCompleted = !existing?.isComplete;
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
      if (newlyCompleted) await tx.auditEvent.create({ data: { tenantId: lesson.tenantId, actorId, action: "course.lesson.completed", resourceType: "lesson", resourceId: lesson.id, requestId, metadata: { courseId } } });
      const course = await tx.course.findFirst({ where: { id: courseId }, include: { sections: { orderBy: { position: "asc" } }, requiredSections: true, requiredAssessments: true } });
      if (!course) throw new PrismaCourseError(404, "NOT_FOUND");
      return { progress, enrollment: updatedEnrollment, course: this.courseView(course) };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    await this.onCompletionChange?.(actorId, courseId);
    const refreshedEnrollment = await this.prisma.enrollment.findUnique({ where: { id: result.enrollment.id } });
    const current = result.enrollment;
    return {
      ...result,
      progress: { lessonId, isComplete: true, completedAt: result.progress.completedAt },
      enrollment: { ...(refreshedEnrollment ?? current), progress: { completedLessons: current.completedLessons, totalLessons: current.totalLessons, percent: current.progressPercent } },
    };
  }

  async studentOverview(studentId: string) {
    const now = new Date();
    const [enrollments, recentProgress, attempts] = await Promise.all([
      this.prisma.enrollment.findMany({
        where: { studentId, status: { in: ["active", "completed"] } },
        include: { course: { select: { id: true, title: true } } },
      }),
      this.prisma.lessonProgress.findMany({
        where: { studentId },
        orderBy: { lastAccessedAt: "desc" },
        take: 5,
        include: {
          lesson: { select: { id: true, title: true, contentType: true } },
          course: { select: { id: true, title: true } },
        },
      }),
      this.prisma.assessmentAttempt.findMany({
        where: { studentId, state: { in: ["SUBMITTED", "GRADED"] } },
        orderBy: { updatedAt: "desc" },
        take: 25,
        include: {
          assessment: {
            select: {
              id: true,
              title: true,
              type: true,
              totalMarks: true,
              passingPercentage: true,
              resultVisibility: true,
            },
          },
          course: { select: { id: true, title: true } },
        },
      }),
    ]);

    const enrollmentByCourse = new Map(enrollments.map((e) => [e.courseId, e]));
    const courseIds = enrollments.map((e) => e.courseId);

    const assessments = courseIds.length
      ? await this.prisma.assessment.findMany({
          where: {
            courseId: { in: courseIds },
            status: "published",
            OR: [{ availableUntil: null }, { availableUntil: { gt: now } }],
          },
          orderBy: [{ availableUntil: "asc" }, { createdAt: "desc" }],
          take: 12,
        })
      : [];

    const attemptsByAssessment = new Map<string, number>();
    for (const a of attempts) {
      attemptsByAssessment.set(a.assessmentId, (attemptsByAssessment.get(a.assessmentId) ?? 0) + 1);
    }

    return {
      recentLessons: recentProgress.map((p) => ({
        lessonId: p.lessonId,
        lessonTitle: p.lesson.title,
        contentType: p.lesson.contentType,
        courseId: p.courseId,
        courseTitle: p.course.title,
        enrollmentId: p.enrollmentId,
        isComplete: p.isComplete,
        lastAccessedAt: p.lastAccessedAt,
      })),
      upcomingAssessments: assessments.map((a) => ({
        id: a.id,
        title: a.title,
        type: a.type,
        courseId: a.courseId,
        courseTitle: enrollmentByCourse.get(a.courseId)?.course.title ?? "Course",
        enrollmentId: enrollmentByCourse.get(a.courseId)?.id ?? "",
        availableUntil: a.availableUntil,
        attemptLimit: a.attemptLimit,
        attemptsUsed: attemptsByAssessment.get(a.id) ?? 0,
        totalMarks: a.totalMarks,
      })),
      grades: attempts.map((a) => {
        const visible = a.state === "GRADED" || a.assessment.resultVisibility === "immediate";
        return {
          attemptId: a.id,
          assessmentId: a.assessmentId,
          assessmentTitle: a.assessment.title,
          type: a.assessment.type,
          courseId: a.courseId,
          courseTitle: a.course.title,
          enrollmentId: enrollmentByCourse.get(a.courseId)?.id ?? "",
          state: a.state,
          gradingStatus: a.gradingStatus,
          marksAwarded: visible ? a.marksAwarded : null,
          totalMarks: a.assessment.totalMarks,
          percentage: visible ? a.percentage : null,
          passed: visible ? a.passed : null,
          feedback: a.state === "GRADED" ? a.feedback : "",
          submittedAt: a.submittedAt,
          gradedAt: a.gradedAt,
        };
      }),
    };
  }
}
