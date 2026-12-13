import { UserCredentialModel } from "../models/user-credential.model.js";
import { sha256 } from "../security/auth-crypto.js";
export { encryptTotpSecret, decryptTotpSecret, generateTotpSecret, createTotp, validTotpStep, verifyTotp, createRecoveryCodes } from "../security/mfa-crypto.js";

export async function consumeRecoveryCode(userId: string, code: string): Promise<boolean> {
  const codeHash = sha256(code.toUpperCase());
  const result = await UserCredentialModel.updateOne({ userId, mfaEnabled: true, recoveryCodeHashes: codeHash }, { $pull: { recoveryCodeHashes: codeHash } });
  return result.modifiedCount === 1;
}
