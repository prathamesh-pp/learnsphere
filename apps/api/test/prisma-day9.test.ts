import assert from "node:assert/strict";
import { Readable } from "node:stream";
import test from "node:test";
import type { PrismaClient } from "@prisma/client";
import { PrismaMediaError, PrismaMediaService } from "../src/services/prisma-media.service.js";
import {
  MediaProviderError,
  UnconfiguredPrivateAssetStorage,
  type PrivateAssetStorageProvider,
  type PrivateUploadRequest,
  type ProviderAsset,
} from "../src/services/private-asset-storage.service.js";

const ORG_ID = "656565656565656565656501";
const OTHER_ORG_ID = "656565656565656565656502";
const OWNER_ID = "656565656565656565656511";
const STUDENT_ID = "656565656565656565656512";
const OUTSIDER_ID = "656565656565656565656513";
const COURSE_ID = "656565656565656565656521";
const LESSON_ID = "656565656565656565656531";
const INTENT_ID = "656565656565656565656541";
const ASSET_ID = "656565656565656565656551";

function createMockStorage(overrides?: Partial<PrivateAssetStorageProvider>): {
  provider: PrivateAssetStorageProvider;
  deletedPublicIds: string[];
} {
  const deletedPublicIds: string[] = [];
  const provider: PrivateAssetStorageProvider = {
    createUploadGrant: async (request: PrivateUploadRequest) => ({
      intentId: request.intentId,
      uploadUrl: `/api/v1/courses/${request.courseId}/lessons/${request.lessonId}/media/intents/${request.intentId}/upload`,
      expiresAt: new Date(Date.now() + 600_000).toISOString(),
      maxSizeBytes: request.maxSizeBytes,
    }),
    upload: async (request: PrivateUploadRequest, source: Readable) => {
      source.resume();
      return {
        assetId: "cloud_asset_1",
        publicId: request.publicId,
        resourceType: request.resourceType,
        deliveryType: "authenticated",
        format: "pdf",
        sizeBytes: request.sizeBytes,
        version: 1,
        responseSignature: "sig_123",
      };
    },
    getVerifiedAsset: async (_request: PrivateUploadRequest, upload: ProviderAsset) => upload,
    createDownloadGrant: async (input) => ({
      url: `https://res.cloudinary.com/demo/${input.resourceType}/authenticated/v1/${input.publicId}.${input.format}`,
      expiresAt: new Date(Date.now() + 300_000).toISOString(),
    }),
    deleteAsset: async (input) => {
      deletedPublicIds.push(input.publicId);
    },
    ...overrides,
  };
  return { provider, deletedPublicIds };
}

function createFakePrisma(options?: {
  courseStatus?: "draft" | "published";
  courseTenantId?: string;
  rolesByUser?: Record<string, string[]>;
  enrolledUsers?: string[];
  assetState?: "ready" | "deletion_requested" | "deleted" | null;
  intentState?: "pending" | "finalized" | "failed" | "expired" | null;
  failMediaAssetCreate?: boolean;
}) {
  const state = {
    courseStatus: options?.courseStatus ?? "draft",
    courseTenantId: options?.courseTenantId ?? ORG_ID,
    rolesByUser: options?.rolesByUser ?? {
      [OWNER_ID]: ["INSTRUCTOR"],
      [STUDENT_ID]: ["STUDENT"],
    },
    enrolledUsers: new Set(options?.enrolledUsers ?? [STUDENT_ID]),
    assetState: options?.assetState === undefined ? "ready" : options.assetState,
    intentState: options?.intentState === undefined ? "pending" : options.intentState,
    lessonContentData: {
      type: "document",
      assetId: ASSET_ID,
      fileName: "notes.pdf",
      mimeType: "application/pdf",
      sizeBytes: 1024,
    } as unknown,
    auditActions: [] as string[],
    intentUpdatedTo: [] as string[],
    assetStateTransitions: [] as string[],
  };

  const fakePrisma = {
    $transaction: async (fn: (tx: unknown) => Promise<unknown>) => fn(fakePrisma),
    course: {
      findFirst: async (args: { where: { id?: string; status?: string } }) => {
        if (args.where.id !== COURSE_ID) return null;
        if (args.where.status && args.where.status !== state.courseStatus) return null;
        return {
          id: COURSE_ID,
          tenantId: state.courseTenantId,
          ownerId: OWNER_ID,
          ownerScope: "organization",
          status: state.courseStatus,
          estimatedDurationMinutes: 0,
        };
      },
      updateMany: async (args: { where: { status?: string } }) => ({
        count: !args.where.status || args.where.status === state.courseStatus ? 1 : 0,
      }),
      update: async () => ({}),
    },
    organizationMembership: {
      findFirst: async (args: { where: { tenantId: string; userId: string } }) => {
        if (args.where.tenantId !== state.courseTenantId) return null;
        const roles = state.rolesByUser[args.where.userId];
        if (!roles) return null;
        return {
          id: "mem-1",
          roleBindings: roles.map((role) => ({ role })),
        };
      },
    },
    lesson: {
      findFirst: async (args: { where: { id?: string; tenantId?: string; status?: string } }) => {
        if (args.where.id !== LESSON_ID || args.where.tenantId !== state.courseTenantId) return null;
        if (args.where.status && args.where.status !== state.courseStatus) return null;
        return {
          id: LESSON_ID,
          tenantId: state.courseTenantId,
          courseId: COURSE_ID,
          contentType: "document",
          contentData: state.lessonContentData,
          estimatedDurationMinutes: 0,
          status: state.courseStatus,
        };
      },
      update: async (args: { data: { contentData?: unknown } }) => {
        if (args.data.contentData !== undefined) state.lessonContentData = args.data.contentData;
        return {};
      },
      aggregate: async () => ({ _sum: { estimatedDurationMinutes: 10 } }),
    },
    enrollment: {
      findFirst: async (args: { where: { studentId: string; tenantId: string } }) => {
        if (args.where.tenantId !== state.courseTenantId) return null;
        if (!state.enrolledUsers.has(args.where.studentId)) return null;
        return { id: "enr-1" };
      },
    },
    lessonProgress: {
      upsert: async () => ({}),
    },
    mediaUploadIntent: {
      create: async (args: { data: Record<string, unknown> }) => ({
        id: INTENT_ID,
        ...args.data,
      }),
      findFirst: async (args: { where: { id?: string; uploaderId?: string; state?: string } }) => {
        if (args.where.id !== INTENT_ID || state.intentState === null) return null;
        if (args.where.uploaderId !== OWNER_ID) return null;
        if (args.where.state && args.where.state !== state.intentState) return null;
        return {
          id: INTENT_ID,
          tenantId: state.courseTenantId,
          courseId: COURSE_ID,
          lessonId: LESSON_ID,
          uploaderId: OWNER_ID,
          purpose: "document",
          resourceType: "raw",
          deliveryType: "authenticated",
          fileName: "notes.pdf",
          expectedMimeType: "application/pdf",
          expectedExtension: ".pdf",
          expectedSizeBytes: 1024n,
          maxSizeBytes: 10_000_000n,
          publicId: `learnsphere/${state.courseTenantId}/${COURSE_ID}/${LESSON_ID}/uuid`,
          state: state.intentState,
          expiresAt: new Date(Date.now() + 600_000),
        };
      },
      updateMany: async (args: { data: { state?: string } }) => {
        if (args.data.state) {
          state.intentUpdatedTo.push(args.data.state);
          state.intentState = args.data.state as typeof state.intentState;
        }
        return { count: 1 };
      },
      findMany: async () => [],
    },
    mediaAsset: {
      findFirst: async (args: { where: Record<string, unknown> }) => {
        if (args.where.intentId) return null;
        if (args.where.id !== ASSET_ID || state.assetState === null) return null;
        if (args.where.tenantId && args.where.tenantId !== state.courseTenantId) return null;
        if (typeof args.where.state === "string" && args.where.state !== state.assetState) return null;
        if (typeof args.where.state === "object" && args.where.state !== null) {
          const cond = args.where.state as { in?: string[]; not?: string };
          if (cond.in && !cond.in.includes(state.assetState)) return null;
          if (cond.not && cond.not === state.assetState) return null;
        }
        return {
          id: ASSET_ID,
          provider: "cloudinary",
          providerAssetId: "cloud_asset_1",
          publicId: `learnsphere/${state.courseTenantId}/${COURSE_ID}/${LESSON_ID}/uuid`,
          tenantId: state.courseTenantId,
          courseId: COURSE_ID,
          lessonId: LESSON_ID,
          uploaderId: OWNER_ID,
          intentId: INTENT_ID,
          purpose: "document",
          resourceType: "raw",
          deliveryType: "authenticated",
          format: "pdf",
          mimeType: "application/pdf",
          sizeBytes: 1024n,
          durationSeconds: null,
          width: null,
          height: null,
          version: 1,
          state: state.assetState,
          verifiedAt: new Date(),
        };
      },
      create: async (args: { data: Record<string, unknown> }) => {
        if (options?.failMediaAssetCreate) {
          throw new Error("Simulated PostgreSQL persistence failure");
        }
        return {
          id: ASSET_ID,
          ...args.data,
        };
      },
      update: async (args: { data: { state?: string } }) => {
        if (args.data.state) {
          state.assetStateTransitions.push(args.data.state);
          state.assetState = args.data.state as typeof state.assetState;
        }
        return {};
      },
      findMany: async () => [],
      updateMany: async () => ({ count: 0 }),
    },
    auditEvent: {
      create: async (args: { data: { action: string } }) => {
        state.auditActions.push(args.data.action);
        return {};
      },
    },
  };

  return { prisma: fakePrisma as unknown as PrismaClient, state };
}

test("PrismaMediaService creates upload grant for authorized owner and rejects invalid MIME/size (mocked PrismaClient)", async () => {
  const { prisma, state } = createFakePrisma();
  const { provider } = createMockStorage();
  const service = new PrismaMediaService(prisma, provider);

  const grant = await service.createLessonMediaUploadGrant(
    OWNER_ID,
    COURSE_ID,
    {
      lessonId: LESSON_ID,
      purpose: "document",
      fileName: "notes.pdf",
      contentType: "application/pdf",
      sizeBytes: 1024,
    },
    "req-1",
  );
  assert.equal(grant.intentId, INTENT_ID);
  assert.match(grant.uploadUrl, /\/media\/intents\//);
  assert.deepEqual(state.auditActions, ["course.media.upload_granted"]);

  await assert.rejects(
    () =>
      service.createLessonMediaUploadGrant(
        OWNER_ID,
        COURSE_ID,
        {
          lessonId: LESSON_ID,
          purpose: "document",
          fileName: "notes.exe",
          contentType: "application/octet-stream",
          sizeBytes: 1024,
        },
        "req-2",
      ),
    (err: unknown) => err instanceof PrismaMediaError && err.code === "INVALID_MEDIA_FORMAT",
  );

  await assert.rejects(
    () =>
      service.createLessonMediaUploadGrant(
        OWNER_ID,
        COURSE_ID,
        {
          lessonId: LESSON_ID,
          purpose: "document",
          fileName: "notes.pdf",
          contentType: "application/pdf",
          sizeBytes: 50_000_000,
        },
        "req-3",
      ),
    (err: unknown) => err instanceof PrismaMediaError && err.code === "INVALID_MEDIA_SIZE",
  );
});

test("PrismaMediaService enforces role, cross-org, and fail-closed unconfigured Cloudinary checks (mocked PrismaClient)", async () => {
  const { prisma } = createFakePrisma();
  const { provider } = createMockStorage();
  const service = new PrismaMediaService(prisma, provider);

  await assert.rejects(
    () =>
      service.createLessonMediaUploadGrant(
        STUDENT_ID,
        COURSE_ID,
        {
          lessonId: LESSON_ID,
          purpose: "document",
          fileName: "notes.pdf",
          contentType: "application/pdf",
          sizeBytes: 1024,
        },
        "req-4",
      ),
    (err: unknown) => err instanceof PrismaMediaError && err.status === 403 && err.code === "FORBIDDEN",
  );

  await assert.rejects(
    () =>
      service.createLessonMediaUploadGrant(
        OUTSIDER_ID,
        COURSE_ID,
        {
          lessonId: LESSON_ID,
          purpose: "document",
          fileName: "notes.pdf",
          contentType: "application/pdf",
          sizeBytes: 1024,
        },
        "req-5",
      ),
    (err: unknown) => err instanceof PrismaMediaError && err.status === 404 && err.code === "NOT_FOUND",
  );

  const unconfiguredService = new PrismaMediaService(prisma, new UnconfiguredPrivateAssetStorage());
  await assert.rejects(
    () =>
      unconfiguredService.createLessonMediaUploadGrant(
        OWNER_ID,
        COURSE_ID,
        {
          lessonId: LESSON_ID,
          purpose: "document",
          fileName: "notes.pdf",
          contentType: "application/pdf",
          sizeBytes: 1024,
        },
        "req-6",
      ),
    (err: unknown) => err instanceof MediaProviderError && err.code === "MEDIA_STORAGE_UNAVAILABLE",
  );
});

test("PrismaMediaService cleans up Cloudinary upload when DB persistence fails after upload (mocked PrismaClient)", async () => {
  const { prisma, state } = createFakePrisma({ failMediaAssetCreate: true });
  const { provider, deletedPublicIds } = createMockStorage();
  const service = new PrismaMediaService(prisma, provider);

  await assert.rejects(
    () =>
      service.uploadAndVerifyLessonMedia(
        OWNER_ID,
        COURSE_ID,
        LESSON_ID,
        INTENT_ID,
        Readable.from(Buffer.from("pdf-bytes")),
        1024,
        "application/pdf",
        "req-7",
      ),
    /Simulated PostgreSQL persistence failure/,
  );

  assert.equal(deletedPublicIds.length, 1);
  assert.ok(state.intentUpdatedTo.includes("failed"));
});

test("PrismaMediaService handles upload failure without creating media asset (mocked PrismaClient)", async () => {
  const { prisma, state } = createFakePrisma();
  const { provider } = createMockStorage({
    upload: async (_request, source) => {
      source.resume();
      throw new MediaProviderError("MEDIA_STORAGE_UNAVAILABLE");
    },
  });
  const service = new PrismaMediaService(prisma, provider);

  await assert.rejects(
    () =>
      service.uploadAndVerifyLessonMedia(
        OWNER_ID,
        COURSE_ID,
        LESSON_ID,
        INTENT_ID,
        Readable.from(Buffer.from("pdf-bytes")),
        1024,
        "application/pdf",
        "req-8",
      ),
    (err: unknown) => err instanceof MediaProviderError && err.code === "MEDIA_STORAGE_UNAVAILABLE",
  );
  assert.ok(state.intentUpdatedTo.includes("failed"));
});

test("PrismaMediaService enforces private delivery authorization and CLOUDINARY_PRIVATE_DELIVERY_VERIFIED gate (mocked PrismaClient)", async () => {
  const { prisma } = createFakePrisma({
    courseStatus: "published",
    enrolledUsers: [STUDENT_ID],
  });
  const { provider } = createMockStorage();
  const service = new PrismaMediaService(prisma, provider);

  const download = await service.createStudentMediaAccess(STUDENT_ID, COURSE_ID, LESSON_ID, ASSET_ID, "attachment");
  assert.match(download.url, /^https:\/\/res\.cloudinary\.com\//);

  const metadata = await service.getMediaAssetMetadata(STUDENT_ID, COURSE_ID, LESSON_ID, ASSET_ID);
  assert.equal(metadata.id, ASSET_ID);
  assert.equal(metadata.sizeBytes, 1024);

  await assert.rejects(
    () => service.createStudentMediaAccess(OWNER_ID, COURSE_ID, LESSON_ID, ASSET_ID, "inline"),
    (err: unknown) => err instanceof PrismaMediaError && err.status === 403 && err.code === "ENROLLMENT_REQUIRED",
  );

  // Cross-org / non-member rejection on metadata
  const { prisma: otherOrgPrisma } = createFakePrisma({ courseStatus: "published", courseTenantId: OTHER_ORG_ID, rolesByUser: {} });
  const otherOrgService = new PrismaMediaService(otherOrgPrisma, provider);
  await assert.rejects(
    () => otherOrgService.getMediaAssetMetadata(STUDENT_ID, COURSE_ID, LESSON_ID, ASSET_ID),
    (err: unknown) => err instanceof PrismaMediaError && err.status === 404 && err.code === "NOT_FOUND",
  );

  // Unverified private delivery gate
  const { provider: unverifiedProvider } = createMockStorage({
    createDownloadGrant: async () => {
      throw new MediaProviderError("MEDIA_DELIVERY_UNVERIFIED");
    },
  });
  const unverifiedService = new PrismaMediaService(prisma, unverifiedProvider);
  await assert.rejects(
    () => unverifiedService.createStudentMediaAccess(STUDENT_ID, COURSE_ID, LESSON_ID, ASSET_ID, "inline"),
    (err: unknown) => err instanceof MediaProviderError && err.code === "MEDIA_DELIVERY_UNVERIFIED",
  );
});

test("PrismaMediaService authorizes caller before deleting Cloudinary asset and rejects missing/deleted records (mocked PrismaClient)", async () => {
  const { prisma, state } = createFakePrisma({ courseStatus: "draft", assetState: "ready" });
  const { provider, deletedPublicIds } = createMockStorage();
  const service = new PrismaMediaService(prisma, provider);

  // Unauthorized student must NOT trigger Cloudinary deletion
  await assert.rejects(
    () => service.deleteLessonMediaAsset(STUDENT_ID, COURSE_ID, LESSON_ID, ASSET_ID, "req-9"),
    (err: unknown) => err instanceof PrismaMediaError && err.status === 403 && err.code === "FORBIDDEN",
  );
  assert.equal(deletedPublicIds.length, 0);

  // Authorized owner transitions deletion_requested -> Cloudinary delete -> deleted
  await service.deleteLessonMediaAsset(OWNER_ID, COURSE_ID, LESSON_ID, ASSET_ID, "req-10");
  assert.equal(deletedPublicIds.length, 1);
  assert.deepEqual(state.assetStateTransitions, ["deletion_requested", "deleted"]);

  // Already-deleted record returns 404 NOT_FOUND without touching Cloudinary
  await assert.rejects(
    () => service.deleteLessonMediaAsset(OWNER_ID, COURSE_ID, LESSON_ID, ASSET_ID, "req-11"),
    (err: unknown) => err instanceof PrismaMediaError && err.status === 404 && err.code === "NOT_FOUND",
  );
  assert.equal(deletedPublicIds.length, 1);
});
