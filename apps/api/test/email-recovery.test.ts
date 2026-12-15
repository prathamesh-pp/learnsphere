import assert from "node:assert/strict";
import test from "node:test";
import { loadConfig } from "../src/config/env.js";
import { createEmailProvider, ResendEmailProvider, UnconfiguredEmailProvider } from "../src/services/email.service.js";
import { recoveryResetSchema } from "../src/validators/auth.validators.js";

const baseEnv = {
  MONGODB_URI: "mongodb://127.0.0.1:27017/lms_test?replicaSet=rs0",
  MFA_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString("base64url"),
};

test("email provider defaults to unconfigured when RESEND_API_KEY is absent", async () => {
  const config = loadConfig(baseEnv);
  const provider = createEmailProvider(config);
  assert.equal(provider instanceof UnconfiguredEmailProvider, true);
  assert.equal(provider.isConfigured, false);
  await provider.sendPasswordResetEmail({ to: "a@example.com", resetUrl: "https://example.com/reset?token=x", expiresInMinutes: 30 });
});

test("ResendEmailProvider sends reset email via Resend REST API and surfaces failures", async () => {
  let capturedUrl = "";
  let capturedAuth = "";
  const okFetch = (async (url: string | URL | Request, init?: RequestInit) => {
    capturedUrl = String(url);
    capturedAuth = String((init?.headers as Record<string, string>).Authorization);
    return new Response(JSON.stringify({ id: "email_1" }), { status: 200 });
  }) as typeof fetch;

  const provider = new ResendEmailProvider("re_test_123", "no-reply@example.com", okFetch);
  assert.equal(provider.isConfigured, true);
  await provider.sendPasswordResetEmail({ to: "user@example.com", resetUrl: "https://example.com/reset?token=abc", expiresInMinutes: 30 });
  assert.equal(capturedUrl, "https://api.resend.com/emails");
  assert.equal(capturedAuth, "Bearer re_test_123");

  const failFetch = (async () => new Response("rate limited", { status: 429 })) as typeof fetch;
  const failing = new ResendEmailProvider("re_test_123", "no-reply@example.com", failFetch);
  await assert.rejects(() => failing.sendPasswordResetEmail({ to: "user@example.com", resetUrl: "https://example.com/reset?token=abc", expiresInMinutes: 30 }), /429/);
});

test("recoveryResetSchema validates token length and 12-character password minimum", () => {
  assert.equal(recoveryResetSchema.safeParse({ token: "a".repeat(32), password: "long-enough-password" }).success, true);
  assert.equal(recoveryResetSchema.safeParse({ token: "short", password: "long-enough-password" }).success, false);
  assert.equal(recoveryResetSchema.safeParse({ token: "a".repeat(32), password: "short" }).success, false);
});
