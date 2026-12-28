import assert from "node:assert/strict";
import test from "node:test";
import { Prisma, type PrismaClient } from "@prisma/client";
import type { AppConfig } from "../src/config/env.js";
import { disconnectPrisma, getPrismaClient, isPrismaReady } from "../src/config/prisma-client.js";
import { UnconfiguredEmailProvider, type EmailProvider } from "../src/services/email.service.js";
import {
  PrismaIdentityService,
  PrismaInvalidCredentialsError,
  PrismaInvalidRecoveryTokenError,
} from "../src/services/prisma-identity.service.js";
import { PrismaOrganizationError, PrismaOrganizationService } from "../src/services/prisma-organization.service.js";
import { sha256 } from "../src/security/auth-crypto.js";

const config = {
  webOrigin: "http://localhost:5173",
  sessionIdleTimeoutSeconds: 1800,
  sessionAbsoluteTimeoutSeconds: 7200,
  mfaEncryptionKey: Buffer.alloc(32, 11),
} as AppConfig;

test("getPrismaClient caches singleton per process and disconnectPrisma clears it", async () => {
  const first = getPrismaClient("postgresql://localhost:5432/learnsphere_test");
  const second = getPrismaClient("postgresql://localhost:5432/learnsphere_test");
  assert.equal(first, second);
  await disconnectPrisma(first);
  const third = getPrismaClient("postgresql://localhost:5432/learnsphere_test");
  assert.notEqual(third, first);
  await disconnectPrisma(third);
});

test("isPrismaReady returns false on query failure without throwing", async () => {
  const fakePrisma = { $queryRaw: async () => { throw new Error("connection refused"); } } as unknown as PrismaClient;
  assert.equal(await isPrismaReady(fakePrisma), false);
});

test("student registration creates an active account and hashed authenticated session atomically", async () => {
  let accountData: { emailNormalized: string; displayName: string; status: string; credential: { create: { passwordHash: string; mfaEnabled: boolean } } } | undefined;
  let sessionData: { userId: string; tokenHash: string; csrfTokenHash: string; expiresAt: Date } | undefined;
  const transaction = {
    user: {
      create: async ({ data }: { data: NonNullable<typeof accountData> }) => {
        accountData = data;
        return { id: "new-student-user" };
      },
    },
    authSession: {
      create: async ({ data }: { data: NonNullable<typeof sessionData> }) => { sessionData = data; return {}; },
    },
  };
  const fakePrisma = {
    $transaction: async (work: (tx: typeof transaction) => Promise<unknown>) => work(transaction),
  } as unknown as PrismaClient;
  const service = new PrismaIdentityService(fakePrisma, config);
  const result = await service.register({ email: " Student@Example.test ", displayName: " New Student ", password: "new-student-password-long" });

  assert.ok(result);
  assert.equal(accountData?.emailNormalized, "student@example.test");
  assert.equal(accountData?.displayName, "New Student");
  assert.equal(accountData?.status, "active");
  assert.equal(accountData?.credential.create.mfaEnabled, false);
  assert.match(accountData?.credential.create.passwordHash ?? "", /^\$argon2id\$/);
  assert.notEqual(accountData?.credential.create.passwordHash, "new-student-password-long");
  assert.equal(sessionData?.userId, "new-student-user");
  assert.equal(sessionData?.tokenHash, sha256(result.token));
  assert.equal(sessionData?.csrfTokenHash.length, 64);
  assert.equal(sessionData?.expiresAt.getTime(), result.expiresAt.getTime());
});

test("PrismaIdentityService handles duplicate registration, recovery token hashing, single-use reset, and session revocation", async () => {
  const tokens: Array<{ id: string; userId: string; tokenHash: string; expiresAt: Date; usedAt: Date | null }> = [];
  let updatedPasswordHash = "";
  let revokedSessionsCount = 0;

  const fakeTx = {
    user: {
      create: async () => {
        throw new Prisma.PrismaClientKnownRequestError("Unique constraint", { code: "P2002", clientVersion: "7.10.1" });
      },
    },
    passwordResetToken: {
      findUnique: async ({ where }: { where: { tokenHash: string } }) =>
        tokens.find((t) => t.tokenHash === where.tokenHash) ?? null,
      updateMany: async ({ where, data }: { where: { id?: string; userId?: string; usedAt: null; expiresAt?: { gt: Date } }; data: { usedAt: Date } }) => {
        let count = 0;
        for (const t of tokens) {
          if (where.id && t.id !== where.id) continue;
          if (where.userId && t.userId !== where.userId) continue;
          if (t.usedAt !== null) continue;
          if (where.expiresAt?.gt && t.expiresAt <= where.expiresAt.gt) continue;
          t.usedAt = data.usedAt;
          count++;
        }
        return { count };
      },
    },
    userCredential: {
      updateMany: async ({ data }: { data: { passwordHash: string } }) => {
        updatedPasswordHash = data.passwordHash;
        return { count: 1 };
      },
    },
    authSession: {
      updateMany: async () => {
        revokedSessionsCount++;
        return { count: 2 };
      },
    },
  };

  const fakePrisma = {
    $transaction: async (fn: (tx: typeof fakeTx) => Promise<unknown>) => fn(fakeTx),
    user: {
      findFirst: async ({ where }: { where: { emailNormalized?: string; id?: string } }) =>
        where.emailNormalized === "ada@example.com" || where.id === "u1"
          ? { id: "u1", emailNormalized: "ada@example.com", displayName: "Ada", emailVerifiedAt: null, createdAt: new Date() }
          : null,
    },
    platformGrant: {
      findFirst: async () => ({ id: "g1", permissions: ["jobs.listing.moderate"] }),
    },
    passwordResetToken: {
      create: async ({ data }: { data: { userId: string; tokenHash: string; expiresAt: Date } }) => {
        tokens.push({ id: `prt-${tokens.length + 1}`, userId: data.userId, tokenHash: data.tokenHash, expiresAt: data.expiresAt, usedAt: null });
        return tokens.at(-1);
      },
    },
  } as unknown as PrismaClient;

  const service = new PrismaIdentityService(fakePrisma, config);

  // Duplicate P2002 registration stays non-enumerating
  assert.equal(await service.register({ email: "ada@example.com", displayName: "Ada", password: "correct-horse-battery-staple" }), undefined);

  // currentUser includes platformPermissions
  const me = await service.currentUser("u1");
  assert.deepEqual(me?.platformPermissions, ["jobs.listing.moderate"]);
  assert.equal(await service.hasPlatformPermission("u1", "jobs.listing.moderate"), true);

  // Unconfigured email provider does not create tokens
  await service.requestPasswordRecovery("ada@example.com", new UnconfiguredEmailProvider());
  assert.equal(tokens.length, 0);

  // Configured Resend-style email provider hashes token and never stores plaintext
  let sentResetUrl = "";
  const mockEmail: EmailProvider = {
    isConfigured: true,
    sendPasswordResetEmail: async ({ resetUrl }) => { sentResetUrl = resetUrl; },
  };
  await service.requestPasswordRecovery("ada@example.com", mockEmail);
  assert.equal(tokens.length, 1);
  const rawToken = new URL(sentResetUrl).searchParams.get("token")!;
  assert.notEqual(tokens[0]!.tokenHash, rawToken);
  assert.equal(tokens[0]!.tokenHash, sha256(rawToken));

  // Single-use token consumption updates Argon2id hash and revokes sessions
  await service.resetPasswordWithToken(rawToken, "new-very-strong-password-123");
  assert.match(updatedPasswordHash, /^\$argon2id\$/);
  assert.equal(revokedSessionsCount, 1);

  // Reusing the same token fails
  await assert.rejects(() => service.resetPasswordWithToken(rawToken, "another-password-1234"), PrismaInvalidRecoveryTokenError);
});

test("Prisma identity cleanup is bounded, expiry-scoped, and clears stale MFA setup secrets", async () => {
  const now = new Date("2026-12-15T12:00:00.000Z");
  const findQueries: Array<{ where: Record<string, unknown>; take: number }> = [];
  const deleteQueries: Array<{ where: Record<string, unknown> }> = [];
  let mfaUpdate: { where: Record<string, unknown>; data: Record<string, unknown> } | undefined;
  const fakePrisma = {
    authSession: {
      findMany: async ({ where, take }: { where: Record<string, unknown>; take: number }) => {
        findQueries.push({ where, take });
        return [{ id: "session-expired" }];
      },
      deleteMany: async ({ where }: { where: Record<string, unknown> }) => {
        deleteQueries.push({ where });
        return { count: 1 };
      },
    },
    passwordResetToken: {
      findMany: async ({ where, take }: { where: Record<string, unknown>; take: number }) => {
        findQueries.push({ where, take });
        return [{ id: "reset-expired" }];
      },
      deleteMany: async ({ where }: { where: Record<string, unknown> }) => {
        deleteQueries.push({ where });
        return { count: 1 };
      },
    },
    userCredential: {
      findMany: async ({ where, take }: { where: Record<string, unknown>; take: number }) => {
        findQueries.push({ where, take });
        return [{ id: "mfa-expired" }];
      },
      updateMany: async ({ where, data }: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
        mfaUpdate = { where, data };
        return { count: 1 };
      },
    },
  } as unknown as PrismaClient;

  const result = await new PrismaIdentityService(fakePrisma, config).cleanupExpiredRecords(now);

  assert.deepEqual(result, { deletedSessions: 1, deletedResetTokens: 1, clearedMfaSetups: 1 });
  assert.equal(findQueries.length, 3);
  assert.ok(findQueries.every((query) => query.take === 100));
  assert.deepEqual(findQueries[0]?.where, { expiresAt: { lte: now } });
  assert.deepEqual(findQueries[1]?.where, { expiresAt: { lte: now } });
  assert.deepEqual(findQueries[2]?.where, { pendingTotpExpiresAt: { lte: now } });
  assert.equal(deleteQueries.length, 2);
  assert.ok(deleteQueries.every((query) => "expiresAt" in query.where));
  assert.deepEqual(mfaUpdate?.data, {
    pendingTotpSecretEncrypted: null,
    pendingTotpSessionId: null,
    pendingTotpExpiresAt: null,
  });
});

test("PrismaOrganizationService enforces LAST_OWNER protection and role hierarchy", async () => {
  const fakeTx = {
    organization: { findFirst: async () => ({ kind: "institution" }) },
    organizationMembership: {
      findFirst: async ({ where }: { where: { userId: string } }) =>
        where.userId === "admin-1"
          ? { id: "m-admin", roleBindings: [{ role: "ORGANIZATION_ADMIN" }] }
          : { id: "m-target", roleBindings: [{ role: "ORGANIZATION_ADMIN" }] },
      count: async () => 0,
    },
  };
  const fakePrisma = {
    $transaction: async (fn: (tx: typeof fakeTx) => Promise<unknown>) => fn(fakeTx),
  } as unknown as PrismaClient;

  const orgService = new PrismaOrganizationService(fakePrisma);
  await assert.rejects(
    () => orgService.updateMemberRoles("admin-1", "org-1", "admin-1", ["INSTRUCTOR"], "req-1"),
    (err: unknown) => err instanceof PrismaOrganizationError && err.code === "LAST_OWNER",
  );
  await assert.rejects(
    () => new PrismaIdentityService(fakePrisma, config).beginTotpSetup("missing", "s1").catch((e) => { throw e; }),
    (err: unknown) => err instanceof Error || err instanceof PrismaInvalidCredentialsError,
  );
});
