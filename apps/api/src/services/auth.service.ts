import { randomBytes } from "node:crypto";
import mongoose, { Types } from "mongoose";
import { AuthSessionModel } from "../models/auth-session.model.js";
import { PasswordResetTokenModel } from "../models/password-reset-token.model.js";
import { UserCredentialModel } from "../models/user-credential.model.js";
import { PlatformGrantModel } from "../models/platform-grant.model.js";
import { activePlatformGrantFilter } from "./platform-authorization.service.js";
import { findActivePlatformGrant } from "./platform-authorization.service.js";
import { UserModel } from "../models/user.model.js";
import type { AppConfig } from "../config/env.js";
import { warnEmailProviderUnconfigured, type EmailProvider } from "./email.service.js";
import { consumeRecoveryCode, createRecoveryCodes, decryptTotpSecret, encryptTotpSecret, generateTotpSecret, validTotpStep } from "./mfa.service.js";
import { hashPassword, verifyPassword } from "./password.service.js";
import { createSession, sha256 } from "./session.service.js";

const DUMMY_HASH = hashPassword(randomBytes(32).toString("hex"));
const PASSWORD_RESET_TTL_MINUTES = 30;
export class InvalidCredentialsError extends Error {}
export class InvalidRecoveryTokenError extends Error {}

export async function register(input: { email: string; displayName: string; password: string }): Promise<void> {
  const emailNormalized = input.email.trim().toLowerCase();
  const passwordHash = await hashPassword(input.password);
  try {
    await mongoose.connection.transaction(async (transaction) => {
      const [user] = await UserModel.create([{ emailNormalized, displayName: input.displayName.trim(), status: "active" }], { session: transaction });
      if (!user) throw new Error("Registration transaction did not create a user.");
      await UserCredentialModel.create([{ userId: user._id, passwordHash, passwordChangedAt: new Date(), mfaEnabled: false, recoveryCodeHashes: [] }], { session: transaction });
    });
  } catch (error) {
    if (isDuplicateKey(error)) return;
    throw error;
  }
}

export async function login(input: { email: string; password: string; totpCode?: string; recoveryCode?: string }, config: AppConfig) {
  const emailNormalized = input.email.trim().toLowerCase();
  const user = await UserModel.findOne({ emailNormalized }).select("_id emailNormalized displayName status").lean();
  const credential = user ? await UserCredentialModel.findOne({ userId: user._id }).select("+passwordHash +totpSecretEncrypted +recoveryCodeHashes mfaEnabled").lean() : null;
  const hash = credential?.passwordHash ?? await DUMMY_HASH;
  const passwordIsValid = await verifyPassword(hash, input.password);
  if (!user || user.status !== "active" || !credential || !passwordIsValid) throw new InvalidCredentialsError();

  const requiresMfa = Boolean(await findActivePlatformGrant(user._id.toString(), new Date()));
  if (requiresMfa && !credential.mfaEnabled) throw new InvalidCredentialsError();
  let mfaVerified = false;
  if (credential.mfaEnabled) {
    if (input.totpCode && credential.totpSecretEncrypted) {
      const secret = decryptTotpSecret(credential.totpSecretEncrypted, config.mfaEncryptionKey);
      const step = validTotpStep(secret, input.totpCode);
      if (step !== undefined) {
        const consumed = await UserCredentialModel.updateOne({ userId: user._id, mfaEnabled: true, $or: [{ lastTotpStep: { $exists: false } }, { lastTotpStep: { $lt: step } }] }, { $set: { lastTotpStep: step } });
        mfaVerified = consumed.modifiedCount === 1;
      }
    } else if (input.recoveryCode) {
      mfaVerified = await consumeRecoveryCode(user._id.toString(), input.recoveryCode);
    }
    if (!mfaVerified) throw new InvalidCredentialsError();
  }
  const session = await createSession(user._id, config.sessionIdleTimeoutSeconds, config.sessionAbsoluteTimeoutSeconds, config.mfaEncryptionKey, mfaVerified);
  return { user: { id: user._id.toString(), email: user.emailNormalized, displayName: user.displayName }, session };
}

export async function beginTotpSetup(userId: string, sessionId: string, key: Buffer, mfaVerifiedRecently = false): Promise<{ secret: string; otpauthUri: string }> {
  const current = await UserCredentialModel.findOne({ userId: new Types.ObjectId(userId) }).select("mfaEnabled").lean();
  if (!current || (current.mfaEnabled && !mfaVerifiedRecently)) throw new InvalidCredentialsError();
  const secret = generateTotpSecret();
  const encrypted = encryptTotpSecret(secret, key);
  const result = await UserCredentialModel.updateOne({ userId: new Types.ObjectId(userId), mfaEnabled: current.mfaEnabled }, { $set: {
    pendingTotpSecretEncrypted: encrypted,
    pendingTotpSessionId: new Types.ObjectId(sessionId),
    pendingTotpExpiresAt: new Date(Date.now() + 10 * 60 * 1000),
  } });
  if (result.matchedCount !== 1) throw new InvalidCredentialsError();
  const user = await UserModel.findById(userId).select("emailNormalized").lean();
  return { secret, otpauthUri: `otpauth://totp/LearnSphere:${encodeURIComponent(user?.emailNormalized ?? "account")}?secret=${secret}&issuer=LearnSphere&algorithm=SHA1&digits=6&period=30` };
}

export async function confirmTotpSetup(userId: string, sessionId: string, code: string, key: Buffer): Promise<string[]> {
  const setupQuery = { userId: new Types.ObjectId(userId), pendingTotpSessionId: new Types.ObjectId(sessionId), pendingTotpExpiresAt: { $gt: new Date() } };
  const credential = await UserCredentialModel.findOne(setupQuery).select("+pendingTotpSecretEncrypted +pendingTotpSessionId +pendingTotpExpiresAt");
  if (!credential?.pendingTotpSecretEncrypted) throw new InvalidCredentialsError();
  const secret = decryptTotpSecret(credential.pendingTotpSecretEncrypted, key);
  const step = validTotpStep(secret, code);
  if (step === undefined) throw new InvalidCredentialsError();
  const codes = createRecoveryCodes();
  await mongoose.connection.transaction(async (transaction) => {
    const result = await UserCredentialModel.updateOne({ _id: credential._id, mfaEnabled: credential.mfaEnabled, pendingTotpSecretEncrypted: credential.pendingTotpSecretEncrypted, pendingTotpSessionId: new Types.ObjectId(sessionId), pendingTotpExpiresAt: { $gt: new Date() } }, {
      $set: { totpSecretEncrypted: encryptTotpSecret(secret, key), mfaEnabled: true, recoveryCodeHashes: codes.map((value) => sha256(value)), lastTotpStep: step },
      $unset: { pendingTotpSecretEncrypted: 1, pendingTotpSessionId: 1, pendingTotpExpiresAt: 1 },
    }, { session: transaction });
    if (result.modifiedCount !== 1) throw new InvalidCredentialsError();
    await AuthSessionModel.updateMany({ userId: new Types.ObjectId(userId), revokedAt: null }, { $set: { revokedAt: new Date() } }, { session: transaction });
  });
  return codes;
}

export async function getCurrentUser(userId: string) {
  const now = new Date();
  const [user, grant] = await Promise.all([
    UserModel.findOne({ _id: new Types.ObjectId(userId), status: "active" }).select("emailNormalized displayName emailVerifiedAt createdAt").lean(),
    PlatformGrantModel.findOne(activePlatformGrantFilter(userId, now)).select("permissions").lean(),
  ]);
  if (!user) return undefined;
  return {
    id: user._id.toString(),
    email: user.emailNormalized,
    displayName: user.displayName,
    emailVerifiedAt: user.emailVerifiedAt ?? null,
    createdAt: user.createdAt,
    platformPermissions: grant?.permissions ?? [],
  };
}

export async function requestPasswordRecovery(
  email: string,
  config: Pick<AppConfig, "webOrigin">,
  emailProvider: EmailProvider,
): Promise<void> {
  if (!emailProvider.isConfigured) {
    warnEmailProviderUnconfigured();
    return;
  }
  const emailNormalized = email.trim().toLowerCase();
  const user = await UserModel.findOne({ emailNormalized, status: "active" }).select("_id emailNormalized").lean();
  if (!user) return;

  const rawToken = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + PASSWORD_RESET_TTL_MINUTES * 60 * 1000);
  await PasswordResetTokenModel.create({
    userId: user._id,
    tokenHash: sha256(rawToken),
    expiresAt,
  });

  const resetUrl = `${config.webOrigin}/reset-password?token=${encodeURIComponent(rawToken)}`;
  try {
    await emailProvider.sendPasswordResetEmail({
      to: user.emailNormalized,
      resetUrl,
      expiresInMinutes: PASSWORD_RESET_TTL_MINUTES,
    });
  } catch (error) {
    const code = error instanceof Error ? error.name : "EMAIL_DELIVERY_FAILED";
    console.error(JSON.stringify({ level: "error", event: "auth.recovery_email_failed", code }));
  }
}

export async function resetPasswordWithToken(rawToken: string, newPassword: string): Promise<void> {
  const tokenHash = sha256(rawToken.trim());
  const now = new Date();
  const passwordHash = await hashPassword(newPassword);

  await mongoose.connection.transaction(async (transaction) => {
    const tokenDoc = await PasswordResetTokenModel.findOneAndUpdate(
      { tokenHash, usedAt: null, expiresAt: { $gt: now } },
      { $set: { usedAt: now } },
      { new: true, session: transaction },
    );
    if (!tokenDoc) throw new InvalidRecoveryTokenError();

    const credentialResult = await UserCredentialModel.updateOne(
      { userId: tokenDoc.userId },
      { $set: { passwordHash } },
      { session: transaction },
    );
    if (credentialResult.matchedCount !== 1) throw new InvalidRecoveryTokenError();

    await PasswordResetTokenModel.updateMany(
      { userId: tokenDoc.userId, usedAt: null },
      { $set: { usedAt: now } },
      { session: transaction },
    );
    await AuthSessionModel.updateMany(
      { userId: tokenDoc.userId, revokedAt: null },
      { $set: { revokedAt: now } },
      { session: transaction },
    );
  });
}

function isDuplicateKey(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === 11000;
}
