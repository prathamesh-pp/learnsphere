import type { NextFunction, Request, Response } from "express";
import { createEmailProvider } from "../services/email.service.js";
import { prismaServices } from "../services/prisma-runtime.js";
import { PrismaInvalidCredentialsError, PrismaInvalidRecoveryTokenError, PrismaMfaPolicyError, PrismaMfaRequiredError, PrismaMfaSetupRequiredError } from "../services/prisma-identity.service.js";
import { deriveCsrfToken, sha256 } from "../security/auth-crypto.js";
import { clearSessionCookie, parseSessionToken, setSessionCookie } from "../middleware/auth.middleware.js";
import type { AppConfig } from "../config/env.js";

export function createAuthController(config: AppConfig, emailProvider = createEmailProvider(config), identity = prismaServices(config).identity) {
  return {
    register: async (request: Request, response: Response, next: NextFunction) => {
      try {
        const session = await identity.register(request.body);
        if (session) setSessionCookie(response, config, session.token, session.expiresAt);
        response.status(202).json({ data: { message: "If the address is eligible, registration has been accepted." } });
      } catch (error) { next(error); }
    },
    login: async (request: Request, response: Response, next: NextFunction) => {
      try { const result = await identity.login(request.body); setSessionCookie(response, config, result.session.token, result.session.expiresAt); response.status(200).json({ data: { user: result.user } }); }
      catch (error) { if (error instanceof PrismaMfaRequiredError) { response.status(401).json({ error: { code: "MFA_REQUIRED", message: error.message } }); return; } if (error instanceof PrismaMfaSetupRequiredError) { response.status(403).json({ error: { code: "MFA_SETUP_REQUIRED", message: "Multi-factor authentication must be enabled for this privileged account. Contact your administrator." } }); return; } if (error instanceof PrismaInvalidCredentialsError) { response.status(401).json({ error: { code: "INVALID_CREDENTIALS", message: "Email or password is incorrect." } }); return; } next(error); }
    },
    logout: async (request: Request, response: Response) => { const token = parseSessionToken(request, config); if (token) await identity.revoke(token); clearSessionCookie(response, config); response.status(204).end(); },
    rotate: async (request: Request, response: Response) => {
      const token = parseSessionToken(request, config); if (!token || !request.authContext) { clearSessionCookie(response, config); response.status(401).end(); return; }
      const session = await identity.rotate(token, request.authContext.userId); if (!session) { clearSessionCookie(response, config); response.status(401).end(); return; }
      setSessionCookie(response, config, session.token, session.expiresAt); response.status(204).end();
    },
    currentUser: async (request: Request, response: Response) => { const user = await identity.currentUser(request.authContext!.userId); if (!user) { response.status(401).json({ error: { code: "UNAUTHENTICATED", message: "Authentication is required." } }); return; } response.status(200).json({ data: { user } }); },
    updateCurrentUser: async (request: Request, response: Response, next: NextFunction) => { try { const user = await identity.updateDisplayName(request.authContext!.userId, request.body.displayName); if (!user) { response.status(401).json({ error: { code: "UNAUTHENTICATED", message: "Authentication is required." } }); return; } response.status(200).json({ data: { user } }); } catch (error) { next(error); } },
    csrf: async (request: Request, response: Response, next: NextFunction) => {
      try { const token = parseSessionToken(request, config); if (!token) { response.status(401).json({ error: { code: "UNAUTHENTICATED", message: "Authentication is required." } }); return; } const csrfToken = deriveCsrfToken(token, config.mfaEncryptionKey); if (sha256(csrfToken) !== request.authContext!.csrfTokenHash) { response.status(401).json({ error: { code: "UNAUTHENTICATED", message: "Authentication is required." } }); return; } response.status(200).json({ data: { csrfToken } }); } catch (error) { next(error); }
    },
    recoveryInitiation: async (request: Request, response: Response, next: NextFunction) => { try { await identity.requestPasswordRecovery(request.body.email, emailProvider); response.status(202).json({ data: { message: "If an account exists for that email, recovery instructions have been sent." } }); } catch (error) { next(error); } },
    recoveryConfirm: async (request: Request, response: Response, next: NextFunction) => { try { await identity.resetPasswordWithToken(request.body.token, request.body.password); clearSessionCookie(response, config); response.status(200).json({ data: { reset: true } }); } catch (error) { if (error instanceof PrismaInvalidRecoveryTokenError) { response.status(400).json({ error: { code: "RECOVERY_TOKEN_INVALID", message: "The recovery link is invalid or has expired." } }); return; } next(error); } },
    beginMfa: async (request: Request, response: Response, next: NextFunction) => { try { const at = request.authContext!.mfaVerifiedAt?.getTime() ?? 0; const recent = request.authContext!.mfaVerified && Date.now() - at <= config.platformAdminSensitiveMfaMaxAgeSeconds * 1000; response.status(200).json({ data: await identity.beginTotpSetup(request.authContext!.userId, request.authContext!.sessionId, recent) }); } catch (error) { if (error instanceof PrismaInvalidCredentialsError) { response.status(403).json({ error: { code: "MFA_REAUTH_REQUIRED", message: "Recent MFA verification is required to change the MFA factor." } }); return; } next(error); } },
    confirmMfa: async (request: Request, response: Response, next: NextFunction) => { try { const codes = await identity.confirmTotpSetup(request.authContext!.userId, request.authContext!.sessionId, request.body.code); clearSessionCookie(response, config); response.status(200).json({ data: { enabled: true, recoveryCodes: codes } }); } catch (error) { if (error instanceof PrismaInvalidCredentialsError) { response.status(400).json({ error: { code: "MFA_SETUP_INVALID", message: "The MFA setup could not be confirmed." } }); return; } next(error); } },
    mfaStatus: async (request: Request, response: Response, next: NextFunction) => { try { const userId = request.authContext!.userId; response.status(200).json({ data: { enabled: await identity.mfaEnabled(userId), required: await identity.mfaRequired(userId) } }); } catch (error) { next(error); } },
    reauthenticateMfa: async (request: Request, response: Response, next: NextFunction) => {
      try {
        const verifiedAt = await identity.reauthenticateMfa(request.authContext!.userId, request.authContext!.sessionId, request.body);
        response.status(200).json({ data: { verified: true, verifiedAt } });
      } catch (error) {
        if (error instanceof PrismaInvalidCredentialsError) { response.status(403).json({ error: { code: "MFA_VERIFICATION_FAILED", message: "That authenticator or recovery code is invalid, expired, or already used. Try a current code." } }); return; }
        if (error instanceof PrismaMfaSetupRequiredError) { response.status(403).json({ error: { code: "MFA_SETUP_REQUIRED", message: "Set up an authenticator in Security Settings before continuing." } }); return; }
        next(error);
      }
    },
    disableMfa: async (request: Request, response: Response, next: NextFunction) => {
      try { await identity.disableTotp(request.authContext!.userId, request.body); clearSessionCookie(response, config); response.status(200).json({ data: { enabled: false, sessionsRevoked: true } }); }
      catch (error) {
        if (error instanceof PrismaInvalidCredentialsError) { response.status(401).json({ error: { code: "MFA_VERIFICATION_FAILED", message: "Password or verification code is incorrect." } }); return; }
        if (error instanceof PrismaMfaPolicyError) { response.status(403).json({ error: { code: "MFA_REQUIRED_FOR_PRIVILEGED_ACCOUNT", message: error.message } }); return; }
        next(error);
      }
    },
  };
}
