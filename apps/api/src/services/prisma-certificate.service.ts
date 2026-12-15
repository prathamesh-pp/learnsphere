import { randomBytes } from "node:crypto";
import { Prisma, type PrismaClient } from "@prisma/client";
import { sha256 } from "./session.service.js";
import { rolesAllow } from "./organization.service.js";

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
        },
      });
      if (!course || !course.tenantId) throw new PrismaCertificateError(404, "NOT_FOUND");
      const enrollment = await tx.enrollment.findFirst({
        where: { tenantId: course.tenantId, courseId: course.id, studentId, status: { in: ["active", "completed"] } },
      });
      if (!enrollment) throw new PrismaCertificateError(404, "NOT_FOUND");

      const lessonPercentMet = enrollment.progressPercent >= course.requiredLessonPercentage;

      let requiredSectionsMet = true;
      for (const { sectionId } of course.requiredSections) {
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
      for (const { assessmentId } of course.requiredAssessments) {
        const passedAttempt = await tx.assessmentAttempt.findFirst({
          where: {
            assessmentId,
            studentId,
            state: "GRADED",
            percentage: { gte: course.minimumAssessmentPercentage },
          },
          select: { id: true },
        });
        if (!passedAttempt) {
          requiredAssessmentsMet = false;
          break;
        }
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

      let certificate = await tx.certificate.findUnique({ where: { enrollmentId: enrollment.id } });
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
      }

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
    const student = await tx.user.findUnique({ where: { id: input.studentId }, select: { displayName: true } });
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
          organizationName: input.organizationName,
          issuerDisplayName: input.organizationName,
        },
      },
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
      if (!membership || (!rolesAllow(roles, "course.manage") && !(rolesAllow(roles, "course.manage.own") && course.ownerId === actorId))) {
        throw new PrismaCertificateError(403, "FORBIDDEN");
      }

      const cert = await tx.certificate.findFirst({ where: { certificateId, courseId, tenantId: course.tenantId } });
      if (!cert) throw new PrismaCertificateError(404, "NOT_FOUND");
      if (cert.status === "REVOKED") return cert;

      const updated = await tx.certificate.update({
        where: { id: cert.id },
        data: { status: "REVOKED", revokedAt: new Date(), revokedBy: actorId, revocationReason: reason },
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
      return updated;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  }

  async verifyCertificate(code: string) {
    if (!/^[A-Za-z0-9_-]{40,60}$/.test(code)) return { valid: false, status: "INVALID" as const };
    const cert = await this.prisma.certificate.findUnique({ where: { verificationCodeHash: sha256(code) } });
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
}
