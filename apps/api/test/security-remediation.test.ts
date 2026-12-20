import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import { csrfProtection, originProtection, requirePlatformAdmin } from "../src/middleware/auth.middleware.js";
import { loadConfig } from "../src/config/env.js";
import type { PrismaIdentityService } from "../src/services/prisma-identity.service.js";

const config = loadConfig({ NODE_ENV: "test", DATABASE_URL: "postgresql://test:test@127.0.0.1:5432/lms_platform_test", WEB_ORIGIN: "http://localhost:5173", MFA_ENCRYPTION_KEY: randomBytes(32).toString("base64url") });
const userId = "1".repeat(24); const sessionId = "2".repeat(24);
function invoke(handler: (request: any, response: any, next: (error?: unknown) => void) => unknown, request: any) {
  let statusCode = 200; let body: unknown; let nextCalled = false;
  const response = { status(code: number) { statusCode = code; return this; }, json(value: unknown) { body = value; return this; } };
  return Promise.resolve(handler(request, response, () => { nextCalled = true; })).then(() => ({ statusCode, body, nextCalled }));
}

test("platform authorization requires a current grant, configured MFA, and fresh session verification", async () => {
  let grantAllowed = true; let mfaEnabled = true;
  const identity = { hasPlatformPermission: async () => grantAllowed, mfaEnabled: async () => mfaEnabled } as unknown as PrismaIdentityService;
  const [, authorize] = requirePlatformAdmin(config, { sensitive: true, permission: "platform.audit.read" }, identity);
  const request = { authContext: { userId, sessionId, csrfTokenHash: "", mfaVerified: true, mfaVerifiedAt: new Date() } };
  assert.equal((await invoke(authorize, request)).nextCalled, true);
  grantAllowed = false;
  assert.deepEqual((await invoke(authorize, request)).body, { error: { code: "FORBIDDEN", message: "Access is not permitted." } });
  grantAllowed = true; mfaEnabled = false;
  assert.deepEqual((await invoke(authorize, request)).body, { error: { code: "MFA_REQUIRED", message: "Recent multi-factor verification is required." } });
  mfaEnabled = true;
  request.authContext.mfaVerifiedAt = new Date(Date.now() - 10 * 60_000);
  assert.equal((await invoke(authorize, request)).statusCode, 403);
});

test("platform authorization sanitizes Prisma failures as unavailable", async () => {
  const identity = { hasPlatformPermission: async () => { throw new Error("private Prisma details"); }, mfaEnabled: async () => true } as unknown as PrismaIdentityService;
  const [, authorize] = requirePlatformAdmin(config, {}, identity);
  const result = await invoke(authorize, { authContext: { userId, sessionId, csrfTokenHash: "", mfaVerified: true, mfaVerifiedAt: new Date() } });
  assert.equal(result.statusCode, 503);
  assert.doesNotMatch(JSON.stringify(result.body), /private Prisma details/);
});

test("Origin and CSRF middleware reject untrusted mutation requests", async () => {
  const responseShape = { method: "POST", get: (key: string) => key === "origin" ? "https://evil.example" : undefined, authContext: undefined };
  const origin = await invoke(originProtection(config), responseShape);
  assert.equal(origin.statusCode, 403);
  const csrf = await invoke(csrfProtection(), { method: "POST", authContext: { csrfTokenHash: "a".repeat(64) }, get: () => undefined });
  assert.equal(csrf.statusCode, 403);
});
