import { randomBytes, timingSafeEqual } from "node:crypto";
import { Prisma, PrismaClient } from "@prisma/client";
import type { AppConfig } from "../config/env.js";
import { createOpaqueToken, deriveCsrfToken, sha256 } from "../security/auth-crypto.js";
import { createRecoveryCodes, decryptTotpSecret, encryptTotpSecret, generateTotpSecret, validTotpStep } from "../security/mfa-crypto.js";
import { warnEmailProviderUnconfigured, type EmailProvider } from "./email.service.js";
import { hashPassword, verifyPassword } from "./password.service.js";

const DUMMY_HASH = hashPassword(randomBytes(32).toString("hex"));
const PASSWORD_RESET_TTL_MINUTES = 30;
const IDENTITY_ERROR = "Invalid email, password, or verification code.";
export class PrismaInvalidCredentialsError extends Error { constructor() { super(IDENTITY_ERROR); this.name = "PrismaInvalidCredentialsError"; } }
export class PrismaInvalidRecoveryTokenError extends Error { constructor() { super("The recovery link is invalid or has expired."); this.name = "PrismaInvalidRecoveryTokenError"; } }
export class PrismaIdentityUnavailableError extends Error { constructor() { super("Identity service unavailable."); this.name = "PrismaIdentityUnavailableError"; } }

type SessionTokens = { token: string; csrfToken: string; expiresAt: Date };
type LoginResult = { user: { id: string; email: string; displayName: string }; session: SessionTokens };

/** PostgreSQL-backed identity, session, recovery and MFA persistence. */
export class PrismaIdentityService {
  constructor(private readonly prisma: PrismaClient, private readonly config: AppConfig) {}

  async register(input: { email: string; displayName: string; password: string }): Promise<void> {
    const emailNormalized = input.email.trim().toLowerCase(); const passwordHash = await hashPassword(input.password);
    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.user.create({ data: { emailNormalized, displayName: input.displayName.trim(), status: "active", credential: { create: { passwordHash, passwordChangedAt: new Date(), mfaEnabled: false, recoveryCodeHashes: [] } } } });
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    } catch (error) {
      if (isPrismaCode(error, "P2002")) return; // Preserve non-enumerating registration behavior.
      throw new PrismaIdentityUnavailableError();
    }
  }

  async login(input: { email: string; password: string; totpCode?: string; recoveryCode?: string }): Promise<LoginResult> {
    const emailNormalized = input.email.trim().toLowerCase();
    const user = await this.prisma.user.findUnique({ where: { emailNormalized }, include: { credential: true } }).catch(() => { throw new PrismaIdentityUnavailableError(); });
    const passwordHash = user?.credential?.passwordHash ?? await DUMMY_HASH;
    const validPassword = await verifyPassword(passwordHash, input.password);
    if (!user || user.status !== "active" || !user.credential || !validPassword) throw new PrismaInvalidCredentialsError();
    const now = new Date();
    const adminGrant = await this.prisma.platformGrant.findFirst({ where: { userId: user.id, roleKey: "PLATFORM_ADMIN", revokedAt: null, startsAt: { lte: now }, expiresAt: { gt: now } }, select: { id: true } }).catch(() => { throw new PrismaIdentityUnavailableError(); });
    const credential = user.credential;
    if (adminGrant && !credential.mfaEnabled) throw new PrismaInvalidCredentialsError();

    let mfaVerifiedAt: Date | undefined;
    let acceptedStep: number | undefined;
    let acceptedRecoveryHash: string | undefined;
    if (credential.mfaEnabled) {
      if (input.totpCode && credential.totpSecretEncrypted) {
        const step = validTotpStep(decryptTotpSecret(credential.totpSecretEncrypted, this.config.mfaEncryptionKey), input.totpCode);
        if (step !== undefined) { acceptedStep = step; mfaVerifiedAt = now; }
      } else if (input.recoveryCode) {
        const hash = sha256(input.recoveryCode.toUpperCase());
        if (credential.recoveryCodeHashes.includes(hash)) { acceptedRecoveryHash = hash; mfaVerifiedAt = now; }
      }
      if (!mfaVerifiedAt) throw new PrismaInvalidCredentialsError();
    }
    const session = await this.prisma.$transaction(async (tx) => {
      if (acceptedStep !== undefined) {
        const consumed = await tx.userCredential.updateMany({ where: { userId: user.id, mfaEnabled: true, OR: [{ lastTotpStep: null }, { lastTotpStep: { lt: BigInt(acceptedStep) } }] }, data: { lastTotpStep: BigInt(acceptedStep) } });
        if (consumed.count !== 1) throw new PrismaInvalidCredentialsError();
      }
      if (acceptedRecoveryHash) await consumeRecoveryHash(tx, user.id, acceptedRecoveryHash);
      return createSession(tx, user.id, this.config.sessionIdleTimeoutSeconds, this.config.sessionAbsoluteTimeoutSeconds, this.config.mfaEncryptionKey, mfaVerifiedAt);
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    return { user: { id: user.id, email: user.emailNormalized, displayName: user.displayName }, session };
  }

  async currentUser(userId: string) {
    const now = new Date();
    const [user, grant] = await Promise.all([
      this.prisma.user.findFirst({ where: { id: userId, status: "active" }, select: { id: true, emailNormalized: true, displayName: true, emailVerifiedAt: true, createdAt: true } }),
      this.prisma.platformGrant.findFirst({ where: { userId, roleKey: "PLATFORM_ADMIN", revokedAt: null, startsAt: { lte: now }, expiresAt: { gt: now } }, select: { permissions: true } }),
    ]).catch(() => { throw new PrismaIdentityUnavailableError(); });
    return user ? { id: user.id, email: user.emailNormalized, displayName: user.displayName, emailVerifiedAt: user.emailVerifiedAt, createdAt: user.createdAt, platformPermissions: grant?.permissions ?? [] } : undefined;
  }

  async hasPlatformPermission(userId: string, permission?: string): Promise<boolean> {
    const now = new Date();
    const grant = await this.prisma.platformGrant.findFirst({
      where: {
        userId,
        roleKey: "PLATFORM_ADMIN",
        revokedAt: null,
        startsAt: { lte: now },
        expiresAt: { gt: now },
        ...(permission ? { permissions: { has: permission } } : {}),
      },
      select: { id: true },
    }).catch(() => { throw new PrismaIdentityUnavailableError(); });
    return Boolean(grant);
  }

  async requestPasswordRecovery(email: string, emailProvider: EmailProvider): Promise<void> {
    if (!emailProvider.isConfigured) {
      warnEmailProviderUnconfigured();
      return;
    }
    const emailNormalized = email.trim().toLowerCase();
    const user = await this.prisma.user.findFirst({ where: { emailNormalized, status: "active" }, select: { id: true, emailNormalized: true } }).catch(() => { throw new PrismaIdentityUnavailableError(); });
    if (!user) return;

    const rawToken = randomBytes(32).toString("base64url");
    const expiresAt = new Date(Date.now() + PASSWORD_RESET_TTL_MINUTES * 60 * 1000);
    await this.prisma.passwordResetToken.create({
      data: { userId: user.id, tokenHash: sha256(rawToken), expiresAt },
    }).catch(() => { throw new PrismaIdentityUnavailableError(); });

    const resetUrl = `${this.config.webOrigin}/reset-password?token=${encodeURIComponent(rawToken)}`;
    try {
      await emailProvider.sendPasswordResetEmail({ to: user.emailNormalized, resetUrl, expiresInMinutes: PASSWORD_RESET_TTL_MINUTES });
    } catch (error) {
      const code = error instanceof Error ? error.name : "EMAIL_DELIVERY_FAILED";
      console.error(JSON.stringify({ level: "error", event: "auth.recovery_email_failed", code }));
    }
  }

  async resetPasswordWithToken(rawToken: string, newPassword: string): Promise<void> {
    const tokenHash = sha256(rawToken.trim());
    const now = new Date();
    const passwordHash = await hashPassword(newPassword);

    await this.prisma.$transaction(async (tx) => {
      const tokenRow = await tx.passwordResetToken.findUnique({ where: { tokenHash }, select: { id: true, userId: true, usedAt: true, expiresAt: true } });
      if (!tokenRow || tokenRow.usedAt !== null || tokenRow.expiresAt <= now) {
        throw new PrismaInvalidRecoveryTokenError();
      }
      const consumed = await tx.passwordResetToken.updateMany({
        where: { id: tokenRow.id, usedAt: null, expiresAt: { gt: now } },
        data: { usedAt: now },
      });
      if (consumed.count !== 1) throw new PrismaInvalidRecoveryTokenError();

      const updatedCred = await tx.userCredential.updateMany({
        where: { userId: tokenRow.userId },
        data: { passwordHash, passwordChangedAt: now },
      });
      if (updatedCred.count !== 1) throw new PrismaInvalidRecoveryTokenError();

      await tx.passwordResetToken.updateMany({ where: { userId: tokenRow.userId, usedAt: null }, data: { usedAt: now } });
      await tx.authSession.updateMany({ where: { userId: tokenRow.userId, revokedAt: null }, data: { revokedAt: now } });
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }).catch((error: unknown) => {
      if (error instanceof PrismaInvalidRecoveryTokenError) throw error;
      throw new PrismaIdentityUnavailableError();
    });
  }

  async authenticate(token: string) {
    const now = new Date(); const tokenHash = sha256(token);
    const session = await this.prisma.authSession.findUnique({ where: { tokenHash }, include: { user: { select: { id: true, status: true } } } }).catch(() => { throw new PrismaIdentityUnavailableError(); });
    if (!session || session.revokedAt || session.user.status !== "active" || session.expiresAt <= now || session.absoluteExpiresAt <= now) return undefined;
    const expiresAt = new Date(Math.min(now.getTime() + this.config.sessionIdleTimeoutSeconds * 1000, session.absoluteExpiresAt.getTime()));
    const updated = await this.prisma.authSession.updateMany({ where: { id: session.id, revokedAt: null, expiresAt: { gt: now }, absoluteExpiresAt: { gt: now } }, data: { lastSeenAt: now, expiresAt } }).catch(() => { throw new PrismaIdentityUnavailableError(); });
    if (updated.count !== 1) return undefined;
    return { sessionId: session.id, userId: session.userId, mfaVerifiedAt: session.mfaVerifiedAt, csrfTokenHash: session.csrfTokenHash, expiresAt };
  }

  async rotate(token: string, userId: string): Promise<SessionTokens | undefined> {
    const now = new Date(); const tokenHash = sha256(token);
    return this.prisma.$transaction(async (tx) => {
      const old = await tx.authSession.findFirst({ where: { tokenHash, userId, revokedAt: null, expiresAt: { gt: now }, absoluteExpiresAt: { gt: now } } });
      if (!old) return undefined;
      const revoked = await tx.authSession.updateMany({ where: { id: old.id, revokedAt: null, expiresAt: { gt: now }, absoluteExpiresAt: { gt: now } }, data: { revokedAt: now } });
      if (revoked.count !== 1) return undefined;
      return createSession(tx, userId, this.config.sessionIdleTimeoutSeconds, this.config.sessionAbsoluteTimeoutSeconds, this.config.mfaEncryptionKey, old.mfaVerifiedAt ?? undefined, old.absoluteExpiresAt);
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }).catch(() => { throw new PrismaIdentityUnavailableError(); });
  }

  async revoke(token: string): Promise<void> {
    await this.prisma.authSession.updateMany({ where: { tokenHash: sha256(token), revokedAt: null }, data: { revokedAt: new Date() } }).catch(() => { throw new PrismaIdentityUnavailableError(); });
  }

  async verifyCsrf(sessionId: string, token: string): Promise<boolean> {
    const session = await this.prisma.authSession.findFirst({ where: { id: sessionId, revokedAt: null, expiresAt: { gt: new Date() }, absoluteExpiresAt: { gt: new Date() } }, select: { csrfTokenHash: true } }).catch(() => { throw new PrismaIdentityUnavailableError(); });
    return Boolean(session && constantTimeHexEqual(session.csrfTokenHash, sha256(token)));
  }

  async cleanupExpiredRecords(now = new Date()) {
    const [sessions, resetTokens, pendingMfaSetups] = await Promise.all([
      this.prisma.authSession.findMany({
        where: { expiresAt: { lte: now } },
        orderBy: [{ expiresAt: "asc" }, { id: "asc" }],
        take: 100,
        select: { id: true },
      }),
      this.prisma.passwordResetToken.findMany({
        where: { expiresAt: { lte: now } },
        orderBy: [{ expiresAt: "asc" }, { id: "asc" }],
        take: 100,
        select: { id: true },
      }),
      this.prisma.userCredential.findMany({
        where: { pendingTotpExpiresAt: { lte: now } },
        orderBy: [{ pendingTotpExpiresAt: "asc" }, { id: "asc" }],
        take: 100,
        select: { id: true },
      }),
    ]);

    const [deletedSessions, deletedResetTokens, clearedMfaSetups] = await Promise.all([
      sessions.length
        ? this.prisma.authSession.deleteMany({ where: { id: { in: sessions.map(({ id }) => id) }, expiresAt: { lte: now } } })
        : { count: 0 },
      resetTokens.length
        ? this.prisma.passwordResetToken.deleteMany({ where: { id: { in: resetTokens.map(({ id }) => id) }, expiresAt: { lte: now } } })
        : { count: 0 },
      pendingMfaSetups.length
        ? this.prisma.userCredential.updateMany({
            where: { id: { in: pendingMfaSetups.map(({ id }) => id) }, pendingTotpExpiresAt: { lte: now } },
            data: { pendingTotpSecretEncrypted: null, pendingTotpSessionId: null, pendingTotpExpiresAt: null },
          })
        : { count: 0 },
    ]);

    return {
      deletedSessions: deletedSessions.count,
      deletedResetTokens: deletedResetTokens.count,
      clearedMfaSetups: clearedMfaSetups.count,
    };
  }

  async beginTotpSetup(userId: string, sessionId: string, mfaVerifiedRecently = false) {
    const [credential, session, user] = await Promise.all([
      this.prisma.userCredential.findUnique({ where: { userId }, select: { mfaEnabled: true } }),
      this.prisma.authSession.findFirst({ where: { id: sessionId, userId, revokedAt: null, expiresAt: { gt: new Date() }, absoluteExpiresAt: { gt: new Date() } }, select: { id: true } }),
      this.prisma.user.findFirst({ where: { id: userId, status: "active" }, select: { emailNormalized: true } }),
    ]).catch(() => { throw new PrismaIdentityUnavailableError(); });
    if (!credential || !session || !user || (credential.mfaEnabled && !mfaVerifiedRecently)) throw new PrismaInvalidCredentialsError();
    const secret = generateTotpSecret();
    const update = await this.prisma.userCredential.updateMany({ where: { userId, mfaEnabled: credential.mfaEnabled }, data: { pendingTotpSecretEncrypted: encryptTotpSecret(secret, this.config.mfaEncryptionKey), pendingTotpSessionId: sessionId, pendingTotpExpiresAt: new Date(Date.now() + 10 * 60 * 1000) } }).catch(() => { throw new PrismaIdentityUnavailableError(); });
    if (update.count !== 1) throw new PrismaInvalidCredentialsError();
    return { secret, otpauthUri: `otpauth://totp/LearnSphere:${encodeURIComponent(user.emailNormalized)}?secret=${secret}&issuer=LearnSphere&algorithm=SHA1&digits=6&period=30` };
  }

  async confirmTotpSetup(userId: string, sessionId: string, code: string): Promise<string[]> {
    const setup = await this.prisma.userCredential.findFirst({ where: { userId, pendingTotpSessionId: sessionId, pendingTotpExpiresAt: { gt: new Date() } }, select: { id: true, mfaEnabled: true, pendingTotpSecretEncrypted: true } }).catch(() => { throw new PrismaIdentityUnavailableError(); });
    if (!setup?.pendingTotpSecretEncrypted) throw new PrismaInvalidCredentialsError();
    const secret = decryptTotpSecret(setup.pendingTotpSecretEncrypted, this.config.mfaEncryptionKey); const step = validTotpStep(secret, code);
    if (step === undefined) throw new PrismaInvalidCredentialsError();
    const codes = createRecoveryCodes(); const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      const update = await tx.userCredential.updateMany({ where: { id: setup.id, mfaEnabled: setup.mfaEnabled, pendingTotpSecretEncrypted: setup.pendingTotpSecretEncrypted, pendingTotpSessionId: sessionId, pendingTotpExpiresAt: { gt: now } }, data: { totpSecretEncrypted: encryptTotpSecret(secret, this.config.mfaEncryptionKey), mfaEnabled: true, recoveryCodeHashes: codes.map(sha256), lastTotpStep: BigInt(step), pendingTotpSecretEncrypted: null, pendingTotpSessionId: null, pendingTotpExpiresAt: null } });
      if (update.count !== 1) throw new PrismaInvalidCredentialsError();
      await tx.authSession.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: now } });
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }).catch((error: unknown) => { if (error instanceof PrismaInvalidCredentialsError) throw error; throw new PrismaIdentityUnavailableError(); });
    return codes;
  }

  async mfaEnabled(userId: string): Promise<boolean> {
    const credential = await this.prisma.userCredential.findUnique({ where: { userId }, select: { mfaEnabled: true } }).catch(() => { throw new PrismaIdentityUnavailableError(); });
    return credential?.mfaEnabled ?? false;
  }
}

async function createSession(tx: Prisma.TransactionClient, userId: string, idleSeconds: number, absoluteSeconds: number, csrfKey: Buffer, mfaVerifiedAt?: Date, absoluteExpiry?: Date): Promise<SessionTokens> {
  const now = new Date(); const token = createOpaqueToken(); const csrfToken = deriveCsrfToken(token, csrfKey);
  const absoluteExpiresAt = absoluteExpiry ?? new Date(now.getTime() + absoluteSeconds * 1000);
  const expiresAt = new Date(Math.min(now.getTime() + idleSeconds * 1000, absoluteExpiresAt.getTime()));
  await tx.authSession.create({ data: { userId, tokenHash: sha256(token), csrfTokenHash: sha256(csrfToken), lastSeenAt: now, expiresAt, absoluteExpiresAt, ...(mfaVerifiedAt ? { mfaVerifiedAt } : {}) } });
  return { token, csrfToken, expiresAt };
}

async function consumeRecoveryHash(tx: Prisma.TransactionClient, userId: string, hash: string): Promise<void> {
  // The row lock serializes simultaneous use of any code for this credential.
  const rows = await tx.$queryRaw<Array<{ recoveryCodeHashes: string[] }>>(Prisma.sql`SELECT "recoveryCodeHashes" FROM "usercredentials" WHERE "userId" = ${userId} FOR UPDATE`);
  const row = rows[0];
  if (!row?.recoveryCodeHashes.includes(hash)) throw new PrismaInvalidCredentialsError();
  await tx.userCredential.update({ where: { userId }, data: { recoveryCodeHashes: row.recoveryCodeHashes.filter((item) => item !== hash) } });
}

function constantTimeHexEqual(left: string, right: string): boolean {
  if (!/^[a-f0-9]{64}$/i.test(left) || !/^[a-f0-9]{64}$/i.test(right)) return false;
  return timingSafeEqual(Buffer.from(left, "hex"), Buffer.from(right, "hex"));
}
function isPrismaCode(error: unknown, code: string): boolean { return error instanceof Prisma.PrismaClientKnownRequestError && error.code === code; }
