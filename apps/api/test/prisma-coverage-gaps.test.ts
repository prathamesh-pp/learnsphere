import assert from "node:assert/strict";
import test from "node:test";
import type { PrismaClient } from "@prisma/client";
import { PrismaCommunityError, PrismaCommunityService } from "../src/services/prisma-community.service.js";
import { PrismaCourseError, PrismaCourseService } from "../src/services/prisma-course.service.js";
import { PrismaIdentityService, PrismaInvalidCredentialsError, PrismaMfaRequiredError, PrismaMfaSetupRequiredError } from "../src/services/prisma-identity.service.js";
import { PrismaAssessmentError, PrismaAssessmentService } from "../src/services/prisma-assessment.service.js";
import { sha256 } from "../src/security/auth-crypto.js";
import { createTotp, encryptTotpSecret, generateTotpSecret } from "../src/security/mfa-crypto.js";
import { hashPassword } from "../src/services/password.service.js";

function courseTx() {
  const sections = [
    { id: "section-a", title: "A", position: 0 },
    { id: "section-b", title: "B", position: 1 },
  ];
  const writes: Array<{ id: string; position: number }> = [];
  let audits = 0;
  const tx = {
    course: {
      findFirst: async () => ({ id: "course-1", tenantId: "org-1", ownerId: "instructor-1", ownerScope: "organization", status: "draft", sections: [], requiredSections: [], requiredAssessments: [] }),
    },
    organizationMembership: {
      findFirst: async () => ({ roleBindings: [{ role: "INSTRUCTOR" }] }),
    },
    courseSection: {
      findMany: async () => [...sections].sort((a, b) => a.position - b.position),
      update: async ({ where, data }: { where: { id: string }; data: { position: number } }) => {
        const section = sections.find((item) => item.id === where.id)!;
        section.position = data.position;
        writes.push({ id: where.id, position: data.position });
        return section;
      },
      findFirst: async () => ({ id: "section-a", title: "A", position: 0 }),
      delete: async () => { throw new Error("must not delete a nonempty section"); },
    },
    courseRequiredSection: { deleteMany: async () => { throw new Error("must not detach required section"); } },
    lesson: { count: async () => 1 },
    auditEvent: { create: async () => { audits += 1; return {}; } },
  };
  const prisma = { $transaction: async (fn: (client: typeof tx) => Promise<unknown>) => fn(tx) } as unknown as PrismaClient;
  return { service: new PrismaCourseService(prisma), sections, writes, auditCount: () => audits };
}

test("Prisma course section reordering preserves IDs, produces contiguous positions, and audits the change", async () => {
  const { service, sections, writes, auditCount } = courseTx();
  const result = await service.reorderSections("instructor-1", "course-1", ["section-b", "section-a"], "req-reorder");

  assert.deepEqual(result.map((section) => section.id), ["section-b", "section-a"]);
  assert.deepEqual(sections.map((section) => section.id).sort(), ["section-a", "section-b"]);
  assert.deepEqual(sections.map((section) => section.position).sort(), [0, 1]);
  assert.equal(writes.length, 4);
  assert.equal(auditCount(), 1);
});

test("Prisma course rejects duplicate section order and refuses to delete a nonempty section without side effects", async () => {
  const { service, writes, auditCount } = courseTx();
  await assert.rejects(
    () => service.reorderSections("instructor-1", "course-1", ["section-a", "section-a"], "req-invalid-order"),
    (error: unknown) => error instanceof PrismaCourseError && error.code === "INVALID_SECTION_ORDER",
  );
  assert.equal(writes.length, 0);
  await assert.rejects(
    () => service.deleteSection("instructor-1", "course-1", "section-a", "req-delete-section"),
    (error: unknown) => error instanceof PrismaCourseError && error.code === "SECTION_NOT_EMPTY",
  );
  assert.equal(writes.length, 0);
  assert.equal(auditCount(), 0);
});

test("Prisma messaging blocks a conversation before persisting or notifying a message", async () => {
  let messageCreates = 0;
  let notificationWrites = 0;
  let conversationUpdates = 0;
  const tx = {
    conversationMember: {
      findUnique: async () => ({ conversationId: "c".repeat(24), userId: "a".repeat(24) }),
      findMany: async () => [{ userId: "b".repeat(24) }],
    },
    user: { findFirst: async () => ({ id: "a".repeat(24) }) },
    socialRelation: { findFirst: async () => ({ id: "block-1" }) },
    socialMessage: {
      create: async () => { messageCreates += 1; return { id: "message-1", createdAt: new Date() }; },
    },
    conversation: { update: async () => { conversationUpdates += 1; return {}; } },
    socialNotificationPreference: { findUnique: async () => null },
    socialNotification: { upsert: async () => { notificationWrites += 1; return {}; } },
  };
  const prisma = { $transaction: async (fn: (client: typeof tx) => Promise<unknown>) => fn(tx) } as unknown as PrismaClient;
  const service = new PrismaCommunityService(prisma);

  await assert.rejects(
    () => service.sendMessage("a".repeat(24), "c".repeat(24), { body: "private message" }),
    (error: unknown) => error instanceof PrismaCommunityError && error.status === 403 && error.code === "BLOCKED",
  );
  assert.equal(messageCreates, 0);
  assert.equal(conversationUpdates, 0);
  assert.equal(notificationWrites, 0);
});

test("Prisma session rotation does not issue a replacement after a concurrent revocation wins", async () => {
  const token = "presented-session-token";
  let queriedHash = "";
  let revokedWithCompareAndSet = false;
  let replacementCreated = false;
  const tx = {
    authSession: {
      findFirst: async ({ where }: { where: { tokenHash: string; userId: string; revokedAt: null } }) => {
        queriedHash = where.tokenHash;
        assert.equal(where.userId, "user-1");
        assert.equal(where.revokedAt, null);
        return { id: "session-1", mfaVerifiedAt: null, absoluteExpiresAt: new Date(Date.now() + 60_000) };
      },
      updateMany: async ({ where }: { where: { id: string; revokedAt: null } }) => {
        revokedWithCompareAndSet = where.id === "session-1" && where.revokedAt === null;
        return { count: 0 };
      },
      create: async () => { replacementCreated = true; return {}; },
    },
  };
  const prisma = { $transaction: async (fn: (client: typeof tx) => Promise<unknown>) => fn(tx) } as unknown as PrismaClient;
  const service = new PrismaIdentityService(prisma, {
    sessionIdleTimeoutSeconds: 1800,
    sessionAbsoluteTimeoutSeconds: 7200,
    mfaEncryptionKey: Buffer.alloc(32, 9),
  } as never);

  assert.equal(await service.rotate(token, "user-1"), undefined);
  assert.equal(queriedHash, sha256(token));
  assert.equal(revokedWithCompareAndSet, true);
  assert.equal(replacementCreated, false);
});

test("Prisma assessment access conceals an enrollment when active organization roles lack course.read", async () => {
  let assessmentRead = false;
  const tx = {
    course: { findFirst: async () => ({ id: "course-1", tenantId: "org-1", status: "published" }) },
    enrollment: { findFirst: async () => ({ id: "enrollment-1", status: "active" }) },
    organizationMembership: { findFirst: async () => ({ id: "membership-1", roleBindings: [{ role: "MENTOR" }] }) },
    assessment: { findMany: async () => { assessmentRead = true; return []; } },
  };
  const prisma = {
    ...tx,
    $transaction: async (fn: (client: typeof tx) => Promise<unknown>) => fn(tx),
  } as unknown as PrismaClient;
  const service = new PrismaAssessmentService(prisma);

  await assert.rejects(
    () => service.listStudentAssessments("student-1", "course-1"),
    (error: unknown) => error instanceof PrismaAssessmentError && error.status === 404 && error.code === "NOT_FOUND",
  );
  assert.equal(assessmentRead, false);
});

test("Prisma identity uses password-only login by default and preserves MFA and privileged-account gates", async () => {
  const password = "correct-horse-battery-staple";
  const credential: { passwordHash: string; mfaEnabled: boolean; totpSecretEncrypted: string | null; recoveryCodeHashes: string[]; lastTotpStep: bigint | null } = { passwordHash: await hashPassword(password), mfaEnabled: false, totpSecretEncrypted: null, recoveryCodeHashes: [], lastTotpStep: null };
  const user = { id: "user-auth", emailNormalized: "learner@example.test", displayName: "Learner", status: "active", credential };
  let platformGrant = false;
  const tx = {
    authSession: { create: async () => ({ id: "session-auth" }) },
    userCredential: {
      updateMany: async () => ({ count: 1 }),
      update: async ({ data }: { data: { recoveryCodeHashes: string[] } }) => { credential.recoveryCodeHashes = data.recoveryCodeHashes; },
    },
    $queryRaw: async () => [{ recoveryCodeHashes: [...credential.recoveryCodeHashes] }],
  };
  const prisma = {
    user: { findUnique: async () => user },
    platformGrant: { findFirst: async () => platformGrant ? { id: "grant-auth" } : null },
    organizationMembership: { findFirst: async () => null },
    $transaction: async (fn: (client: typeof tx) => Promise<unknown>) => fn(tx),
  } as unknown as PrismaClient;
  const service = new PrismaIdentityService(prisma, {
    sessionIdleTimeoutSeconds: 1800,
    sessionAbsoluteTimeoutSeconds: 7200,
    mfaEncryptionKey: Buffer.alloc(32, 9),
  } as never);

  const passwordLogin = await service.login({ email: user.emailNormalized, password });
  assert.equal(passwordLogin.user.id, user.id);

  const secret = generateTotpSecret();
  credential.mfaEnabled = true;
  credential.totpSecretEncrypted = encryptTotpSecret(secret, Buffer.alloc(32, 9));
  await assert.rejects(service.login({ email: user.emailNormalized, password }), PrismaMfaRequiredError);
  await assert.rejects(service.login({ email: user.emailNormalized, password, totpCode: "invalid" }), PrismaInvalidCredentialsError);
  const mfaLogin = await service.login({ email: user.emailNormalized, password, totpCode: createTotp(secret) });
  assert.equal(mfaLogin.user.id, user.id);
  const recoveryCode = "SAFE-RECOVERY-ONE";
  credential.recoveryCodeHashes = [sha256(recoveryCode)];
  const recoveryLogin = await service.login({ email: user.emailNormalized, password, recoveryCode });
  assert.equal(recoveryLogin.user.id, user.id);
  assert.deepEqual(credential.recoveryCodeHashes, []);
  await assert.rejects(service.login({ email: user.emailNormalized, password, recoveryCode }), PrismaInvalidCredentialsError);

  credential.mfaEnabled = false;
  platformGrant = true;
  await assert.rejects(service.login({ email: user.emailNormalized, password }), PrismaMfaSetupRequiredError);
});
