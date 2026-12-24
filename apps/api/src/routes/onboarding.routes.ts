import { Router } from "express";
import type { AppConfig } from "../config/env.js";
import { onboardingController } from "../controllers/onboarding.controller.js";
import { requirePlatformAdmin } from "../middleware/auth.middleware.js";
import { validateBody } from "../middleware/validate.middleware.js";
import { onboardingDecisionSchema, onboardingSubmitSchema } from "../validators/auth.validators.js";
import { createAuthenticatedRouter } from "./authenticated.router.js";

export function createOnboardingRouter(config: AppConfig): Router {
  const router = createAuthenticatedRouter(config);
  router.get("/onboarding/requests", onboardingController.mine);
  router.post("/onboarding/requests", validateBody(onboardingSubmitSchema), onboardingController.submit);
  router.get("/admin/onboarding/requests", ...requirePlatformAdmin(config, { permission: "onboarding.review" }), onboardingController.reviewQueue);
  router.patch("/admin/onboarding/requests/:requestId", ...requirePlatformAdmin(config, { permission: "onboarding.review", sensitive: true }), validateBody(onboardingDecisionSchema), onboardingController.review);
  return router;
}
