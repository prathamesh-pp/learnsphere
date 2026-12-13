import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, test } from "node:test";
import { createTotp } from "../../src/security/mfa-crypto.js";
import { getPrismaClient } from "../../src/config/prisma-client.js";
import type { AppConfig } from "../../src/config/env.js";
import { PrismaIdentityService, PrismaInvalidCredentialsError } from "../../src/services/prisma-identity.service.js";

const databaseUrl = process.env.PG_IDENTITY_TEST_URL;
if (!databaseUrl) throw new Error("PG_IDENTITY_TEST_URL must explicitly target the isolated local learnsphere_identity_test database.");
const parsed = new URL(databaseUrl);
if (!(parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1" || parsed.hostname === "::1") || parsed.pathname.replace(/^\//, "") !== "learnsphere_identity_test") {
  throw new Error("Prisma identity integration tests only permit the local learnsphere_identity_test database.");
}

const prisma = getPrismaClient(databaseUrl);
const config = { sessionIdleTimeoutSeconds: 1800, sessionAbsoluteTimeoutSeconds: 7200, mfaEncryptionKey: Buffer.alloc(32, 17) } as AppConfig;
const identity = new PrismaIdentityService(prisma, config);
const createdEmails = new Set<string>();
after(async () => {
  for (const emailNormalized of createdEmails) {
    const user = await prisma.user.findUnique({ where: { emailNormalized }, select: { id: true } });
    if (!user) continue;
    await prisma.authSession.deleteMany({ where: { userId: user.id } });
    await prisma.userCredential.deleteMany({ where: { userId: user.id } });
    await prisma.user.delete({ where: { id: user.id } });
  }
  await prisma.$disconnect();
});

test("Prisma identity registration, login, sessions, CSRF, MFA replay and recovery use isolated PostgreSQL persistence", async () => {
  const email = `identity-${randomUUID()}@example.test`; createdEmails.add(email);
  const password = "correct-horse-battery-staple-long";
  await identity.register({ email, displayName: "Identity Test", password });
  await identity.register({ email: email.toUpperCase(), displayName: "Duplicate", password });
  const user = await prisma.user.findUnique({ where: { emailNormalized: email }, include: { credential: true } });
  assert.ok(user?.credential);
  assert.notEqual(user.credential.passwordHash, password);
  assert.equal(await prisma.user.count({ where: { emailNormalized: email } }), 1);
  assert.deepEqual(await identity.currentUser(user.id), { id: user.id, email, displayName: "Identity Test", emailVerifiedAt: null, createdAt: user.createdAt });
  await assert.rejects(identity.login({ email, password: "incorrect-long-password" }), PrismaInvalidCredentialsError);

  const firstLogin = await identity.login({ email, password });
  assert.equal(firstLogin.user.id, user.id);
  const session = await identity.authenticate(firstLogin.session.token);
  assert.ok(session);
  assert.equal(await identity.verifyCsrf(session.sessionId, firstLogin.session.csrfToken), true);
  assert.equal(await identity.verifyCsrf(session.sessionId, "wrong-token"), false);
  const rotated = await identity.rotate(firstLogin.session.token, user.id);
  assert.ok(rotated);
  assert.equal(await identity.authenticate(firstLogin.session.token), undefined);
  const rotatedSession = await identity.authenticate(rotated.token);
  assert.ok(rotatedSession);
  await prisma.authSession.update({ where: { id: rotatedSession.sessionId }, data: { expiresAt: new Date(Date.now() - 1000) } });
  assert.equal(await identity.authenticate(rotated.token), undefined);

  const setupLogin = await identity.login({ email, password });
  const setupSession = await identity.authenticate(setupLogin.session.token);
  assert.ok(setupSession);
  const setup = await identity.beginTotpSetup(user.id, setupSession.sessionId);
  assert.match(setup.otpauthUri, /^otpauth:\/\/totp\//);
  const recoveryCodes = await identity.confirmTotpSetup(user.id, setupSession.sessionId, createTotp(setup.secret));
  assert.equal(recoveryCodes.length, 10);
  assert.equal(await identity.mfaEnabled(user.id), true);
  assert.equal(await identity.authenticate(setupLogin.session.token), undefined);

  const currentTotp = createTotp(setup.secret);
  const mfaLogin = await identity.login({ email, password, totpCode: currentTotp });
  assert.ok(await identity.authenticate(mfaLogin.session.token));
  await assert.rejects(identity.login({ email, password, totpCode: currentTotp }), PrismaInvalidCredentialsError);
  const recoveryLogin = await identity.login({ email, password, recoveryCode: recoveryCodes[0] });
  assert.ok(await identity.authenticate(recoveryLogin.session.token));
  await assert.rejects(identity.login({ email, password, recoveryCode: recoveryCodes[0] }), PrismaInvalidCredentialsError);
  await identity.revoke(recoveryLogin.session.token);
  assert.equal(await identity.authenticate(recoveryLogin.session.token), undefined);
});

test("concurrent normalized registrations preserve the unique account constraint", async () => {
  const email = `identity-race-${randomUUID()}@example.test`; createdEmails.add(email);
  await Promise.all(Array.from({ length: 3 }, (_, index) => identity.register({ email: index ? email.toUpperCase() : email, displayName: `Race ${index}`, password: "correct-horse-battery-staple-long" })));
  assert.equal(await prisma.user.count({ where: { emailNormalized: email } }), 1);
});
