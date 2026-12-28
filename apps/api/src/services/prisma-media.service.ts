import { Prisma, type PrismaClient } from "@prisma/client";
import type { Readable } from "node:stream";
import { rolesAllow } from "../authorization/organization-policy.js";
import { hasAssignedBatchCourseAccess } from "../authorization/course-assignment.js";
import {
  getPrivateAssetStorage,
  newCloudinaryPublicId,
  type PrivateAssetStorageProvider,
  type PrivateUploadRequest,
  type ProviderAsset,
} from "./private-asset-storage.service.js";
import { maxMediaBytes } from "../validators/media.validators.js";
import { PrismaSubscriptionError } from "./prisma-subscription.service.js";

export type MediaPurposeType = "video" | "document" | "resource" | "assignment";
export type MediaDisposition = "inline" | "attachment";

export class PrismaMediaError extends Error {
  constructor(readonly status: 400 | 403 | 404 | 409 | 422 | 503, readonly code: string) {
    super(code);
    this.name = "PrismaMediaError";
  }
}

const OBJECT_ID_PATTERN = /^[a-f\d]{24}$/i;

const MIME_BY_EXTENSION: Record<string, string> = {
  ".pdf": "application/pdf",
  ".txt": "text/plain",
  ".csv": "text/csv",
  ".zip": "application/zip",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  ".mp4": "video/mp4",
};

function assertObjectId(value: string): string {
  if (!OBJECT_ID_PATTERN.test(value)) throw new PrismaMediaError(404, "NOT_FOUND");
  return value;
}

function validateFileNameAndFormat(
  purpose: MediaPurposeType,
  fileName: string,
  contentType: string,
  sizeBytes: number,
) {
  const trimmedName = fileName.trim();
  if (!trimmedName || trimmedName.length > 180 || /[\\/\0]/.test(trimmedName) || trimmedName === "." || trimmedName === "..") {
    throw new PrismaMediaError(422, "INVALID_MEDIA_FORMAT");
  }
  const dotIdx = trimmedName.lastIndexOf(".");
  if (dotIdx <= 0) throw new PrismaMediaError(422, "INVALID_MEDIA_FORMAT");
  const extension = trimmedName.slice(dotIdx).toLowerCase();
  const normalizedContentType = contentType.trim().toLowerCase();
  const expectedMimeType = MIME_BY_EXTENSION[extension];

  if (
    !expectedMimeType ||
    expectedMimeType !== normalizedContentType ||
    (purpose === "video" && extension !== ".mp4") ||
    (purpose === "document" && extension !== ".pdf")
  ) {
    throw new PrismaMediaError(422, "INVALID_MEDIA_FORMAT");
  }

  const maxSizeBytes = maxMediaBytes[purpose];
  if (!Number.isInteger(sizeBytes) || sizeBytes <= 0 || sizeBytes > maxSizeBytes) {
    throw new PrismaMediaError(422, "INVALID_MEDIA_SIZE");
  }

  return { fileName: trimmedName, extension, expectedMimeType, maxSizeBytes };
}

function verifyProviderMetadata(request: PrivateUploadRequest, actual: ProviderAsset): void {
  const extension = request.fileName.slice(request.fileName.lastIndexOf(".")).toLowerCase();
  if (
    actual.publicId !== request.publicId ||
    actual.resourceType !== request.resourceType ||
    actual.deliveryType !== "authenticated" ||
    actual.format.toLowerCase() !== extension.slice(1) ||
    actual.sizeBytes !== request.sizeBytes ||
    actual.sizeBytes > request.maxSizeBytes
  ) {
    throw new PrismaMediaError(422, "MEDIA_METADATA_MISMATCH");
  }
  if (request.purpose === "video" && (!actual.durationSeconds || actual.durationSeconds < 1)) {
    throw new PrismaMediaError(422, "MEDIA_METADATA_MISMATCH");
  }
  if (MIME_BY_EXTENSION[extension] !== request.contentType) {
    throw new PrismaMediaError(422, "MEDIA_METADATA_MISMATCH");
  }
}

function isAssetAttachedToLesson(contentData: unknown, assetId: string): boolean {
  if (!contentData || typeof contentData !== "object") return false;
  const content = contentData as { assetId?: string; files?: { assetId: string }[] };
  return content.assetId === assetId || content.files?.some((file) => file.assetId === assetId) === true;
}

export class PrismaMediaService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly storageProvider?: PrivateAssetStorageProvider,
    private readonly assertStorageEntitlement?: (tx: Prisma.TransactionClient, tenantId: string, requestedBytes: number) => Promise<void>,
  ) {}

  private storage(): PrivateAssetStorageProvider {
    return this.storageProvider ?? getPrivateAssetStorage();
  }

  private async assertManagedCourse(tx: Prisma.TransactionClient, courseId: string, actorId: string) {
    const course = await tx.course.findFirst({
      where: { id: courseId, ownerScope: "organization" },
    });
    if (!course || !course.tenantId) throw new PrismaMediaError(404, "NOT_FOUND");
    const tenantId = course.tenantId;

    const membership = await tx.organizationMembership.findFirst({
      where: { tenantId, userId: actorId, status: "active", organization: { status: "active" } },
      include: { roleBindings: { select: { role: true } } },
    });
    if (!membership) throw new PrismaMediaError(404, "NOT_FOUND");

    const roles = membership.roleBindings.map((r) => r.role);
    const canManageAny = rolesAllow(roles, "course.manage");
    const canManageOwn = course.ownerId === actorId && rolesAllow(roles, "course.manage.own");
    const assignedInstructor = rolesAllow(roles, "batch.read") && await hasAssignedBatchCourseAccess(tx, tenantId, course.id, actorId);
    if (!canManageAny && !canManageOwn && !assignedInstructor) throw new PrismaMediaError(403, "FORBIDDEN");

    const locked = await tx.course.updateMany({
      where: { id: course.id, tenantId, status: "draft" },
      data: { mutationVersion: { increment: 1 } },
    });
    if (locked.count !== 1) throw new PrismaMediaError(409, "COURSE_STATE_CONFLICT");

    return { course, tenantId };
  }

  async createLessonMediaUploadGrant(
    actorId: string,
    courseId: string,
    input: {
      lessonId: string;
      purpose: MediaPurposeType;
      fileName: string;
      contentType: string;
      sizeBytes: number;
    },
    requestId: string,
  ) {
    assertObjectId(actorId);
    assertObjectId(courseId);
    assertObjectId(input.lessonId);

    const { fileName, extension, expectedMimeType, maxSizeBytes } = validateFileNameAndFormat(
      input.purpose,
      input.fileName,
      input.contentType,
      input.sizeBytes,
    );
    const resourceType = input.purpose === "video" ? ("video" as const) : ("raw" as const);

    return this.prisma.$transaction(
      async (tx) => {
        const { course, tenantId } = await this.assertManagedCourse(tx, courseId, actorId);
        const lesson = await tx.lesson.findFirst({
          where: { id: input.lessonId, tenantId, courseId: course.id, status: "draft" },
        });
        if (!lesson || lesson.contentType !== input.purpose) {
          throw new PrismaMediaError(404, "NOT_FOUND");
        }
        try { if (this.assertStorageEntitlement) await this.assertStorageEntitlement(tx, tenantId, input.sizeBytes); }
        catch (error) { if (error instanceof PrismaSubscriptionError) throw new PrismaMediaError(409, error.code); throw error; }

        const fixedPublicId = newCloudinaryPublicId(tenantId, course.id, lesson.id);
        const intent = await tx.mediaUploadIntent.create({
          data: {
            tenantId,
            courseId: course.id,
            lessonId: lesson.id,
            uploaderId: actorId,
            purpose: input.purpose,
            resourceType,
            deliveryType: "authenticated",
            fileName,
            expectedMimeType,
            expectedExtension: extension,
            expectedSizeBytes: BigInt(input.sizeBytes),
            maxSizeBytes: BigInt(maxSizeBytes),
            publicId: fixedPublicId,
            expiresAt: new Date(Date.now() + 10 * 60_000),
            state: "pending",
          },
        });

        await tx.auditEvent.create({
          data: {
            tenantId,
            actorId,
            action: "course.media.upload_granted",
            resourceType: "mediaUploadIntent",
            resourceId: intent.id,
            requestId,
            occurredAt: new Date(),
            metadata: { courseId: course.id, lessonId: lesson.id, purpose: input.purpose },
          },
        });

        const request: PrivateUploadRequest = {
          tenantId,
          courseId: course.id,
          lessonId: lesson.id,
          actorId,
          intentId: intent.id,
          purpose: input.purpose,
          fileName,
          contentType: expectedMimeType,
          sizeBytes: input.sizeBytes,
          maxSizeBytes,
          publicId: fixedPublicId,
          resourceType,
        };

        // Never return Cloudinary credentials. The file is streamed through the API and signed server-side.
        return this.storage().createUploadGrant(request);
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  }

  async createAssignmentUploadGrant(actorId: string, courseId: string, attemptId: string, input: { fileName: string; contentType: string; sizeBytes: number }, requestId: string) {
    assertObjectId(actorId); assertObjectId(courseId); assertObjectId(attemptId);
    const validated = validateFileNameAndFormat("assignment", input.fileName, input.contentType, input.sizeBytes);
    return this.prisma.$transaction(async (tx) => {
      const attempt = await tx.assessmentAttempt.findFirst({ where: { id: attemptId, courseId, studentId: actorId, state: "IN_PROGRESS", assessment: { type: "assignment", status: "published", OR: [{ availableUntil: null }, { availableUntil: { gt: new Date() } }] }, course: { status: "published", ownerScope: "organization" } }, include: { course: { select: { tenantId: true } } } });
      if (!attempt || !attempt.course.tenantId) throw new PrismaMediaError(404, "NOT_FOUND");
      const enrollment = await tx.enrollment.findFirst({ where: { tenantId: attempt.tenantId, courseId, studentId: actorId, status: { in: ["active", "completed"] } } });
      if (!enrollment) throw new PrismaMediaError(404, "NOT_FOUND");
      const membership = await tx.organizationMembership.findFirst({ where: { tenantId: attempt.tenantId, userId: actorId, status: "active", organization: { status: "active" } }, include: { roleBindings: { select: { role: true } } } });
      if (!membership || !membership.roleBindings.some((r) => r.role === "STUDENT") || !rolesAllow(membership.roleBindings.map((r) => r.role), "course.read")) throw new PrismaMediaError(404, "NOT_FOUND");
      try { if (this.assertStorageEntitlement) await this.assertStorageEntitlement(tx, attempt.tenantId, input.sizeBytes); }
      catch (error) { if (error instanceof PrismaSubscriptionError) throw new PrismaMediaError(409, error.code); throw error; }
      const count = await tx.mediaAsset.count({ where: { assessmentAttemptId: attemptId, state: "ready" } });
      const pending = await tx.mediaUploadIntent.count({ where: { assessmentAttemptId: attemptId, uploaderId: actorId, state: "pending", expiresAt: { gt: new Date() } } });
      if (count + pending >= 5) throw new PrismaMediaError(409, "ATTACHMENT_LIMIT_REACHED");
      const intent = await tx.mediaUploadIntent.create({ data: { tenantId: attempt.tenantId, courseId, assessmentAttemptId: attemptId, uploaderId: actorId, purpose: "assignment", resourceType: "raw", deliveryType: "authenticated", fileName: validated.fileName, expectedMimeType: validated.expectedMimeType, expectedExtension: validated.extension, expectedSizeBytes: BigInt(input.sizeBytes), maxSizeBytes: BigInt(validated.maxSizeBytes), publicId: newCloudinaryPublicId(attempt.tenantId, courseId, attemptId), expiresAt: new Date(Date.now() + 10 * 60_000), state: "pending" } });
      await tx.auditEvent.create({ data: { tenantId: attempt.tenantId, actorId, action: "assignment.attachment.upload_granted", resourceType: "assessmentAttempt", resourceId: attemptId, requestId, metadata: { intentId: intent.id, courseId } } });
      const request: PrivateUploadRequest = { tenantId: attempt.tenantId, courseId, lessonId: attemptId, actorId, intentId: intent.id, purpose: "assignment", fileName: validated.fileName, contentType: validated.expectedMimeType, sizeBytes: input.sizeBytes, maxSizeBytes: validated.maxSizeBytes, publicId: intent.publicId, resourceType: "raw" };
      return { ...(await this.storage().createUploadGrant(request)), uploadUrl: `/api/v1/courses/${courseId}/assignment-attempts/${attemptId}/upload-intents/${intent.id}/content` };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  }

  async uploadAndVerifyLessonMedia(
    actorId: string,
    courseId: string,
    lessonId: string,
    intentId: string,
    source: Readable,
    contentLength: number,
    contentType: string,
    requestId: string,
  ) {
    assertObjectId(actorId);
    assertObjectId(courseId);
    assertObjectId(lessonId);
    assertObjectId(intentId);

    const prior = await this.prisma.mediaAsset.findFirst({
      where: { intentId, uploaderId: actorId },
    });
    if (prior) {
      source.resume();
      return {
        asset: {
          id: prior.id,
          format: prior.format,
          sizeBytes: Number(prior.sizeBytes),
          state: prior.state,
        },
      };
    }

    const intent = await this.prisma.$transaction(
      async (tx) => {
        const { tenantId } = await this.assertManagedCourse(tx, courseId, actorId);
        const row = await tx.mediaUploadIntent.findFirst({
          where: {
            id: intentId,
            uploaderId: actorId,
            tenantId,
            courseId,
            lessonId,
            state: "pending",
            expiresAt: { gt: new Date() },
          },
        });
        if (!row) throw new PrismaMediaError(409, "MEDIA_INTENT_EXPIRED_OR_USED");
        return row;
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );

    const expectedSize = Number(intent.expectedSizeBytes);
    if (contentLength !== expectedSize || contentType.trim().toLowerCase() !== intent.expectedMimeType) {
      source.resume();
      throw new PrismaMediaError(422, "MEDIA_METADATA_MISMATCH");
    }
    if (!intent.lessonId) {
      source.resume();
      throw new PrismaMediaError(409, "MEDIA_INTENT_EXPIRED_OR_USED");
    }
    if (intent.purpose === "assignment") {
      source.resume();
      throw new PrismaMediaError(409, "ASSIGNMENT_INTENT_REQUIRES_ASSIGNMENT_UPLOAD_ROUTE");
    }
    const lessonPurpose = intent.purpose;

    const request: PrivateUploadRequest = {
      tenantId: intent.tenantId,
      courseId: intent.courseId,
      lessonId: intent.lessonId,
      actorId,
      intentId: intent.id,
      purpose: intent.purpose,
      fileName: intent.fileName,
      contentType: intent.expectedMimeType,
      sizeBytes: expectedSize,
      maxSizeBytes: Number(intent.maxSizeBytes),
      publicId: intent.publicId,
      resourceType: intent.resourceType,
    };

    let uploaded: ProviderAsset | undefined;
    try {
      uploaded = await this.storage().upload(request, source);
      const verified = await this.storage().getVerifiedAsset(request, uploaded);
      verifyProviderMetadata(request, verified);

      const asset = await this.prisma.$transaction(
        async (tx) => {
          const { course, tenantId } = await this.assertManagedCourse(tx, courseId, actorId);
          const now = new Date();
          const lockedIntent = await tx.mediaUploadIntent.updateMany({
            where: {
              id: intent.id,
              uploaderId: actorId,
              tenantId,
              courseId: course.id,
              lessonId,
              state: "pending",
              expiresAt: { gt: now },
            },
            data: {
              state: "finalized",
              finalizedAt: now,
              providerAssetId: verified.assetId,
            },
          });
          if (lockedIntent.count !== 1) throw new PrismaMediaError(409, "MEDIA_INTENT_EXPIRED_OR_USED");

          const lesson = await tx.lesson.findFirst({
            where: { id: lessonId, tenantId, courseId: course.id, status: "draft", contentType: lessonPurpose },
          });
          if (!lesson) throw new PrismaMediaError(409, "MEDIA_INTENT_EXPIRED_OR_USED");

          const created = await tx.mediaAsset.create({
            data: {
              provider: "cloudinary",
              providerAssetId: verified.assetId,
              publicId: verified.publicId,
              tenantId,
              courseId: course.id,
              lessonId: lesson.id,
              uploaderId: actorId,
              intentId: intent.id,
              purpose: intent.purpose,
              resourceType: verified.resourceType,
              deliveryType: "authenticated",
              format: verified.format,
              mimeType: intent.expectedMimeType,
              sizeBytes: BigInt(verified.sizeBytes),
              ...(verified.durationSeconds !== undefined ? { durationSeconds: verified.durationSeconds } : {}),
              ...(verified.width !== undefined ? { width: verified.width } : {}),
              ...(verified.height !== undefined ? { height: verified.height } : {}),
              version: verified.version,
              state: "ready",
              verifiedAt: now,
            },
          });

          let nextContentData: Prisma.InputJsonValue;
          let nextEstimatedMinutes = lesson.estimatedDurationMinutes;
          if (intent.purpose === "video") {
            const durationSeconds = Math.max(1, Math.floor(verified.durationSeconds ?? 0));
            nextEstimatedMinutes = Math.max(1, Math.ceil((verified.durationSeconds ?? 1) / 60));
            nextContentData = { type: "video", source: "asset", assetId: created.id, durationSeconds };
          } else if (intent.purpose === "document") {
            nextContentData = {
              type: "document",
              assetId: created.id,
              fileName: intent.fileName,
              mimeType: "application/pdf",
              sizeBytes: verified.sizeBytes,
            };
          } else {
            const currentContent = lesson.contentData as { type?: string; files?: Array<Record<string, unknown>> } | null;
            const currentFiles = currentContent?.type === "resource" && Array.isArray(currentContent.files)
              ? currentContent.files
              : [];
            nextContentData = {
              type: "resource",
              files: [
                ...currentFiles,
                {
                  assetId: created.id,
                  title: intent.fileName,
                  description: "",
                  fileName: intent.fileName,
                  mimeType: intent.expectedMimeType,
                  sizeBytes: verified.sizeBytes,
                },
              ],
            } as Prisma.InputJsonValue;
          }

          await tx.lesson.update({
            where: { id: lesson.id },
            data: {
              contentData: nextContentData,
              estimatedDurationMinutes: nextEstimatedMinutes,
            },
          });

          if (intent.purpose === "video") {
            const durationAgg = await tx.lesson.aggregate({
              where: { tenantId, courseId: course.id },
              _sum: { estimatedDurationMinutes: true },
            });
            await tx.course.update({
              where: { id: course.id },
              data: { estimatedDurationMinutes: durationAgg._sum.estimatedDurationMinutes ?? 0 },
            });
          }

          await tx.auditEvent.create({
            data: {
              tenantId,
              actorId,
              action: "course.media.verified",
              resourceType: "mediaAsset",
              resourceId: created.id,
              requestId,
              occurredAt: now,
              metadata: {
                courseId: course.id,
                lessonId: lesson.id,
                purpose: intent.purpose,
                sizeBytes: verified.sizeBytes,
              },
            },
          });

          return {
            id: created.id,
            format: created.format,
            sizeBytes: Number(created.sizeBytes),
            state: created.state,
          };
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
      );

      return { asset };
    } catch (error) {
      if (uploaded) {
        await this.storage()
          .deleteAsset({ publicId: uploaded.publicId, resourceType: uploaded.resourceType })
          .catch(() => undefined);
      }
      await this.prisma.mediaUploadIntent
        .updateMany({
          where: { id: intent.id, state: "pending" },
          data: { state: "failed" },
        })
        .catch(() => undefined);
      throw error;
    }
  }

  async uploadAndVerifyAssignmentMedia(actorId: string, courseId: string, attemptId: string, intentId: string, source: Readable, contentLength: number, contentType: string) {
    assertObjectId(actorId); assertObjectId(courseId); assertObjectId(attemptId); assertObjectId(intentId);
    const intent = await this.prisma.mediaUploadIntent.findFirst({ where: { id: intentId, uploaderId: actorId, assessmentAttemptId: attemptId, courseId, lessonId: null, purpose: "assignment", state: "pending", expiresAt: { gt: new Date() }, assessmentAttempt: { studentId: actorId, state: "IN_PROGRESS", assessment: { type: "assignment", status: "published" } } } });
    if (!intent) { source.resume(); throw new PrismaMediaError(409, "MEDIA_INTENT_EXPIRED_OR_USED"); }
    if (contentLength !== Number(intent.expectedSizeBytes) || contentType.trim().toLowerCase() !== intent.expectedMimeType) { source.resume(); throw new PrismaMediaError(422, "MEDIA_METADATA_MISMATCH"); }
    const request: PrivateUploadRequest = { tenantId: intent.tenantId, courseId, lessonId: attemptId, actorId, intentId, purpose: "assignment", fileName: intent.fileName, contentType: intent.expectedMimeType, sizeBytes: contentLength, maxSizeBytes: Number(intent.maxSizeBytes), publicId: intent.publicId, resourceType: "raw" };
    let uploaded: ProviderAsset | undefined;
    try {
      uploaded = await this.storage().upload(request, source);
      const verified = await this.storage().getVerifiedAsset(request, uploaded);
      verifyProviderMetadata(request, verified);
      return await this.prisma.$transaction(async (tx) => {
        const attempt = await tx.assessmentAttempt.findFirst({ where: { id: attemptId, courseId, studentId: actorId, state: "IN_PROGRESS", assessment: { type: "assignment", status: "published" } } });
        if (!attempt) throw new PrismaMediaError(404, "NOT_FOUND");
        const consumed = await tx.mediaUploadIntent.updateMany({ where: { id: intentId, uploaderId: actorId, assessmentAttemptId: attemptId, state: "pending", expiresAt: { gt: new Date() } }, data: { state: "finalized", finalizedAt: new Date(), providerAssetId: verified.assetId } });
        if (consumed.count !== 1) throw new PrismaMediaError(409, "MEDIA_INTENT_EXPIRED_OR_USED");
        const asset = await tx.mediaAsset.create({ data: { provider: "cloudinary", providerAssetId: verified.assetId, publicId: verified.publicId, tenantId: intent.tenantId, courseId, assessmentAttemptId: attemptId, uploaderId: actorId, intentId, purpose: "assignment", resourceType: "raw", deliveryType: "authenticated", format: verified.format, mimeType: intent.expectedMimeType, sizeBytes: BigInt(verified.sizeBytes), version: verified.version, state: "ready", verifiedAt: new Date() }, select: { id: true, format: true, mimeType: true, sizeBytes: true, state: true } });
        return { asset: { ...asset, sizeBytes: Number(asset.sizeBytes) } };
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    } catch (error) {
      if (uploaded) await this.storage().deleteAsset({ publicId: uploaded.publicId, resourceType: uploaded.resourceType }).catch(() => undefined);
      await this.prisma.mediaUploadIntent.updateMany({ where: { id: intentId, state: "pending" }, data: { state: "failed" } }).catch(() => undefined);
      throw error;
    }
  }

  async createAssignmentAttachmentAccess(actorId: string, assetId: string, disposition: MediaDisposition = "attachment") {
    assertObjectId(actorId); assertObjectId(assetId);
    const asset = await this.prisma.mediaAsset.findFirst({ where: { id: assetId, purpose: "assignment", state: "ready", deletedAt: null }, include: { assessmentAttempt: { include: { assessment: { include: { course: true } } } } } });
    if (!asset?.assessmentAttempt) throw new PrismaMediaError(404, "NOT_FOUND");
    const attempt = asset.assessmentAttempt;
    if (attempt.studentId !== actorId) {
      const membership = await this.prisma.organizationMembership.findFirst({ where: { tenantId: attempt.tenantId, userId: actorId, status: "active", organization: { status: "active" } }, include: { roleBindings: { select: { role: true } } } });
      const roles = membership?.roleBindings.map((r) => r.role) ?? [];
      const assigned = membership && rolesAllow(roles, "batch.read") && await this.prisma.$transaction((tx) => hasAssignedBatchCourseAccess(tx, attempt.tenantId, attempt.courseId, actorId));
      if (!membership || !rolesAllow(roles, "course.manage") && !(attempt.assessment.course.ownerId === actorId && rolesAllow(roles, "course.manage.own")) && !assigned) throw new PrismaMediaError(404, "NOT_FOUND");
    }
    return this.storage().createDownloadGrant({ publicId: asset.publicId, format: asset.format, resourceType: asset.resourceType as "video" | "raw", disposition });
  }

  async removeAssignmentAttachment(actorId: string, assetId: string) {
    assertObjectId(actorId); assertObjectId(assetId);
    const asset = await this.prisma.mediaAsset.findFirst({ where: { id: assetId, uploaderId: actorId, purpose: "assignment", state: "ready", deletedAt: null, assessmentAttempt: { studentId: actorId, state: "IN_PROGRESS", assessment: { type: "assignment" } } } });
    if (!asset?.assessmentAttemptId) throw new PrismaMediaError(404, "NOT_FOUND");
    const claimed = await this.prisma.mediaAsset.updateMany({ where: { id: asset.id, uploaderId: actorId, assessmentAttemptId: asset.assessmentAttemptId, state: "ready", deletedAt: null }, data: { deletionRequestedAt: new Date() } });
    if (claimed.count !== 1) throw new PrismaMediaError(409, "ATTACHMENT_STATE_CONFLICT");
    try {
      await this.storage().deleteAsset({ publicId: asset.publicId, resourceType: asset.resourceType as "video" | "raw" });
      await this.prisma.mediaAsset.update({ where: { id: asset.id }, data: { state: "deleted", deletedAt: new Date(), deletionRequestedAt: null } });
      return { removed: true };
    } catch (error) {
      await this.prisma.mediaAsset.updateMany({ where: { id: asset.id, deletionRequestedAt: { not: null }, deletedAt: null }, data: { deletionRequestedAt: null } }).catch(() => undefined);
      throw error;
    }
  }

  async createStudentMediaAccess(
    actorId: string,
    courseId: string,
    lessonId: string,
    assetId: string,
    disposition: MediaDisposition = "inline",
  ) {
    assertObjectId(actorId);
    assertObjectId(courseId);
    assertObjectId(lessonId);
    assertObjectId(assetId);

    const asset = await this.prisma.$transaction(
      async (tx) => {
        const course = await tx.course.findFirst({
          where: { id: courseId, ownerScope: "organization", status: "published" },
        });
        if (!course || !course.tenantId) throw new PrismaMediaError(404, "NOT_FOUND");

        const membership = await tx.organizationMembership.findFirst({
          where: { tenantId: course.tenantId, userId: actorId, status: "active", organization: { status: "active" } },
          include: { roleBindings: { select: { role: true } } },
        });
        if (!membership) throw new PrismaMediaError(404, "NOT_FOUND");
        const roles = membership.roleBindings.map((r) => r.role);
        if (!rolesAllow(roles, "course.read")) throw new PrismaMediaError(403, "FORBIDDEN");

        const lesson = await tx.lesson.findFirst({
          where: { id: lessonId, tenantId: course.tenantId, courseId: course.id, status: "published" },
        });
        if (!lesson) throw new PrismaMediaError(404, "NOT_FOUND");

        const enrollment = await tx.enrollment.findFirst({
          where: {
            tenantId: course.tenantId,
            courseId: course.id,
            studentId: actorId,
            status: { in: ["active", "completed"] },
          },
        });
        if (!enrollment) throw new PrismaMediaError(403, "ENROLLMENT_REQUIRED");

        const now = new Date();
        await tx.lessonProgress.upsert({
          where: { enrollmentId_lessonId: { enrollmentId: enrollment.id, lessonId: lesson.id } },
          create: {
            tenantId: course.tenantId,
            courseId: course.id,
            enrollmentId: enrollment.id,
            lessonId: lesson.id,
            studentId: actorId,
            isComplete: false,
            lastAccessedAt: now,
          },
          update: {
            lastAccessedAt: now,
          },
        });

        const media = await tx.mediaAsset.findFirst({
          where: {
            id: assetId,
            tenantId: course.tenantId,
            courseId: course.id,
            lessonId: lesson.id,
            state: "ready",
            deliveryType: "authenticated",
          },
        });
        if (!media || !isAssetAttachedToLesson(lesson.contentData, assetId)) {
          throw new PrismaMediaError(404, "NOT_FOUND");
        }
        return media;
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );

    return this.storage().createDownloadGrant({
      publicId: asset.publicId,
      format: asset.format,
      resourceType: asset.resourceType,
      disposition,
    });
  }

  async getMediaAssetMetadata(actorId: string, courseId: string, lessonId: string, assetId: string) {
    assertObjectId(actorId);
    assertObjectId(courseId);
    assertObjectId(lessonId);
    assertObjectId(assetId);

    const course = await this.prisma.course.findFirst({
      where: { id: courseId, ownerScope: "organization" },
    });
    if (!course || !course.tenantId) throw new PrismaMediaError(404, "NOT_FOUND");

    const membership = await this.prisma.organizationMembership.findFirst({
      where: { tenantId: course.tenantId, userId: actorId, status: "active", organization: { status: "active" } },
      include: { roleBindings: { select: { role: true } } },
    });
    if (!membership) throw new PrismaMediaError(404, "NOT_FOUND");

    const roles = membership.roleBindings.map((r) => r.role);
    const isManager =
      rolesAllow(roles, "course.manage") ||
      (course.ownerId === actorId && rolesAllow(roles, "course.manage.own")) ||
      (rolesAllow(roles, "batch.read") && await this.prisma.$transaction((tx) => hasAssignedBatchCourseAccess(tx, course.tenantId!, course.id, actorId)));

    if (!isManager) {
      if (course.status !== "published" || !rolesAllow(roles, "course.read")) {
        throw new PrismaMediaError(403, "FORBIDDEN");
      }
      const enrollment = await this.prisma.enrollment.findFirst({
        where: {
          tenantId: course.tenantId,
          courseId: course.id,
          studentId: actorId,
          status: { in: ["active", "completed"] },
        },
      });
      if (!enrollment) throw new PrismaMediaError(403, "ENROLLMENT_REQUIRED");
    }

    const media = await this.prisma.mediaAsset.findFirst({
      where: {
        id: assetId,
        tenantId: course.tenantId,
        courseId: course.id,
        lessonId,
        state: isManager ? { not: "deleted" } : "ready",
      },
    });
    if (!media) throw new PrismaMediaError(404, "NOT_FOUND");

    return {
      id: media.id,
      tenantId: media.tenantId,
      courseId: media.courseId,
      lessonId: media.lessonId,
      uploaderId: media.uploaderId,
      purpose: media.purpose,
      resourceType: media.resourceType,
      format: media.format,
      mimeType: media.mimeType,
      sizeBytes: Number(media.sizeBytes),
      durationSeconds: media.durationSeconds,
      width: media.width,
      height: media.height,
      state: media.state,
      verifiedAt: media.verifiedAt,
    };
  }

  async deleteLessonMediaAsset(
    actorId: string,
    courseId: string,
    lessonId: string,
    assetId: string,
    requestId: string,
  ) {
    assertObjectId(actorId);
    assertObjectId(courseId);
    assertObjectId(lessonId);
    assertObjectId(assetId);

    const asset = await this.prisma.$transaction(
      async (tx) => {
        const { course, tenantId } = await this.assertManagedCourse(tx, courseId, actorId);
        const row = await tx.mediaAsset.findFirst({
          where: {
            id: assetId,
            tenantId,
            courseId: course.id,
            lessonId,
            state: { in: ["ready", "deletion_requested"] },
          },
        });
        const lesson = await tx.lesson.findFirst({
          where: { id: lessonId, tenantId, courseId: course.id, status: "draft" },
        });
        if (!row || !lesson) throw new PrismaMediaError(404, "NOT_FOUND");

        const now = new Date();
        await tx.mediaAsset.update({
          where: { id: row.id },
          data: {
            state: "deletion_requested",
            deletionRequestedAt: row.deletionRequestedAt ?? now,
          },
        });

        const currentContent = lesson.contentData as { type?: string; files?: Array<{ assetId: string }> } | null;
        let nextContentData: Prisma.NullableJsonNullValueInput | Prisma.InputJsonValue = Prisma.JsonNull;
        if (currentContent?.type === "resource" && Array.isArray(currentContent.files)) {
          const remaining = currentContent.files.filter((file) => file.assetId !== assetId);
          if (remaining.length > 0) {
            nextContentData = { type: "resource", files: remaining } as Prisma.InputJsonValue;
          }
        }

        await tx.lesson.update({
          where: { id: lesson.id },
          data: { contentData: nextContentData },
        });

        await tx.auditEvent.create({
          data: {
            tenantId,
            actorId,
            action: "course.media.deletion_requested",
            resourceType: "mediaAsset",
            resourceId: row.id,
            requestId,
            occurredAt: now,
            metadata: { courseId: course.id, lessonId: lesson.id },
          },
        });

        return row;
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );

    // Delete from Cloudinary only after caller authorization and durable DB state transition succeed.
    await this.storage().deleteAsset({
      publicId: asset.publicId,
      resourceType: asset.resourceType,
    });

    await this.prisma.$transaction(
      async (tx) => {
        const row = await tx.mediaAsset.findFirst({
          where: {
            id: assetId,
            tenantId: asset.tenantId,
            courseId: asset.courseId,
            lessonId,
            state: "deletion_requested",
          },
        });
        if (!row) throw new PrismaMediaError(404, "NOT_FOUND");
        const now = new Date();
        await tx.mediaAsset.update({
          where: { id: row.id },
          data: { state: "deleted", deletedAt: now },
        });
        await tx.auditEvent.create({
          data: {
            tenantId: asset.tenantId,
            actorId,
            action: "course.media.deleted",
            resourceType: "mediaAsset",
            resourceId: row.id,
            requestId,
            occurredAt: now,
          },
        });
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  }

  /** Idempotent orphan cleanup: expired intent public IDs and deletion-requested assets are never deliverable. */
  async reconcilePendingMediaCleanup(): Promise<{ cleanedIntents: number; cleanedAssets: number }> {
    const now = new Date();
    let cleanedIntents = 0;
    let cleanedAssets = 0;

    const intents = await this.prisma.mediaUploadIntent.findMany({
      where: { state: { in: ["pending", "failed"] }, expiresAt: { lte: now } },
      orderBy: { expiresAt: "asc" },
      take: 50,
    });

    for (const intent of intents) {
      try {
        await this.storage().deleteAsset({
          publicId: intent.publicId,
          resourceType: intent.resourceType,
        });
        await this.prisma.$transaction(async (tx) => {
          const updated = await tx.mediaUploadIntent.updateMany({
            where: { id: intent.id, state: intent.state, expiresAt: { lte: now } },
            data: { state: "expired" },
          });
          if (updated.count === 1) {
            cleanedIntents += 1;
            await tx.auditEvent.create({
              data: {
                tenantId: intent.tenantId,
                actorId: intent.uploaderId,
                action: "course.media.orphan_cleaned",
                resourceType: "mediaUploadIntent",
                resourceId: intent.id,
                requestId: "media-reconciliation",
                occurredAt: now,
                metadata: { courseId: intent.courseId, lessonId: intent.lessonId },
              },
            });
          }
        });
      } catch {
        // Provider outage leaves the durable intent for the next reconciliation pass.
      }
    }

    const assets = await this.prisma.mediaAsset.findMany({
      where: { state: "deletion_requested" },
      orderBy: { deletionRequestedAt: "asc" },
      take: 50,
    });

    for (const asset of assets) {
      try {
        await this.storage().deleteAsset({
          publicId: asset.publicId,
          resourceType: asset.resourceType,
        });
        await this.prisma.$transaction(async (tx) => {
          const updated = await tx.mediaAsset.updateMany({
            where: { id: asset.id, state: "deletion_requested" },
            data: { state: "deleted", deletedAt: now },
          });
          if (updated.count === 1) {
            cleanedAssets += 1;
            await tx.auditEvent.create({
              data: {
                tenantId: asset.tenantId,
                actorId: asset.uploaderId,
                action: "course.media.deleted",
                resourceType: "mediaAsset",
                resourceId: asset.id,
                requestId: "media-reconciliation",
                occurredAt: now,
                metadata: { courseId: asset.courseId, lessonId: asset.lessonId },
              },
            });
          }
        });
      } catch {
        // Keep the deletion request pending and retry without exposing the asset.
      }
    }

    return { cleanedIntents, cleanedAssets };
  }
}
