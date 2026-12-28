import { randomBytes } from "node:crypto";
import { Prisma, type PrismaClient } from "@prisma/client";
import { sha256 } from "../security/auth-crypto.js";
import { rolesAllow } from "../authorization/organization-policy.js";
import { hasAssignedBatchCourseAccess } from "../authorization/course-assignment.js";
import { generateCertificatePdf } from "./certificate-pdf.service.js";

const certificateSelect = {
  id: true,
  certificateId: true,
  status: true,
  issuedAt: true,
  completedAt: true,
  expiresAt: true,
  revokedAt: true,
  snapshot: true,
} satisfies Prisma.CertificateSelect;

export class PrismaCertificateError extends Error {
  constructor(readonly status: 403 | 404 | 409 | 410 | 422, readonly code: string) {
    super(code);
    this.name = "PrismaCertificateError";
  }
}

export class PrismaCertificateService {
  constructor(private readonly prisma: PrismaClient) {}

  async recalculateCourseCompletion(studentId: string, courseId: string) {
    return this.prisma.$transaction(async (tx) => {
      const course = await tx.course.findFirst({
        where: { id: courseId, ownerScope: "organization", status: "published" },
        include: {
          tenant: { select: { name: true } },
          requiredSections: { select: { sectionId: true } },
          requiredAssessments: { select: { assessmentId: true } },
          sections: { where: { requiredForCompletion: true }, select: { id: true } },
        },
      });
      if (!course || !course.tenantId) throw new PrismaCertificateError(404, "NOT_FOUND");
      const enrollment = await tx.enrollment.findFirst({
        where: { tenantId: course.tenantId, courseId: course.id, studentId, status: { in: ["active", "completed"] } },
      });
      if (!enrollment) throw new PrismaCertificateError(404, "NOT_FOUND");

      const lessonPercentMet = enrollment.progressPercent >= course.requiredLessonPercentage;

      let requiredSectionsMet = true;
      const requiredSectionIds = new Set([...course.requiredSections.map(({ sectionId }) => sectionId), ...(course.sections ?? []).map(({ id }) => id)]);
      for (const sectionId of requiredSectionIds) {
        const publishedInSection = await tx.lesson.findMany({
          where: { tenantId: course.tenantId, courseId: course.id, sectionId, status: "published" },
          select: { id: true },
        });
        if (publishedInSection.length > 0) {
          const completedCount = await tx.lessonProgress.count({
            where: {
              enrollmentId: enrollment.id,
              lessonId: { in: publishedInSection.map((l) => l.id) },
              isComplete: true,
            },
          });
          if (completedCount < publishedInSection.length) {
            requiredSectionsMet = false;
            break;
          }
        }
      }

      let requiredAssessmentsMet = true;
      const requiredAssessments = await tx.assessment.findMany({ where: { tenantId: course.tenantId, courseId: course.id, status: "published", OR: [{ requiredForCompletion: true }, { id: { in: course.requiredAssessments.map(({ assessmentId }) => assessmentId) } }] }, select: { id: true } });
      for (const { id: assessmentId } of requiredAssessments) {
        const passedAttempt = await tx.assessmentAttempt.findFirst({ where: { assessmentId, studentId, state: "GRADED", percentage: { gte: course.minimumAssessmentPercentage } }, select: { id: true } });
        if (!passedAttempt) { requiredAssessmentsMet = false; break; }
      }

      const eligible = lessonPercentMet && requiredSectionsMet && requiredAssessmentsMet;
      if (!eligible) return { eligible: false, completion: null, certificate: null };

      const now = new Date();
      const targetStatus = course.instructorApprovalRequired ? "pending_approval" : "completed";
      const completion = await tx.courseCompletion.upsert({
        where: { enrollmentId: enrollment.id },
        create: {
          tenantId: course.tenantId,
          courseId: course.id,
          enrollmentId: enrollment.id,
          studentId,
          status: targetStatus,
          eligibleAt: now,
          completedAt: targetStatus === "completed" ? now : null,
          policySnapshot: {
            requiredLessonPercentage: course.requiredLessonPercentage,
            minimumAssessmentPercentage: course.minimumAssessmentPercentage,
            instructorApprovalRequired: course.instructorApprovalRequired,
          },
          detailsSnapshot: { progressPercent: enrollment.progressPercent },
        },
        update: {},
      });

      let certificate = await tx.certificate.findUnique({
        where: { enrollmentId: enrollment.id },
        select: certificateSelect,
      });
      if (completion.status === "completed" && course.certificateIssuance === "automatic" && !certificate) {
        certificate = await this.createCertificateRecord(tx, {
          tenantId: course.tenantId,
          courseId: course.id,
          enrollmentId: enrollment.id,
          completionId: completion.id,
          studentId,
          courseTitle: course.title,
          organizationName: course.tenant?.name ?? "",
          completedAt: completion.completedAt ?? now,
          expiryDays: course.certificateExpiryDays,
        });
        await tx.auditEvent.create({ data: { tenantId: course.tenantId, actorId: studentId, action: "certificate.issued", resourceType: "certificate", resourceId: certificate.certificateId, requestId: "course.completion.automatic", metadata: { courseId: course.id } } });
      }
      if (completion.status === "completed") await tx.enrollment.update({ where: { id: enrollment.id }, data: { status: "completed", completedAt: completion.completedAt ?? now } });

      return { eligible: true, completion, certificate };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  }

  private async createCertificateRecord(
    tx: Prisma.TransactionClient,
    input: {
      tenantId: string;
      courseId: string;
      enrollmentId: string;
      completionId: string;
      studentId: string;
      courseTitle: string;
      organizationName: string;
      completedAt: Date;
      expiryDays: number | null;
    },
  ) {
    const [student, organization, owner] = await Promise.all([
      tx.user.findUnique({ where: { id: input.studentId }, select: { displayName: true, status: true } }),
      tx.organization.findUnique({ where: { id: input.tenantId }, select: { name: true, settings: true } }),
      tx.course.findUnique({ where: { id: input.courseId }, select: { owner: { select: { displayName: true } } } }),
    ]);
    if (!student || student.status !== "active" || !organization) throw new PrismaCertificateError(409, "CERTIFICATE_PROFILE_UNAVAILABLE");
    const verificationCode = randomBytes(32).toString("base64url");
    const certificateId = `LS-${randomBytes(8).toString("hex").toUpperCase()}`;
    const issuedAt = new Date();
    const expiresAt = input.expiryDays ? new Date(issuedAt.getTime() + input.expiryDays * 86_400_000) : null;

    return tx.certificate.create({
      data: {
        certificateId,
        tenantId: input.tenantId,
        courseId: input.courseId,
        enrollmentId: input.enrollmentId,
        completionId: input.completionId,
        studentId: input.studentId,
        verificationCode,
        verificationCodeHash: sha256(verificationCode),
        status: "ISSUED",
        issuedAt,
        completedAt: input.completedAt,
        expiresAt,
        snapshot: {
          studentDisplayName: student?.displayName ?? "Learner",
          courseTitle: input.courseTitle,
          organizationName: organization.name,
          issuerDisplayName: String((organization.settings as Record<string, unknown> | null)?.certificateIssuerName ?? "").trim() || owner?.owner.displayName || "LearnSphere Instructor",
        },
      },
      select: certificateSelect,
    });
  }

  async revokeCertificate(actorId: string, courseId: string, certificateId: string, reason: string, requestId: string) {
    return this.prisma.$transaction(async (tx) => {
      const course = await tx.course.findFirst({ where: { id: courseId, ownerScope: "organization" } });
      if (!course || !course.tenantId) throw new PrismaCertificateError(404, "NOT_FOUND");
      const membership = await tx.organizationMembership.findFirst({
        where: { tenantId: course.tenantId, userId: actorId, status: "active" },
        include: { roleBindings: { select: { role: true } } },
      });
      const roles = membership?.roleBindings.map((r) => r.role) ?? [];
      const assigned = membership && rolesAllow(roles, "batch.read") && await hasAssignedBatchCourseAccess(tx, course.tenantId, course.id, actorId);
      if (!membership || (!rolesAllow(roles, "course.manage") && !(rolesAllow(roles, "course.manage.own") && course.ownerId === actorId) && !assigned)) {
        throw new PrismaCertificateError(403, "FORBIDDEN");
      }

      const cert = await tx.certificate.findFirst({
        where: { certificateId, courseId, tenantId: course.tenantId },
        select: certificateSelect,
      });
      if (!cert) throw new PrismaCertificateError(404, "NOT_FOUND");
      if (cert.status === "REVOKED") return this.publicView(cert);

      const updated = await tx.certificate.update({
        where: { id: cert.id },
        data: { status: "REVOKED", revokedAt: new Date(), revokedBy: actorId, revocationReason: reason },
        select: certificateSelect,
      });
      await tx.auditEvent.create({
        data: {
          tenantId: course.tenantId,
          actorId,
          action: "certificate.revoked",
          resourceType: "certificate",
          resourceId: cert.certificateId,
          requestId,
          metadata: { reason },
        },
      });
      return this.publicView(updated);
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  }

  async verifyCertificate(code: string) {
    if (!/^[A-Za-z0-9_-]{40,60}$/.test(code)) return { valid: false, status: "INVALID" as const };
    const cert = await this.prisma.certificate.findUnique({
      where: { verificationCodeHash: sha256(code) },
      select: certificateSelect,
    });
    if (!cert) return { valid: false, status: "INVALID" as const };

    const now = new Date();
    const effectiveStatus = cert.status === "REVOKED"
      ? "REVOKED"
      : cert.expiresAt && cert.expiresAt <= now
        ? "EXPIRED"
        : cert.status;

    const snapshot = cert.snapshot as { studentDisplayName: string; courseTitle: string; organizationName: string; issuerDisplayName: string };
    return {
      valid: effectiveStatus === "ISSUED",
      status: effectiveStatus,
      certificate: {
        certificateId: cert.certificateId,
        status: effectiveStatus,
        studentDisplayName: snapshot.studentDisplayName,
        courseTitle: snapshot.courseTitle,
        organizationName: snapshot.organizationName,
        issuerDisplayName: snapshot.issuerDisplayName,
        issuedAt: cert.issuedAt,
        completedAt: cert.completedAt,
        expiresAt: cert.expiresAt,
        revokedAt: cert.revokedAt,
      },
    };
  }

  private async managedCourse(actorId: string, courseId: string) {
    const course = await this.prisma.course.findFirst({ where: { id: courseId, ownerScope: "organization" }, include: { tenant: true } });
    if (!course?.tenantId) throw new PrismaCertificateError(404, "NOT_FOUND");
    const membership = await this.prisma.organizationMembership.findFirst({ where: { tenantId: course.tenantId, userId: actorId, status: "active" }, include: { roleBindings: { select: { role: true } } } });
    const roles = membership?.roleBindings.map((r) => r.role) ?? [];
    const assigned = membership && rolesAllow(roles, "batch.read") && await this.prisma.$transaction((tx) => hasAssignedBatchCourseAccess(tx, course.tenantId!, course.id, actorId));
    if (!membership || (!rolesAllow(roles, "course.manage") && !(rolesAllow(roles, "course.manage.own") && course.ownerId === actorId) && !assigned)) throw new PrismaCertificateError(403, "FORBIDDEN");
    return course;
  }

  async completionStatus(studentId: string, courseId: string) {
    const enrollment = await this.prisma.enrollment.findFirst({ where: { studentId, courseId } });
    if (!enrollment) throw new PrismaCertificateError(403, "ENROLLMENT_REQUIRED");
    const completion = await this.prisma.courseCompletion.findUnique({ where: { enrollmentId: enrollment.id } });
    return { status: completion?.status ?? "in_progress", eligible: Boolean(completion), eligibleAt: completion?.eligibleAt ?? null, completedAt: completion?.completedAt ?? null, policy: completion?.policySnapshot ?? null, details: completion?.detailsSnapshot ?? null };
  }

  async studentCertificates(studentId: string) {
    const rows = await this.prisma.certificate.findMany({ where: { studentId }, orderBy: { issuedAt: "desc" }, select: { ...certificateSelect, verificationCode: true } });
    return rows.map((cert) => ({ ...this.publicView(cert), verificationCode: cert.verificationCode }));
  }

  async instructorCertificates(actorId: string, courseId: string) {
    await this.managedCourse(actorId, courseId);
    return (await this.prisma.certificate.findMany({ where: { courseId }, orderBy: { issuedAt: "desc" }, select: certificateSelect })).map((c) => this.publicView(c));
  }

  private publicView(cert: { certificateId: string; status: string; snapshot: Prisma.JsonValue; issuedAt: Date; completedAt: Date; expiresAt: Date | null; revokedAt: Date | null }) {
    const snapshot = cert.snapshot as { studentDisplayName?: string; courseTitle?: string; organizationName?: string; issuerDisplayName?: string };
    return { certificateId: cert.certificateId, status: cert.status === "ISSUED" && cert.expiresAt && cert.expiresAt <= new Date() ? "EXPIRED" : cert.status, studentDisplayName: snapshot.studentDisplayName, courseTitle: snapshot.courseTitle, organizationName: snapshot.organizationName, issuerDisplayName: snapshot.issuerDisplayName, issuedAt: cert.issuedAt, completedAt: cert.completedAt, expiresAt: cert.expiresAt, revokedAt: cert.revokedAt };
  }

  async eligibleCompletions(actorId: string, courseId: string) {
    await this.managedCourse(actorId, courseId);
    const rows = await this.prisma.courseCompletion.findMany({ where: { courseId, status: { in: ["pending_approval", "completed"] }, certificate: null }, include: { student: { select: { displayName: true } } }, orderBy: { eligibleAt: "asc" } });
    return rows.map((r) => ({ studentId: r.studentId, studentDisplayName: r.student.displayName, eligibleAt: r.eligibleAt, status: r.status, details: r.detailsSnapshot }));
  }

  async issueEligible(actorId: string, courseId: string, studentId: string, requestId: string) {
    return this.prisma.$transaction(async (tx) => {
      const course = await this.managedCourse(actorId, courseId);
      const completion = await tx.courseCompletion.findFirst({ where: { courseId, studentId }, include: { course: { include: { tenant: true } } } });
      if (!completion || completion.status === "pending_approval") throw new PrismaCertificateError(409, "COMPLETION_NOT_APPROVED");
      if (course.certificateIssuance !== "instructor") throw new PrismaCertificateError(409, "INSTRUCTOR_ISSUANCE_DISABLED");
      const old = await tx.certificate.findUnique({ where: { enrollmentId: completion.enrollmentId }, select: certificateSelect });
      if (old) return { certificateId: old.certificateId, issuedAt: old.issuedAt };
      const cert = await this.createCertificateRecord(tx, { tenantId: completion.tenantId, courseId, enrollmentId: completion.enrollmentId, completionId: completion.id, studentId, courseTitle: completion.course.title, organizationName: completion.course.tenant?.name ?? "", completedAt: completion.completedAt ?? completion.eligibleAt, expiryDays: course.certificateExpiryDays });
      await tx.auditEvent.create({ data: { tenantId: completion.tenantId, actorId, action: "certificate.issued", resourceType: "certificate", resourceId: cert.certificateId, requestId, metadata: { courseId } } });
      return { certificateId: cert.certificateId, issuedAt: cert.issuedAt };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  }

  async approveCompletion(actorId: string, courseId: string, studentId: string, requestId: string) {
    return this.prisma.$transaction(async (tx) => {
      const course = await this.managedCourse(actorId, courseId);
      const completion = await tx.courseCompletion.findFirst({ where: { courseId, studentId } });
      if (!completion) throw new PrismaCertificateError(404, "NOT_FOUND");
      if (completion.status !== "pending_approval") return completion;
      const now = new Date();
      const updated = await tx.courseCompletion.update({ where: { id: completion.id }, data: { status: "completed", completedAt: now, approvedBy: actorId } });
      await tx.enrollment.update({ where: { id: completion.enrollmentId }, data: { status: "completed", completedAt: now } });
      await tx.auditEvent.create({ data: { tenantId: completion.tenantId, actorId, action: "course.completion.approved", resourceType: "completion", resourceId: completion.id, requestId, metadata: { courseId } } });
      if (course.certificateIssuance === "automatic") await this.createCertificateRecord(tx, { tenantId: completion.tenantId, courseId, enrollmentId: completion.enrollmentId, completionId: completion.id, studentId, courseTitle: course.title, organizationName: (await tx.organization.findUnique({ where: { id: completion.tenantId } }))?.name ?? "", completedAt: now, expiryDays: course.certificateExpiryDays });
      return updated;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  }

  async certificatePdf(studentId: string, certificateId: string, publicOrigin: string) {
    const cert = await this.prisma.certificate.findFirst({ where: { certificateId, studentId }, select: { ...certificateSelect, verificationCode: true } });
    if (!cert) throw new PrismaCertificateError(404, "NOT_FOUND");
    if (cert.status !== "ISSUED" || (cert.expiresAt && cert.expiresAt <= new Date())) throw new PrismaCertificateError(410, "CERTIFICATE_UNAVAILABLE");
    const snapshot = cert.snapshot as { studentDisplayName: string; courseTitle: string; organizationName: string; issuerDisplayName: string };
    return generateCertificatePdf({ certificateId, studentName: snapshot.studentDisplayName, courseTitle: snapshot.courseTitle, organizationName: snapshot.organizationName, issuerName: snapshot.issuerDisplayName, completedAt: cert.completedAt, issuedAt: cert.issuedAt, verificationUrl: `${publicOrigin.replace(/\/$/, "")}/verify/${cert.verificationCode}` });
  }

  async coursePolicy(actorId: string, courseId: string) {
    await this.managedCourse(actorId, courseId);
    const course = await this.prisma.course.findUnique({ where: { id: courseId }, include: { sections: { orderBy: { position: "asc" } }, requiredSections: true, requiredAssessments: true } });
    if (!course) throw new PrismaCertificateError(404, "NOT_FOUND");
    return { completionPolicy: { requiredLessonPercentage: course.requiredLessonPercentage, requiredSectionIds: course.requiredSections.map((s) => s.sectionId), requiredAssessmentIds: course.requiredAssessments.map((a) => a.assessmentId), minimumAssessmentPercentage: course.minimumAssessmentPercentage, instructorApprovalRequired: course.instructorApprovalRequired, certificateIssuance: course.certificateIssuance, certificateExpiryDays: course.certificateExpiryDays }, sections: course.sections.map((s) => ({ id: s.id, title: s.title, requiredForCompletion: s.requiredForCompletion })) };
  }

  async updateCoursePolicy(actorId: string, courseId: string, policy: { requiredLessonPercentage: number; requiredSectionIds: string[]; requiredAssessmentIds: string[]; minimumAssessmentPercentage: number; instructorApprovalRequired: boolean; certificateIssuance: "automatic" | "instructor"; certificateExpiryDays: number | null }) {
    await this.managedCourse(actorId, courseId);
    if (policy.requiredSectionIds.length !== await this.prisma.courseSection.count({ where: { courseId, id: { in: policy.requiredSectionIds } } })) throw new PrismaCertificateError(422, "INVALID_SECTION");
    if (policy.requiredAssessmentIds.length !== await this.prisma.assessment.count({ where: { courseId, id: { in: policy.requiredAssessmentIds } } })) throw new PrismaCertificateError(422, "INVALID_ASSESSMENT");
    await this.prisma.$transaction(async (tx) => {
      await tx.course.update({ where: { id: courseId }, data: { requiredLessonPercentage: policy.requiredLessonPercentage, minimumAssessmentPercentage: policy.minimumAssessmentPercentage, instructorApprovalRequired: policy.instructorApprovalRequired, certificateIssuance: policy.certificateIssuance, certificateExpiryDays: policy.certificateExpiryDays } });
      await tx.courseRequiredSection.deleteMany({ where: { courseId } }); await tx.courseRequiredAssessment.deleteMany({ where: { courseId } });
      if (policy.requiredSectionIds.length) await tx.courseRequiredSection.createMany({ data: policy.requiredSectionIds.map((sectionId) => ({ courseId, sectionId })) });
      if (policy.requiredAssessmentIds.length) await tx.courseRequiredAssessment.createMany({ data: policy.requiredAssessmentIds.map((assessmentId) => ({ courseId, assessmentId })) });
    });
    return policy;
  }
}
