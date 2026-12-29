import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import { loadConfig } from "../src/config/env.js";
import { csrfProtection, originProtection, requireSession, sessionCookieName, setSessionCookie } from "../src/middleware/auth.middleware.js";
import { createAuthRateLimiter } from "../src/middleware/auth-rate-limit.middleware.js";
import { createAuthController } from "../src/controllers/auth.controller.js";
import { createOpaqueToken, deriveCsrfToken, sha256 } from "../src/security/auth-crypto.js";
import { createRecoveryCodes, createTotp, decryptTotpSecret, encryptTotpSecret, generateTotpSecret, verifyTotp } from "../src/security/mfa-crypto.js";
import { hashPassword, verifyPassword } from "../src/services/password.service.js";
import { PrismaDevelopmentRecoveryError, PrismaIdentityService, PrismaInvalidCredentialsError, PrismaMfaRequiredError, PrismaMfaSetupRequiredError } from "../src/services/prisma-identity.service.js";
import { registrationSchema } from "../src/validators/auth.validators.js";

const testConfig = loadConfig({
  NODE_ENV: "test", DATABASE_URL: "postgresql://test:test@127.0.0.1:5432/lms_platform_test",
  WEB_ORIGIN: "http://localhost:5173", MFA_ENCRYPTION_KEY: randomBytes(32).toString("base64url"),
});

test("registration validation normalizes email and rejects self-assigned privilege fields", () => {
  const parsed = registrationSchema.safeParse({ email: " Learner@Example.com ", displayName: "Learner", password: "long-enough-password", role: "PLATFORM_ADMIN" });
  assert.equal(parsed.success, false);
  const valid = registrationSchema.parse({ email: " Learner@Example.com ", displayName: "Learner", password: "long-enough-password" });
  assert.equal(valid.email, "learner@example.com");
});

test("Argon2id password hashes reject an incorrect password", async () => {
  const hash = await hashPassword("correct-horse-battery-staple");
  assert.match(hash, /^\$argon2id\$/);
  assert.equal(await verifyPassword(hash, "wrong-password"), false);
});

test("opaque session and CSRF tokens are independently derived and only the digest is stored", () => {
  const token = createOpaqueToken();
  const csrf = deriveCsrfToken(token, testConfig.mfaEncryptionKey);
  assert.equal(token.length, 43);
  assert.notEqual(token, csrf);
  assert.equal(sha256(token).length, 64);
  assert.equal(sha256(token).includes(token), false);
});

test("MFA secrets are authenticated-encrypted and TOTP validation is time-bound", () => {
  const secret = generateTotpSecret();
  const encrypted = encryptTotpSecret(secret, testConfig.mfaEncryptionKey);
  assert.equal(encrypted.includes(secret), false);
  assert.equal(decryptTotpSecret(encrypted, testConfig.mfaEncryptionKey), secret);
  const [version, iv, tag, ciphertext] = encrypted.split(".");
  assert.ok(version && iv && tag && ciphertext);
  const tamperedTag = `${tag[0] === "A" ? "B" : "A"}${tag.slice(1)}`;
  assert.throws(() => decryptTotpSecret(`${version}.${iv}.${tamperedTag}.${ciphertext}`, testConfig.mfaEncryptionKey));
  const code = createTotp(secret, 1_800_000_000_000);
  assert.equal(verifyTotp(secret, code, 1_800_000_000_000), true);
  assert.equal(verifyTotp(secret, code, 1_800_000_090_000), false);
});

test("recovery codes are random and unique", () => {
  const codes = createRecoveryCodes();
  assert.equal(codes.length, 10);
  assert.equal(new Set(codes).size, codes.length);
  assert.ok(codes.every((code) => /^[A-F0-9]{16}$/.test(code)));
});

test("MFA reauthentication refreshes only after valid TOTP or single-use recovery code", async () => {
  const secret = generateTotpSecret();
  const recoveryCode = "SAFE-RECOVERY-ONE";
  const credential = { mfaEnabled: true, totpSecretEncrypted: encryptTotpSecret(secret, testConfig.mfaEncryptionKey), recoveryCodeHashes: [sha256(recoveryCode)], lastTotpStep: null as bigint | null };
  let verifiedAt: Date | null = null;
  const tx = {
    userCredential: {
      updateMany: async ({ data }: { data: { lastTotpStep: bigint } }) => {
        if (credential.lastTotpStep !== null && credential.lastTotpStep >= data.lastTotpStep) return { count: 0 };
        credential.lastTotpStep = data.lastTotpStep;
        return { count: 1 };
      },
      update: async ({ data }: { data: { recoveryCodeHashes: string[] } }) => { credential.recoveryCodeHashes = data.recoveryCodeHashes; },
    },
    authSession: { updateMany: async ({ data }: { data: { mfaVerifiedAt: Date } }) => { verifiedAt = data.mfaVerifiedAt; return { count: 1 }; } },
    $queryRaw: async () => [{ recoveryCodeHashes: [...credential.recoveryCodeHashes] }],
  };
  const prisma = {
    userCredential: { findUnique: async () => credential },
    authSession: { findFirst: async () => ({ id: "session-1" }) },
    $transaction: async (fn: (client: typeof tx) => Promise<unknown>) => fn(tx),
  } as unknown as import("@prisma/client").PrismaClient;
  const service = new PrismaIdentityService(prisma, testConfig);
  await assert.rejects(service.reauthenticateMfa("user-1", "session-1", { totpCode: "000000" }), PrismaInvalidCredentialsError);
  assert.equal(verifiedAt, null);
  const stamp = await service.reauthenticateMfa("user-1", "session-1", { totpCode: createTotp(secret) });
  assert.equal(verifiedAt, stamp);
  await assert.rejects(service.reauthenticateMfa("user-1", "session-1", { totpCode: createTotp(secret) }), PrismaInvalidCredentialsError);
  const recoveryStamp = await service.reauthenticateMfa("user-1", "session-1", { recoveryCode });
  assert.equal(verifiedAt, recoveryStamp);
  await assert.rejects(service.reauthenticateMfa("user-1", "session-1", { recoveryCode }), PrismaInvalidCredentialsError);
});

test("local organization-admin recovery is blocked before any database query outside development", async () => {
  let queries = 0;
  const prisma = { $queryRaw: async () => { queries += 1; return []; } } as never;
  const service = new PrismaIdentityService(prisma, testConfig);
  await assert.rejects(service.recoverLocalOrganizationAdminAccess({ newPassword: "a-new-local-password-long-enough", requestId: "test-recovery-guard" }), (error: unknown) => error instanceof PrismaDevelopmentRecoveryError && error.code === "DEVELOPMENT_ONLY");
  assert.equal(queries, 0);
});

test("local organization-admin recovery rejects a non-exact database target before querying it", async () => {
  let queries = 0;
  const prisma = { $queryRaw: async () => { queries += 1; return []; } } as never;
  const developmentConfig = loadConfig({ NODE_ENV: "development", DATABASE_URL: "postgresql://learnsphere_test:local@127.0.0.1:5432/learnsphere_identity_test", MFA_ENCRYPTION_KEY: randomBytes(32).toString("base64url") });
  const service = new PrismaIdentityService(prisma, developmentConfig);
  await assert.rejects(service.recoverLocalOrganizationAdminAccess({ newPassword: "a-new-local-password-long-enough", requestId: "test-recovery-target" }), (error: unknown) => error instanceof PrismaDevelopmentRecoveryError && error.code === "DATABASE_TARGET_REJECTED");
  assert.equal(queries, 0);
});

test("CSRF requires the session-bound token and Origin is exact", () => {
  const token = "a".repeat(43);
  const request = { method: "POST", get: (name: string) => name === "x-csrf-token" ? token : undefined, authContext: { csrfTokenHash: sha256(token) } };
  let status = 200;
  let continued = false;
  const response = { status(code: number) { status = code; return this; }, json() { return this; } };
  csrfProtection()(request as never, response as never, (() => { continued = true; }) as never);
  assert.equal(status, 200);
  assert.equal(continued, true);
  let rejectedStatus = 200;
  const rejectedResponse = { status(code: number) { rejectedStatus = code; return this; }, json() { return this; } };
  csrfProtection()({ ...request, get: () => "wrong-token" } as never, rejectedResponse as never, (() => undefined) as never);
  assert.equal(rejectedStatus, 403);

  let originStatus = 200;
  const originResponse = { status(code: number) { originStatus = code; return this; }, json() { return this; } };
  originProtection(testConfig)({ method: "POST", get: () => "http://localhost:5173.attacker.test" } as never, originResponse as never, (() => undefined) as never);
  assert.equal(originStatus, 403);
});

test("authentication rejects a session when Prisma identity lookup returns no active session", async () => {
  let presentedToken = "";
  let responseStatus = 200;
  const token = createOpaqueToken();
  const identity = { authenticate: async (value: string) => { presentedToken = value; return null; } } as never;
  const request = { headers: { cookie: `${sessionCookieName(testConfig)}=${token}` } };
  const response = { status(code: number) { responseStatus = code; return this; }, json() { return this; } };
  await requireSession(testConfig, identity)(request as never, response as never, (() => undefined) as never);
  assert.equal(responseStatus, 401);
  assert.equal(presentedToken, token);
});

test("login API errors do not expose credentials or internal details", async () => {
  let responseStatus = 0;
  let responseBody: unknown;
  const identity = { login: async () => { throw new PrismaInvalidCredentialsError(); } } as never;
  await createAuthController(testConfig, undefined, identity).login(
    { body: { email: "absent@example.com", password: "submitted-secret" } } as never,
    { status(code: number) { responseStatus = code; return this; }, json(body: unknown) { responseBody = body; return this; } } as never,
    (error: unknown) => { throw error; },
  );
  assert.equal(responseStatus, 401);
  assert.doesNotMatch(JSON.stringify(responseBody), /submitted-secret|passwordHash|stack|token/);
});

test("login API exposes MFA challenge only after valid password and keeps privileged setup required", async () => {
  for (const [error, expectedStatus, expectedCode] of [
    [new PrismaMfaRequiredError(), 401, "MFA_REQUIRED"],
    [new PrismaMfaSetupRequiredError(), 403, "MFA_SETUP_REQUIRED"],
  ] as const) {
    let responseStatus = 0;
    let responseBody: unknown;
    const identity = { login: async () => { throw error; } } as never;
    await createAuthController(testConfig, undefined, identity).login(
      { body: { email: "user@example.com", password: "submitted-secret" } } as never,
      { status(code: number) { responseStatus = code; return this; }, json(body: unknown) { responseBody = body; return this; } } as never,
      (unexpected: unknown) => { throw unexpected; },
    );
    assert.equal(responseStatus, expectedStatus);
    assert.equal((responseBody as { error: { code: string } }).error.code, expectedCode);
    assert.doesNotMatch(JSON.stringify(responseBody), /submitted-secret|passwordHash|stack|token/);
  }
});

test("session cookies are HttpOnly, SameSite=Lax, and production uses the secure host cookie", () => {
  let cookie = "";
  const response = { append: (_name: string, value: string) => { cookie = value; } };
  setSessionCookie(response as never, testConfig, createOpaqueToken(), new Date(Date.now() + 60_000));
  assert.match(cookie, /HttpOnly/);
  assert.match(cookie, /SameSite=Lax/);
  assert.doesNotMatch(cookie, /Domain=/i);
  const productionConfig = { ...testConfig, nodeEnv: "production" as const, webOrigin: "https://learnsphere.example" };
  setSessionCookie(response as never, productionConfig, createOpaqueToken(), new Date(Date.now() + 60_000));
  assert.match(cookie, /^__Host-learnsphere_session=/);
  assert.match(cookie, /; Secure/);
});

test("authentication rate limiter returns 429 after the configured threshold", async () => {
  const limiter = createAuthRateLimiter(1, 60_000);
  const request = { path: "/login", ip: "127.0.0.1" };
  let status = 200;
  let continued = 0;
  const response = { setHeader() { return this; }, status(code: number) { status = code; return this; }, json() { return this; } };
  const next = () => { continued += 1; };
  await limiter(request as never, response as never, next as never);
  await limiter(request as never, response as never, next as never);
  assert.equal(continued, 1);
  assert.equal(status, 429);
});
