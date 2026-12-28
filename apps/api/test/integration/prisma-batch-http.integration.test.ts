import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import { after, test } from "node:test";
import type { RequestHandler } from "express";
import { createApp } from "../../src/app.js";
import { loadConfig } from "../../src/config/env.js";
import { sha256 } from "../../src/security/auth-crypto.js";
import { createPostgresTestPrisma, uniqueTestEmail } from "./postgres-test-helper.js";

const prisma = createPostgresTestPrisma("PG_COURSE_TEST_URL");
const runId = randomUUID();
const csrfToken = Buffer.alloc(32, 71).toString("base64url");
const csrfTokenHash = sha256(csrfToken);
const userIds = new Set<string>();
const organizationIds = new Set<string>();
const courseIds = new Set<string>();
const batchIds = new Set<string>();
let server: Server | undefined;
let origin = "";

async function user(name: string, mfa = false) {
  const row = await prisma.user.create({ data: { emailNormalized: uniqueTestEmail(`${name}-${runId}`), displayName: name, status: "active" } });
  userIds.add(row.id);
  if (mfa) await prisma.userCredential.create({ data: { userId: row.id, passwordHash: "test-only", passwordChangedAt: new Date(), mfaEnabled: true } });
  return row;
}

async function organization(ownerId: string) {
  const row = await prisma.organization.create({ data: { name: `Batch HTTP ${runId}`, slug: `batch-http-${randomUUID()}`, kind: "institution", status: "active", createdBy: ownerId } });
  organizationIds.add(row.id);
  return row;
}

async function member(tenantId: string, userId: string, role: "ORGANIZATION_ADMIN" | "INSTRUCTOR" | "STUDENT") {
  await prisma.organizationMembership.create({ data: { tenantId, userId, status: "active", roleBindings: { create: [{ role }] } } });
}

async function request(path: string, actorId?: string, method = "GET", body?: unknown) {
  const response = await fetch(`${origin}/api/v1${path}`, {
    method,
    headers: {
      ...(actorId ? { "x-test-actor": actorId } : {}),
      ...(method !== "GET" ? { origin: "http://localhost:5173", "x-csrf-token": csrfToken, "content-type": "application/json" } : {}),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: response.status, body: await response.json().catch(() => null) as Record<string, unknown> | null };
}

after(async () => {
  if (server?.listening) await new Promise<void>((resolve, reject) => server!.close((error) => error ? reject(error) : resolve()));
  if (batchIds.size) {
    await prisma.batchMembership.deleteMany({ where: { batchId: { in: [...batchIds] } } });
    await prisma.batchCourse.deleteMany({ where: { batchId: { in: [...batchIds] } } });
    await prisma.batch.deleteMany({ where: { id: { in: [...batchIds] } } });
  }
  if (courseIds.size) {
    await prisma.enrollment.deleteMany({ where: { courseId: { in: [...courseIds] } } });
    await prisma.lesson.deleteMany({ where: { courseId: { in: [...courseIds] } } });
    await prisma.course.deleteMany({ where: { id: { in: [...courseIds] } } });
  }
  for (const tenantId of organizationIds) {
    await prisma.auditEvent.deleteMany({ where: { tenantId } });
    await prisma.organizationMembership.deleteMany({ where: { tenantId } });
    await prisma.organization.deleteMany({ where: { id: tenantId } });
  }
  if (userIds.size) {
    await prisma.userCredential.deleteMany({ where: { userId: { in: [...userIds] } } });
    await prisma.user.deleteMany({ where: { id: { in: [...userIds] } } });
  }
  await prisma.$disconnect();
});

test("authenticated batch endpoints enforce tenant, role, roster, and persistence boundaries", async () => {
  const adminA = await user("Batch HTTP Admin A", true);
  const adminB = await user("Batch HTTP Admin B", true);
  const instructorA = await user("Batch HTTP Instructor A");
  const studentA = await user("Batch HTTP Student A");
  const studentB = await user("Batch HTTP Student B");
  const orgA = await organization(adminA.id);
  const orgB = await organization(adminB.id);
  await member(orgA.id, adminA.id, "ORGANIZATION_ADMIN");
  await member(orgB.id, adminB.id, "ORGANIZATION_ADMIN");
  await member(orgA.id, instructorA.id, "INSTRUCTOR");
  await member(orgA.id, studentA.id, "STUDENT");
  await member(orgA.id, studentB.id, "STUDENT");
  const courseA = await prisma.course.create({ data: { tenantId: orgA.id, ownerScope: "organization", ownerId: adminA.id, createdBy: adminA.id, title: "Batch HTTP Course A", slug: `batch-http-a-${runId}`, shortDescription: "", description: "", category: "Test", difficulty: "beginner", status: "published", publishedAt: new Date() } });
  const unassignedCourseA = await prisma.course.create({ data: { tenantId: orgA.id, ownerScope: "organization", ownerId: adminA.id, createdBy: adminA.id, title: "Batch HTTP Unassigned A", slug: `batch-http-u-${runId}`, shortDescription: "", description: "", category: "Test", difficulty: "beginner", status: "published", publishedAt: new Date() } });
  const courseB = await prisma.course.create({ data: { tenantId: orgB.id, ownerScope: "organization", ownerId: adminB.id, createdBy: adminB.id, title: "Batch HTTP Course B", slug: `batch-http-b-${runId}`, shortDescription: "", description: "", category: "Test", difficulty: "beginner", status: "published", publishedAt: new Date() } });
  courseIds.add(courseA.id); courseIds.add(unassignedCourseA.id); courseIds.add(courseB.id);
  const lessonA = await prisma.lesson.create({ data: { tenantId: orgA.id, courseId: courseA.id, title: "Batch lesson", contentType: "text", content: "Lesson", position: 1, status: "published" } });

  const config = loadConfig({ NODE_ENV: "test", DATABASE_URL: process.env.PG_COURSE_TEST_URL, MFA_ENCRYPTION_KEY: Buffer.alloc(32, 4).toString("base64url"), WEB_ORIGIN: "http://localhost:5173" });
  const resolveSession: RequestHandler = (req, _res, next) => {
    const actorId = req.get("x-test-actor");
    if (actorId) req.authContext = { userId: actorId, sessionId: "test-session", csrfTokenHash, mfaVerified: true, mfaVerifiedAt: new Date() };
    next();
  };
  server = createServer(createApp(config, { checkDatabaseReady: async () => true, resolveSession }));
  await new Promise<void>((resolve, reject) => server!.listen(0, "127.0.0.1", (error?: Error) => error ? reject(error) : resolve()));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("HTTP test server did not bind a TCP port");
  origin = `http://127.0.0.1:${address.port}`;

  const baseA = `/organizations/${orgA.id}/batches`;
  const unauthenticated = await request(baseA);
  assert.equal(unauthenticated.status, 401);
  const created = await request(baseA, adminA.id, "POST", { name: "HTTP Cohort", code: `HTTP-${runId.slice(0, 8)}` });
  assert.equal(created.status, 201);
  const batchId = String((created.body?.data as { id: string }).id);
  batchIds.add(batchId);
  const second = await request(baseA, adminA.id, "POST", { name: "Unassigned Cohort", code: `NONE-${runId.slice(0, 8)}` });
  assert.equal(second.status, 201);
  const unassignedBatchId = String((second.body?.data as { id: string }).id);
  batchIds.add(unassignedBatchId);

  assert.equal((await request(`${baseA}/${batchId}/courses/${courseA.id}`, adminA.id, "PUT")).status, 201);
  assert.equal((await request(`${baseA}/${batchId}/members/${studentA.id}`, adminA.id, "PUT", { role: "STUDENT" })).status, 201);
  assert.equal((await request(`${baseA}/${batchId}/members/${studentB.id}`, adminA.id, "PUT", { role: "STUDENT" })).status, 201);
  assert.equal((await request(`${baseA}/${batchId}/members/${instructorA.id}`, adminA.id, "PUT", { role: "INSTRUCTOR" })).status, 201);
  assert.equal(await prisma.enrollment.count({ where: { tenantId: orgA.id, courseId: courseA.id, studentId: studentA.id, status: "active" } }), 1);
  const enrollment = await prisma.enrollment.findUniqueOrThrow({ where: { tenantId_courseId_studentId: { tenantId: orgA.id, courseId: courseA.id, studentId: studentA.id } } });
  assert.equal((await request(`/users/me/enrollments/${enrollment.id}`, studentA.id)).status, 200);
  assert.equal((await request(`/users/me/enrollments/${enrollment.id}`, adminB.id)).status, 404);
  const otherStudentOverview = await request("/users/me/student-overview", adminB.id);
  assert.equal(otherStudentOverview.status, 200);
  assert.deepEqual((otherStudentOverview.body?.data as { recentLessons: unknown[] }).recentLessons, []);
  await assert.rejects(prisma.batchCourse.create({ data: { tenantId: orgA.id, batchId, courseId: courseB.id } }), (error: unknown) => typeof error === "object" && error !== null && "code" in error && error.code === "P2003");
  await assert.rejects(prisma.batchMembership.create({ data: { tenantId: orgA.id, batchId, userId: adminB.id, role: "STUDENT" } }), (error: unknown) => typeof error === "object" && error !== null && "code" in error && error.code === "P2003");
  assert.equal((await request(`/organizations/${orgA.id}/members`, adminA.id)).status, 200);
  assert.equal((await request(`/organizations/${orgA.id}/members`, studentA.id)).status, 403);
  assert.equal((await request(`/organizations/${orgA.id}/certificates`, studentA.id)).status, 403);
  assert.equal((await request(`/organizations/${orgA.id}/certificate-history`, instructorA.id)).status, 403);
  const guessedAssetId = randomUUID().replaceAll("-", "").slice(0, 24);
  assert.equal((await request(`/courses/${courseA.id}/lessons/${lessonA.id}/media-assets/${guessedAssetId}/access`)).status, 401);
  assert.equal((await request(`/courses/${courseA.id}/lessons/${lessonA.id}/media-assets/${guessedAssetId}/access`, adminB.id)).status, 404);
  assert.equal((await request(`/courses/${courseA.id}/lessons/${lessonA.id}/media-assets/${guessedAssetId}/access`, studentA.id)).status, 404);
  assert.equal((await request(`/instructor/courses/${courseA.id}`, instructorA.id)).status, 200);
  assert.equal((await request(`/instructor/courses/${unassignedCourseA.id}`, instructorA.id)).status, 404);
  assert.equal((await request(`${baseA}/${batchId}/courses/${courseB.id}`, adminA.id, "PUT")).status, 404);
  assert.equal((await request(`/organizations/${orgB.id}/batches/${batchId}/courses/${courseA.id}`, adminB.id, "PUT")).status, 404);
  assert.equal((await request(`${baseA}/${unassignedBatchId}/courses/${courseA.id}`, adminA.id, "DELETE")).status, 404);
  assert.equal((await request(baseA, studentA.id, "POST", { name: "Denied", code: `DENY-${runId.slice(0, 6)}` })).status, 403);

  const instructorList = await request(baseA, instructorA.id);
  assert.equal(instructorList.status, 200);
  const instructorRows = (instructorList.body?.data ?? []) as { id: string }[];
  assert.deepEqual(instructorRows.map((row) => row.id), [batchId]);
  const studentList = await request(baseA, studentA.id);
  assert.equal(studentList.status, 200);
  const studentRows = (studentList.body?.data ?? []) as { memberships: { userId: string }[] }[];
  assert.equal(studentRows.length, 1);
  assert.deepEqual(studentRows[0]?.memberships.map((membership) => membership.userId), [studentA.id]);
  assert.equal((await request(`/organizations/${orgB.id}/batches`, adminA.id)).status, 404);
  assert.equal((await request(`/batches/mine`, studentA.id)).status, 200);
  const instructorMine = await request(`/batches/mine`, instructorA.id);
  assert.equal(instructorMine.status, 200);
  assert.deepEqual(((instructorMine.body?.data as { roster: { id: string }[] }[])[0]?.roster ?? []).map((student) => student.id).sort(), [studentA.id, studentB.id].sort());

  assert.equal((await request(`${baseA}/${batchId}/members/${studentA.id}`, adminA.id, "DELETE")).status, 200);
  assert.equal(await prisma.batchMembership.count({ where: { batchId, userId: studentA.id } }), 0);
  assert.equal(await prisma.enrollment.count({ where: { tenantId: orgA.id, courseId: courseA.id, studentId: studentA.id } }), 1);
  assert.equal((await request(`${baseA}/${batchId}/courses/${courseA.id}`, adminA.id, "DELETE")).status, 200);
  assert.equal(await prisma.batchCourse.count({ where: { batchId, courseId: courseA.id } }), 0);
  assert.equal((await request(`${baseA}/${batchId}/members/${instructorA.id}`, adminA.id, "DELETE")).status, 200);
  const removedInstructorBatches = await request("/batches/mine", instructorA.id);
  assert.deepEqual(removedInstructorBatches.body?.data, []);
});
