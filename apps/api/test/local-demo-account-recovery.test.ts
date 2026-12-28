import assert from "node:assert/strict";
import test from "node:test";
import { randomBytes } from "node:crypto";
import { loadConfig } from "../src/config/env.js";
import {
  assertLocalDemoRecoveryTarget,
  LOCAL_DEMO_ACCOUNT_TARGETS,
  PrismaDevelopmentRecoveryError,
  PrismaIdentityService,
} from "../src/services/prisma-identity.service.js";

const databaseUrl = "postgresql://learnsphere_test:local-only@127.0.0.1:5433/learnsphere_identity_test?schema=public";
const developmentConfig = loadConfig({ NODE_ENV: "development", DATABASE_URL: databaseUrl, MFA_ENCRYPTION_KEY: randomBytes(32).toString("base64url") });
const passwords = LOCAL_DEMO_ACCOUNT_TARGETS.map(({ email }, index) => ({ email, password: `local-only-temporary-password-${index}-unique` }));

function liveIdentity(overrides: Record<string, unknown> = {}) {
  return {
    database: "learnsphere_identity_test",
    role: "learnsphere_test",
    host: "127.0.0.1",
    port: 5433,
    isSuperuser: false,
    canCreateDb: false,
    canCreateRole: false,
    canReplicate: false,
    canBypassRls: false,
    canConnect: true,
    canUsePublic: true,
    ...overrides,
  };
}

function accountRows() {
  return LOCAL_DEMO_ACCOUNT_TARGETS.map(({ email, role }, index) => ({
    id: `user-${index}`,
    emailNormalized: email,
    status: "active",
    credential: { id: `credential-${index}` },
    memberships: [{ organization: { kind: "institution" }, roleBindings: [{ role }] }],
  }));
}

function makePrisma(rows = accountRows(), dbIdentity = liveIdentity()) {
  const writes: Array<Record<string, unknown>> = [];
  const queries: unknown[] = [];
  const tx = {
    $queryRaw: async () => [dbIdentity],
    user: {
      findMany: async (args: unknown) => { queries.push(args); return rows; },
    },
    userCredential: {
      updateMany: async (args: Record<string, unknown>) => { writes.push(args); return { count: 1 }; },
    },
  };
  let transactions = 0;
  const prisma = {
    $transaction: async (callback: (client: typeof tx) => Promise<unknown>) => { transactions += 1; return callback(tx); },
  };
  return { prisma: prisma as never, writes, queries, get transactions() { return transactions; } };
}

test("local demo recovery accepts only the exact development database target", () => {
  assert.doesNotThrow(() => assertLocalDemoRecoveryTarget("development", databaseUrl));
  for (const rejectedUrl of [
    "postgresql://learnsphere_test:local-only@localhost:5433/learnsphere_identity_test?schema=public",
    "postgresql://learnsphere_test:local-only@127.0.0.1:5432/learnsphere_identity_test?schema=public",
    "postgresql://learnsphere_test:local-only@127.0.0.1:5433/other_database?schema=public",
    "postgresql://other_role:local-only@127.0.0.1:5433/learnsphere_identity_test?schema=public",
    `${databaseUrl}&sslmode=require`,
  ]) {
    assert.throws(() => assertLocalDemoRecoveryTarget("development", rejectedUrl), (error: unknown) => error instanceof PrismaDevelopmentRecoveryError && error.code === "DATABASE_TARGET_REJECTED");
  }
  assert.throws(() => assertLocalDemoRecoveryTarget("test", databaseUrl), (error: unknown) => error instanceof PrismaDevelopmentRecoveryError && error.code === "DEVELOPMENT_ONLY");
});

test("production refusal happens before any database transaction", async () => {
  const productionConfig = loadConfig({ NODE_ENV: "production", DATABASE_URL: databaseUrl, WEB_ORIGIN: "https://learnsphere.example", MFA_ENCRYPTION_KEY: randomBytes(32).toString("base64url") });
  const fake = makePrisma();
  const service = new PrismaIdentityService(fake.prisma, productionConfig);
  await assert.rejects(service.recoverLocalDemoAccountPasswords(passwords), (error: unknown) => error instanceof PrismaDevelopmentRecoveryError && error.code === "DEVELOPMENT_ONLY");
  assert.equal(fake.transactions, 0);
  assert.equal(fake.writes.length, 0);
});

test("recovery updates only the four exact existing credential rows", async () => {
  const fake = makePrisma();
  const service = new PrismaIdentityService(fake.prisma, developmentConfig);
  const recovered = await service.recoverLocalDemoAccountPasswords(passwords);

  assert.deepEqual(recovered, LOCAL_DEMO_ACCOUNT_TARGETS.map(({ email }) => email));
  assert.equal(fake.queries.length, 1);
  const query = fake.queries[0] as { where: { emailNormalized: { in: string[] } } };
  assert.deepEqual(query.where.emailNormalized.in, LOCAL_DEMO_ACCOUNT_TARGETS.map(({ email }) => email));
  assert.equal(fake.writes.length, 4);
  assert.deepEqual(fake.writes.map((write) => (write.where as { id: string }).id), ["credential-0", "credential-1", "credential-2", "credential-3"]);
  for (const write of fake.writes) {
    assert.deepEqual(Object.keys(write.data as object).sort(), ["passwordChangedAt", "passwordHash"]);
    assert.equal(/^\$argon2id\$/.test((write.data as { passwordHash: string }).passwordHash), true);
  }
});

test("mismatched live database identity or target role scope aborts before credential writes", async () => {
  const wrongDatabase = makePrisma(accountRows(), liveIdentity({ role: "postgres" }));
  await assert.rejects(new PrismaIdentityService(wrongDatabase.prisma, developmentConfig).recoverLocalDemoAccountPasswords(passwords), (error: unknown) => error instanceof PrismaDevelopmentRecoveryError && error.code === "DATABASE_TARGET_REJECTED");
  assert.equal(wrongDatabase.writes.length, 0);

  const mismatchedAccounts = accountRows();
  mismatchedAccounts[2]!.memberships[0]!.roleBindings[0]!.role = "STUDENT";
  const wrongScope = makePrisma(mismatchedAccounts);
  await assert.rejects(new PrismaIdentityService(wrongScope.prisma, developmentConfig).recoverLocalDemoAccountPasswords(passwords), (error: unknown) => error instanceof PrismaDevelopmentRecoveryError && error.code === "RECOVERY_SCOPE_UNSAFE");
  assert.equal(wrongScope.writes.length, 0);
});
