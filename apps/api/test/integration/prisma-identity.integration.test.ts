import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, test } from "node:test";
import { createTotp } from "../../src/security/mfa-crypto.js";
import type { AppConfig } from "../../src/config/env.js";
import { PrismaIdentityService, PrismaInvalidCredentialsError, PrismaMfaRequiredError } from "../../src/services/prisma-identity.service.js";
import { sha256 } from "../../src/security/auth-crypto.js";
import { createPostgresTestPrisma } from "./postgres-test-helper.js";

const prisma = createPostgresTestPrisma("PG_IDENTITY_TEST_URL");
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
  assert.equal(user.credential.mfaEnabled, false);
  assert.equal(await identity.mfaRequired(user.id), false);
  assert.notEqual(user.credential.passwordHash, password);
  assert.equal(await prisma.user.count({ where: { emailNormalized: email } }), 1);
  assert.deepEqual(await identity.currentUser(user.id), { id: user.id, email, displayName: "Identity Test", emailVerifiedAt: null, createdAt: user.createdAt, platformPermissions: [] });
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
  await assert.rejects(identity.login({ email, password }), PrismaMfaRequiredError);
  assert.equal(await identity.authenticate(setupLogin.session.token), undefined);

  const nextTotp = createTotp(setup.secret, Date.now() + 30_000);
  const mfaLogin = await identity.login({ email, password, totpCode: nextTotp });
  assert.ok(await identity.authenticate(mfaLogin.session.token));
  await assert.rejects(identity.login({ email, password, totpCode: nextTotp }), PrismaInvalidCredentialsError);
  const recoveryLogin = await identity.login({ email, password, recoveryCode: recoveryCodes[0] });
  assert.ok(await identity.authenticate(recoveryLogin.session.token));
  await assert.rejects(identity.login({ email, password, recoveryCode: recoveryCodes[0] }), PrismaInvalidCredentialsError);
  await assert.rejects(identity.login({ email, password, totpCode: "invalid" }), PrismaInvalidCredentialsError);
  await identity.disableTotp(user.id, { password, recoveryCode: recoveryCodes[1] });
  assert.equal(await identity.mfaEnabled(user.id), false);
  assert.equal(await identity.authenticate(recoveryLogin.session.token), undefined);
  assert.ok(await identity.login({ email, password }));
  await identity.revoke(recoveryLogin.session.token);
  assert.equal(await identity.authenticate(recoveryLogin.session.token), undefined);
});

test("concurrent normalized registrations preserve the unique account constraint", async () => {
  const email = `identity-race-${randomUUID()}@example.test`; createdEmails.add(email);
  await Promise.all(Array.from({ length: 3 }, (_, index) => identity.register({ email: index ? email.toUpperCase() : email, displayName: `Race ${index}`, password: "correct-horse-battery-staple-long" })));
  assert.equal(await prisma.user.count({ where: { emailNormalized: email } }), 1);
});

test("password reset tokens expire and can only be consumed once", async () => {
  const email = `identity-reset-${randomUUID()}@example.test`;
  createdEmails.add(email);
  await identity.register({ email, displayName: "Reset Test", password: "old-correct-horse-battery" });
  const user = await prisma.user.findUniqueOrThrow({ where: { emailNormalized: email } });
  const rawToken = `reset-${randomUUID()}`;
  await prisma.passwordResetToken.create({
    data: { userId: user.id, tokenHash: sha256(rawToken), expiresAt: new Date(Date.now() + 60_000) },
  });

  await identity.resetPasswordWithToken(rawToken, "new-correct-horse-battery");
  await assert.rejects(identity.resetPasswordWithToken(rawToken, "another-correct-password"), /invalid or has expired/i);
  await assert.rejects(identity.login({ email, password: "old-correct-horse-battery" }), PrismaInvalidCredentialsError);
  assert.ok(await identity.login({ email, password: "new-correct-horse-battery" }));

  const expiredToken = `expired-${randomUUID()}`;
  await prisma.passwordResetToken.create({
    data: { userId: user.id, tokenHash: sha256(expiredToken), expiresAt: new Date(Date.now() - 1_000) },
  });
  await assert.rejects(identity.resetPasswordWithToken(expiredToken, "expired-correct-password"), /invalid or has expired/i);
});
