import assert from "node:assert/strict";
import test from "node:test";
import { PrismaMediaError, PrismaMediaService } from "../src/services/prisma-media.service.js";

const asset = { id: "a".repeat(24), assessmentAttemptId: "b".repeat(24), uploaderId: "c".repeat(24), publicId: "private/object", resourceType: "raw" };
function service(found: unknown) {
  const calls: [string, unknown][] = [];
  const prisma = { mediaAsset: {
    findFirst: async (args: unknown) => { calls.push(["find", args]); return found; },
    updateMany: async (args: unknown) => { calls.push(["updateMany", args]); return { count: 1 }; },
    update: async (args: unknown) => { calls.push(["update", args]); return {}; },
  }, organizationMembership: { findFirst: async () => null } } as never;
  const storage = { deleteAsset: async (input: unknown) => { calls.push(["deleteAsset", input]); }, createUploadGrant: async () => ({}), upload: async () => ({}), getVerifiedAsset: async () => ({}), createDownloadGrant: async () => ({ url: "private-grant", expiresAt: "" }) } as never;
  return { api: new PrismaMediaService(prisma, storage), calls };
}

test("assignment attachment removal is owner and in-progress scoped and cleans only its private asset", async () => {
  const { api, calls } = service(asset);
  assert.deepEqual(await api.removeAssignmentAttachment("c".repeat(24), asset.id), { removed: true });
  const find = calls[0] as [string, { where: Record<string, unknown> }];
  assert.deepEqual(find[1].where, { id: asset.id, uploaderId: "c".repeat(24), purpose: "assignment", state: "ready", deletedAt: null, assessmentAttempt: { studentId: "c".repeat(24), state: "IN_PROGRESS", assessment: { type: "assignment" } } });
  assert.equal(calls.some(([name]) => name === "deleteAsset"), true);
  assert.equal(calls.some(([name]) => name === "update"), true);
});

test("assignment attachment removal conceals another student's or submitted attachment and does not touch storage", async () => {
  const { api, calls } = service(null);
  await assert.rejects(api.removeAssignmentAttachment("d".repeat(24), asset.id), (error: unknown) => error instanceof PrismaMediaError && error.status === 404);
  assert.equal(calls.length, 1);
});

test("assignment attachment IDs must be well formed before database lookup", async () => {
  const { api, calls } = service(null);
  await assert.rejects(api.removeAssignmentAttachment("bad", "../private"), (error: unknown) => error instanceof PrismaMediaError && error.status === 404);
  assert.equal(calls.length, 0);
});

test("a different student cannot obtain a private grant for a guessed assignment asset ID", async () => {
  const otherStudentAsset = { ...asset, assessmentAttempt: { studentId: "e".repeat(24), tenantId: "f".repeat(24), assessment: { course: { ownerId: "9".repeat(24) } } } };
  const { api, calls } = service(otherStudentAsset);
  await assert.rejects(api.createAssignmentAttachmentAccess("d".repeat(24), asset.id), (error: unknown) => error instanceof PrismaMediaError && error.status === 404);
  assert.equal(calls.length, 1);
});

\r\n