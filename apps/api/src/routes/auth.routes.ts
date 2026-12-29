import { Router } from "express";
import type { AppConfig } from "../config/env.js";
import { createAuthController } from "../controllers/auth.controller.js";
import { createAuthRateLimiter } from "../middleware/auth-rate-limit.middleware.js";
import { createAuthenticatedRouter } from "./authenticated.router.js";
import { loginSchema, mfaReauthenticateSchema, recoveryInitiationSchema, recoveryResetSchema, registrationSchema, totpDisableSchema, totpVerifySchema, updateProfileSchema } from "../validators/auth.validators.js";
import { validateBody } from "../middleware/validate.middleware.js";
import type { PrismaIdentityService } from "../services/prisma-identity.service.js";
import { getPrismaClient } from "../config/prisma-client.js";
import { PrismaRateLimitStore } from "../middleware/prisma-rate-limit.store.js";
import { ProcessLocalRateLimitStore } from "../middleware/auth-rate-limit.middleware.js";

export function createAuthRouter(config: AppConfig, identity?: PrismaIdentityService): Router {
  const router = Router();
  const controller = identity ? createAuthController(config, undefined, identity) : createAuthController(config);
  const store = config.nodeEnv === "test" ? new ProcessLocalRateLimitStore() : new PrismaRateLimitStore(getPrismaClient(config.databaseUrl));
  const registrationLimiter = createAuthRateLimiter(3, 60 * 60 * 1000, store);
  const loginLimiter = createAuthRateLimiter(10, 15 * 60 * 1000, store);
  const recoveryLimiter = createAuthRateLimiter(3, 60 * 60 * 1000, store);
  const mfaLimiter = createAuthRateLimiter(5, 15 * 60 * 1000, store);
  const authenticated = createAuthenticatedRouter(config);

  router.post("/register", registrationLimiter, validateBody(registrationSchema), controller.register);
  router.post("/login", loginLimiter, validateBody(loginSchema), controller.login);
  router.post("/recovery", recoveryLimiter, validateBody(recoveryInitiationSchema), controller.recoveryInitiation);
  router.post("/recovery/confirm", recoveryLimiter, validateBody(recoveryResetSchema), controller.recoveryConfirm);
  authenticated.get("/csrf", controller.csrf);
  authenticated.get("/me", controller.currentUser);
  authenticated.patch("/me", validateBody(updateProfileSchema), controller.updateCurrentUser);
  authenticated.post("/logout", controller.logout);
  authenticated.post("/session/rotate", controller.rotate);
  authenticated.get("/mfa/totp", controller.mfaStatus);
  authenticated.post("/mfa/reauthenticate", mfaLimiter, validateBody(mfaReauthenticateSchema), controller.reauthenticateMfa);
  authenticated.post("/mfa/totp/setup", mfaLimiter, controller.beginMfa);
  authenticated.post("/mfa/totp/confirm", mfaLimiter, validateBody(totpVerifySchema), controller.confirmMfa);
  authenticated.post("/mfa/totp/disable", mfaLimiter, validateBody(totpDisableSchema), controller.disableMfa);
  router.use(authenticated);
  return router;
}
