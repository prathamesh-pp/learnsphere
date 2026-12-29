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
const LOCAL_WALKTHROUGH_ADMIN = Object.freeze({
  userId: "c38e43b4275410c6d7494ab9",
  email: "walkthrough.organization-admin.58d36115c2@example.test",
  organizationId: "c90a5cb4c717e0ceff35bfd1",
  organizationName: "LearnSphere Local Walkthrough 58d36115c2",
});
export const LOCAL_DEMO_ACCOUNT_TARGETS = Object.freeze([
  { email: "ba-student-1dc913@example.test", role: "STUDENT" },
  { email: "ba-instructor-1dc913@example.test", role: "INSTRUCTOR" },
  { email: "ba-orgadmin-1dc913@example.test", role: "ORGANIZATION_ADMIN" },
  { email: "ba-coord-1dc913@example.test", role: "PLACEMENT_COORDINATOR" },
] as const);
export class PrismaInvalidCredentialsError extends Error { constructor() { super(IDENTITY_ERROR); this.name = "PrismaInvalidCredentialsError"; } }
export class PrismaMfaRequiredError extends Error { constructor() { super("Multi-factor authentication is enabled. Enter an authenticator or recovery code."); this.name = "PrismaMfaRequiredError"; } }
export class PrismaMfaSetupRequiredError extends Error { constructor() { super("Multi-factor authentication must be enabled for this privileged account."); this.name = "PrismaMfaSetupRequiredError"; } }
export class PrismaMfaPolicyError extends Error { constructor() { super("Multi-factor authentication cannot be disabled while this account has privileged access."); this.name = "PrismaMfaPolicyError"; } }
export class PrismaDevelopmentRecoveryError extends Error { constructor(readonly code: "DEVELOPMENT_ONLY" | "DATABASE_TARGET_REJECTED" | "RECOVERY_TARGET_INVALID" | "RECOVERY_SCOPE_UNSAFE") { super(code); this.name = "PrismaDevelopmentRecoveryError"; } }
export class PrismaInvalidRecoveryTokenError extends Error { constructor() { super("The recovery link is invalid or has expired."); this.name = "PrismaInvalidRecoveryTokenError"; } }
export class PrismaIdentityUnavailableError extends Error { constructor() { super("Identity service unavailable."); this.name = "PrismaIdentityUnavailableError"; } }

type SessionTokens = { token: string; csrfToken: string; expiresAt: Date };
type LoginResult = { user: { id: string; email: string; displayName: string }; session: SessionTokens };

/** PostgreSQL-backed identity, session, recovery and MFA persistence. */
export class PrismaIdentityService {
  constructor(private readonly prisma: PrismaClient, private readonly config: AppConfig) {}

  async register(input: { email: string; displayName: string; password: string }): Promise<{ token: string; expiresAt: Date } | undefined> {
    const emailNormalized = input.email.trim().toLowerCase(); const passwordHash = await hashPassword(input.password);
    try {
      return await this.prisma.$transaction(async (tx) => {
        const user = await tx.user.create({
          data: { emailNormalized, displayName: input.displayName.trim(), status: "active", credential: { create: { passwordHash, passwordChangedAt: new Date(), mfaEnabled: false, recoveryCodeHashes: [] } } },
          select: { id: true },
        });
        const session = await createSession(tx, user.id, this.config.sessionIdleTimeoutSeconds, this.config.sessionAbsoluteTimeoutSeconds, this.config.mfaEncryptionKey);
        return { token: session.token, expiresAt: session.expiresAt };
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    } catch (error) {
      if (isPrismaCode(error, "P2002")) return undefined; // Preserve non-enumerating registration behavior.
      throw new PrismaIdentityUnavailableError();
    }
  }

  async login(input: { email: string; password: string; totpCode?: string; recoveryCode?: string }): Promise<LoginResult> {
    const emailNormalized = input.email.trim().toLowerCase();
    const user = await this.prisma.user.findUnique({ where: { emailNormalized }, include: { credential: true } }).catch(() => { throw new PrismaIdentityUnavailableError(); });
    const passwordHash = user?.credential?.passwordHash ?? await DUMMY_HASH;
    const validPassword = await verifyPassword(passwordHash, input.password);
    if (!user || user.status !== "active" || !user.credential || !validPassword) throw new PrismaInvalidCredentialsError();
    const credential = user.credential;
    if (!credential.mfaEnabled) {
      const now = new Date();
      const platformGrant = await this.prisma.platformGrant.findFirst({ where: { userId: user.id, roleKey: "PLATFORM_ADMIN", revokedAt: null, startsAt: { lte: now }, expiresAt: { gt: now } }, select: { id: true } }).catch(() => { throw new PrismaIdentityUnavailableError(); });
      if (platformGrant) throw new PrismaMfaSetupRequiredError();
    }
    if (credential.mfaEnabled && !input.totpCode && !input.recoveryCode) throw new PrismaMfaRequiredError();

    const now = new Date();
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

  async reauthenticateMfa(userId: string, sessionId: string, input: { totpCode?: string; recoveryCode?: string }): Promise<Date> {
    const now = new Date();
    const [credential, session] = await Promise.all([
      this.prisma.userCredential.findUnique({ where: { userId }, select: { mfaEnabled: true, totpSecretEncrypted: true, recoveryCodeHashes: true } }),
      this.prisma.authSession.findFirst({ where: { id: sessionId, userId, revokedAt: null, expiresAt: { gt: now }, absoluteExpiresAt: { gt: now } }, select: { id: true } }),
    ]).catch(() => { throw new PrismaIdentityUnavailableError(); });
    if (!session) throw new PrismaInvalidCredentialsError();
    if (!credential?.mfaEnabled) throw new PrismaMfaSetupRequiredError();

    let acceptedStep: number | undefined;
    let acceptedRecoveryHash: string | undefined;
    if (input.totpCode && credential.totpSecretEncrypted) {
      acceptedStep = validTotpStep(decryptTotpSecret(credential.totpSecretEncrypted, this.config.mfaEncryptionKey), input.totpCode);
    } else if (input.recoveryCode) {
      const hash = sha256(input.recoveryCode.toUpperCase());
      if (credential.recoveryCodeHashes.includes(hash)) acceptedRecoveryHash = hash;
    }
    if (acceptedStep === undefined && !acceptedRecoveryHash) throw new PrismaInvalidCredentialsError();

    await this.prisma.$transaction(async (tx) => {
      if (acceptedStep !== undefined) {
        const consumed = await tx.userCredential.updateMany({ where: { userId, mfaEnabled: true, OR: [{ lastTotpStep: null }, { lastTotpStep: { lt: BigInt(acceptedStep) } }] }, data: { lastTotpStep: BigInt(acceptedStep) } });
        if (consumed.count !== 1) throw new PrismaInvalidCredentialsError();
      }
      if (acceptedRecoveryHash) await consumeRecoveryHash(tx, userId, acceptedRecoveryHash);
      const verified = await tx.authSession.updateMany({ where: { id: sessionId, userId, revokedAt: null, expiresAt: { gt: now }, absoluteExpiresAt: { gt: now } }, data: { mfaVerifiedAt: now } });
      if (verified.count !== 1) throw new PrismaInvalidCredentialsError();
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }).catch((error: unknown) => {
      if (error instanceof PrismaInvalidCredentialsError) throw error;
      throw new PrismaIdentityUnavailableError();
    });
    return now;
  }

  async currentUser(userId: string) {
    const now = new Date();
    const [user, grant] = await Promise.all([
      this.prisma.user.findFirst({ where: { id: userId, status: "active" }, select: { id: true, emailNormalized: true, displayName: true, emailVerifiedAt: true, createdAt: true } }),
      this.prisma.platformGrant.findFirst({ where: { userId, roleKey: "PLATFORM_ADMIN", revokedAt: null, startsAt: { lte: now }, expiresAt: { gt: now } }, select: { permissions: true } }),
    ]).catch(() => { throw new PrismaIdentityUnavailableError(); });
    return user ? { id: user.id, email: user.emailNormalized, displayName: user.displayName, emailVerifiedAt: user.emailVerifiedAt, createdAt: user.createdAt, platformPermissions: grant?.permissions ?? [] } : undefined;
  }

  async updateDisplayName(userId: string, displayName: string) {
    const updated = await this.prisma.user.updateMany({
      where: { id: userId, status: "active" },
      data: { displayName: displayName.trim() },
    });
    if (updated.count !== 1) return undefined;
    return this.currentUser(userId);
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

  async mfaRequired(userId: string): Promise<boolean> {
    const now = new Date();
    const [grant, membership] = await Promise.all([
      this.prisma.platformGrant.findFirst({ where: { userId, roleKey: "PLATFORM_ADMIN", revokedAt: null, startsAt: { lte: now }, expiresAt: { gt: now } }, select: { id: true } }),
      this.prisma.organizationMembership.findFirst({
        where: { userId, status: "active", organization: { status: "active", kind: { not: "company" } }, roleBindings: { some: { role: "ORGANIZATION_ADMIN" } } },
        select: { id: true },
      }),
    ]).catch(() => { throw new PrismaIdentityUnavailableError(); });
    return Boolean(grant || membership);
  }

  async recoverLocalDemoAccountPasswords(input: readonly { email: string; password: string }[]): Promise<string[]> {
    assertLocalDemoRecoveryTarget(this.config.nodeEnv, this.config.databaseUrl);
    if (input.length !== LOCAL_DEMO_ACCOUNT_TARGETS.length || new Set(input.map(({ email }) => email)).size !== LOCAL_DEMO_ACCOUNT_TARGETS.length || new Set(input.map(({ password }) => password)).size !== LOCAL_DEMO_ACCOUNT_TARGETS.length || input.some(({ password }) => password.length < 32 || password.length > 128)) {
      throw new PrismaDevelopmentRecoveryError("RECOVERY_TARGET_INVALID");
    }
    const supplied = new Map(input.map(({ email, password }) => [email, password]));
    if (LOCAL_DEMO_ACCOUNT_TARGETS.some(({ email }) => !supplied.has(email)) || input.some(({ email }) => !LOCAL_DEMO_ACCOUNT_TARGETS.some((target) => target.email === email))) {
      throw new PrismaDevelopmentRecoveryError("RECOVERY_TARGET_INVALID");
    }

    const passwordHashes = new Map(await Promise.all(LOCAL_DEMO_ACCOUNT_TARGETS.map(async ({ email }) => [email, await hashPassword(supplied.get(email)!)] as const)));
    return this.prisma.$transaction(async (tx) => {
      const identity = await tx.$queryRaw<Array<{
        database: string; role: string; host: string | null; port: number | null;
        isSuperuser: boolean; canCreateDb: boolean; canCreateRole: boolean; canReplicate: boolean;
        canBypassRls: boolean; canConnect: boolean; canUsePublic: boolean;
      }>>`SELECT current_database() AS database, current_user AS role, host(inet_server_addr()) AS host, inet_server_port() AS port, r.rolsuper AS "isSuperuser", r.rolcreatedb AS "canCreateDb", r.rolcreaterole AS "canCreateRole", r.rolreplication AS "canReplicate", r.rolbypassrls AS "canBypassRls", has_database_privilege(current_user, current_database(), 'CONNECT') AS "canConnect", has_schema_privilege(current_user, 'public', 'USAGE') AS "canUsePublic" FROM pg_roles r WHERE r.rolname = current_user`;
      const database = identity[0];
      if (!database || database.database !== "learnsphere_identity_test" || database.role !== "learnsphere_test" || database.host !== "127.0.0.1" || String(database.port) !== "5433" || database.isSuperuser || database.canCreateDb || database.canCreateRole || database.canReplicate || database.canBypassRls || !database.canConnect || !database.canUsePublic) {
        throw new PrismaDevelopmentRecoveryError("DATABASE_TARGET_REJECTED");
      }

      const users = await tx.user.findMany({
        where: { emailNormalized: { in: LOCAL_DEMO_ACCOUNT_TARGETS.map(({ email }) => email) } },
        select: {
          id: true,
          emailNormalized: true,
          status: true,
          credential: { select: { id: true } },
          memberships: {
            where: { status: "active", organization: { status: "active" } },
            select: { organization: { select: { kind: true } }, roleBindings: { select: { role: true } } },
          },
        },
      });
      if (users.length !== LOCAL_DEMO_ACCOUNT_TARGETS.length) throw new PrismaDevelopmentRecoveryError("RECOVERY_TARGET_INVALID");
      const byEmail = new Map(users.map((user) => [user.emailNormalized, user]));
      for (const target of LOCAL_DEMO_ACCOUNT_TARGETS) {
        const user = byEmail.get(target.email);
        const correctlyScoped = user?.memberships.some((membership) => membership.organization.kind === "institution" && membership.roleBindings.some(({ role }) => role === target.role));
        if (!user || user.status !== "active" || !user.credential || !correctlyScoped) throw new PrismaDevelopmentRecoveryError("RECOVERY_SCOPE_UNSAFE");
      }

      const changedAt = new Date();
      for (const { email } of LOCAL_DEMO_ACCOUNT_TARGETS) {
        const user = byEmail.get(email)!;
        const updated = await tx.userCredential.updateMany({
          where: { id: user.credential!.id, userId: user.id },
          data: { passwordHash: passwordHashes.get(email)!, passwordChangedAt: changedAt },
        });
        if (updated.count !== 1) throw new PrismaDevelopmentRecoveryError("RECOVERY_SCOPE_UNSAFE");
      }
      return LOCAL_DEMO_ACCOUNT_TARGETS.map(({ email }) => email);
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  }

  async recoverLocalOrganizationAdminAccess(input: { newPassword: string; requestId: string }): Promise<{ userId: string; organizationId: string; roles: string[]; sessionsRevoked: number; mfaReset: boolean }> {
    if (this.config.nodeEnv !== "development") throw new PrismaDevelopmentRecoveryError("DEVELOPMENT_ONLY");
    if (input.newPassword.length < 12 || input.newPassword.length > 128) throw new PrismaDevelopmentRecoveryError("RECOVERY_TARGET_INVALID");
    let configured: URL;
    try { configured = new URL(this.config.databaseUrl); } catch { throw new PrismaDevelopmentRecoveryError("DATABASE_TARGET_REJECTED"); }
    const schemaValues = configured.searchParams.getAll("schema");
    const hasUnsupportedQuery = [...configured.searchParams].some(([key, value]) => key !== "schema" || value !== "public");
    if (configured.protocol !== "postgresql:" || configured.hostname !== "127.0.0.1" || configured.port !== "5433" || configured.pathname !== "/learnsphere_identity_test" || decodeURIComponent(configured.username) !== "learnsphere_test" || hasUnsupportedQuery || schemaValues.length > 1) {
      throw new PrismaDevelopmentRecoveryError("DATABASE_TARGET_REJECTED");
    }
    const identity = await this.prisma.$queryRaw<Array<{ database: string; role: string; host: string; port: number; serverVersion: string; isSuperuser: boolean; canCreateDb: boolean; canCreateRole: boolean; canReplicate: boolean; canBypassRls: boolean }>>`SELECT current_database() AS database, current_user AS role, host(inet_server_addr()) AS host, inet_server_port() AS port, current_setting('server_version') AS "serverVersion", role.rolsuper AS "isSuperuser", role.rolcreatedb AS "canCreateDb", role.rolcreaterole AS "canCreateRole", role.rolreplication AS "canReplicate", role.rolbypassrls AS "canBypassRls" FROM pg_roles role WHERE role.rolname = current_user`;
    if (identity[0]?.database !== "learnsphere_identity_test" || identity[0]?.role !== "learnsphere_test" || identity[0]?.host !== "127.0.0.1" || String(identity[0]?.port) !== "5433" || !identity[0]?.serverVersion.startsWith("18.6") || identity[0]?.isSuperuser || identity[0]?.canCreateDb || identity[0]?.canCreateRole || identity[0]?.canReplicate || identity[0]?.canBypassRls) {
      throw new PrismaDevelopmentRecoveryError("DATABASE_TARGET_REJECTED");
    }
    const passwordHash = await hashPassword(input.newPassword);
    return this.prisma.$transaction(async (tx) => {
      const organization = await tx.organization.findFirst({ where: { id: LOCAL_WALKTHROUGH_ADMIN.organizationId, name: LOCAL_WALKTHROUGH_ADMIN.organizationName, status: "active", kind: { not: "company" } }, select: { id: true, name: true } });
      const user = await tx.user.findFirst({ where: { id: LOCAL_WALKTHROUGH_ADMIN.userId, emailNormalized: LOCAL_WALKTHROUGH_ADMIN.email }, include: { credential: true } });
      if (!organization || !user || user.status !== "active" || !user.credential) throw new PrismaDevelopmentRecoveryError("RECOVERY_TARGET_INVALID");
      const [memberships, platformGrant] = await Promise.all([
        tx.organizationMembership.findMany({ where: { userId: user.id, status: "active", organization: { status: "active" } }, include: { organization: { select: { id: true, name: true, kind: true } }, roleBindings: { select: { role: true } } } }),
        tx.platformGrant.findFirst({ where: { userId: user.id, roleKey: "PLATFORM_ADMIN", revokedAt: null, startsAt: { lte: new Date() }, expiresAt: { gt: new Date() } }, select: { id: true } }),
      ]);
      const target = memberships.find((membership) => membership.organization.id === organization.id && membership.organization.name === LOCAL_WALKTHROUGH_ADMIN.organizationName);
      const adminMemberships = memberships.filter((membership) => membership.organization.kind !== "company" && membership.roleBindings.some(({ role }) => role === "ORGANIZATION_ADMIN"));
      const roles = target?.roleBindings.map(({ role }) => role) ?? [];
      if (!target || target.organization.kind === "company" || !roles.includes("ORGANIZATION_ADMIN")) throw new PrismaDevelopmentRecoveryError("RECOVERY_TARGET_INVALID");
      if (platformGrant || adminMemberships.length !== 1 || adminMemberships[0]?.id !== target.id) throw new PrismaDevelopmentRecoveryError("RECOVERY_SCOPE_UNSAFE");

      const changed = await tx.userCredential.updateMany({
        where: { id: user.credential.id, userId: user.id, passwordHash: user.credential.passwordHash, mfaEnabled: user.credential.mfaEnabled, totpSecretEncrypted: user.credential.totpSecretEncrypted, pendingTotpSecretEncrypted: user.credential.pendingTotpSecretEncrypted, pendingTotpSessionId: user.credential.pendingTotpSessionId, pendingTotpExpiresAt: user.credential.pendingTotpExpiresAt, recoveryCodeHashes: { equals: user.credential.recoveryCodeHashes }, lastTotpStep: user.credential.lastTotpStep },
        data: { passwordHash, passwordChangedAt: new Date(), mfaEnabled: false, totpSecretEncrypted: null, pendingTotpSecretEncrypted: null, pendingTotpSessionId: null, pendingTotpExpiresAt: null, recoveryCodeHashes: [], lastTotpStep: null },
      });
      if (changed.count !== 1) throw new PrismaDevelopmentRecoveryError("RECOVERY_TARGET_INVALID");
      const sessions = await tx.authSession.updateMany({ where: { userId: user.id, revokedAt: null }, data: { revokedAt: new Date() } });
      await tx.auditEvent.create({ data: { tenantId: organization.id, actorId: null, action: "organization.admin.local_access_recovered", resourceType: "user", resourceId: user.id, requestId: input.requestId, metadata: { method: "development-only local recovery", mfaReset: true, sessionsRevoked: sessions.count } } });
      return { userId: user.id, organizationId: organization.id, roles, sessionsRevoked: sessions.count, mfaReset: true };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  }

  async disableTotp(userId: string, input: { password: string; totpCode?: string; recoveryCode?: string }): Promise<void> {
    if (Boolean(input.totpCode) === Boolean(input.recoveryCode)) throw new PrismaInvalidCredentialsError();
    const user = await this.prisma.user.findFirst({ where: { id: userId, status: "active" }, include: { credential: true } }).catch(() => { throw new PrismaIdentityUnavailableError(); });
    if (!user?.credential || !(await verifyPassword(user.credential.passwordHash, input.password))) throw new PrismaInvalidCredentialsError();
    const credential = user.credential;
    if (!credential.mfaEnabled || !credential.totpSecretEncrypted) throw new PrismaInvalidCredentialsError();

    const acceptedStep = input.totpCode
      ? validTotpStep(decryptTotpSecret(credential.totpSecretEncrypted, this.config.mfaEncryptionKey), input.totpCode)
      : undefined;
    const acceptedRecoveryHash = input.recoveryCode ? sha256(input.recoveryCode.toUpperCase()) : undefined;
    if ((input.totpCode && acceptedStep === undefined) || (input.recoveryCode && !credential.recoveryCodeHashes.includes(acceptedRecoveryHash!))) {
      throw new PrismaInvalidCredentialsError();
    }

    await this.prisma.$transaction(async (tx) => {
      const now = new Date();
      const [grant, privilegedMembership] = await Promise.all([
        tx.platformGrant.findFirst({ where: { userId, roleKey: "PLATFORM_ADMIN", revokedAt: null, startsAt: { lte: now }, expiresAt: { gt: now } }, select: { id: true } }),
        tx.organizationMembership.findFirst({
          where: { userId, status: "active", organization: { status: "active", kind: { not: "company" } }, roleBindings: { some: { role: "ORGANIZATION_ADMIN" } } },
          select: { id: true },
        }),
      ]);
      if (grant || privilegedMembership) throw new PrismaMfaPolicyError();
      const consumed = await tx.userCredential.updateMany({
        where: {
          userId,
          mfaEnabled: true,
          totpSecretEncrypted: credential.totpSecretEncrypted,
          ...(acceptedStep !== undefined
            ? { OR: [{ lastTotpStep: null }, { lastTotpStep: { lt: BigInt(acceptedStep) } }] }
            : { recoveryCodeHashes: { has: acceptedRecoveryHash! } }),
        },
        data: { mfaEnabled: false, totpSecretEncrypted: null, recoveryCodeHashes: [], lastTotpStep: null, pendingTotpSecretEncrypted: null, pendingTotpSessionId: null, pendingTotpExpiresAt: null },
      });
      if (consumed.count !== 1) throw new PrismaInvalidCredentialsError();
      await tx.authSession.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: now } });
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }).catch((error: unknown) => {
      if (error instanceof PrismaInvalidCredentialsError || error instanceof PrismaMfaPolicyError) throw error;
      throw new PrismaIdentityUnavailableError();
    });
  }
}

export function assertLocalDemoRecoveryTarget(nodeEnv: string, databaseUrl: string): void {
  if (nodeEnv !== "development") throw new PrismaDevelopmentRecoveryError("DEVELOPMENT_ONLY");
  try {
    const configured = new URL(databaseUrl);
    const schemaValues = configured.searchParams.getAll("schema");
    const unsupportedQuery = [...configured.searchParams].some(([key, value]) => key !== "schema" || value !== "public");
    if (configured.protocol !== "postgresql:" || configured.hostname !== "127.0.0.1" || configured.port !== "5433" || configured.pathname !== "/learnsphere_identity_test" || decodeURIComponent(configured.username) !== "learnsphere_test" || unsupportedQuery || schemaValues.length > 1 || configured.hash) {
      throw new PrismaDevelopmentRecoveryError("DATABASE_TARGET_REJECTED");
    }
  } catch (error) {
    if (error instanceof PrismaDevelopmentRecoveryError) throw error;
    throw new PrismaDevelopmentRecoveryError("DATABASE_TARGET_REJECTED");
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
