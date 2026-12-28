import { Router } from "express";
import type { AppConfig } from "../config/env.js";
import { subscriptionController as c } from "../controllers/subscription.controller.js";
import { requireOrganizationPermission } from "../middleware/organization-authorization.middleware.js";
import { requirePlatformAdmin } from "../middleware/auth.middleware.js";
import { validateBody } from "../middleware/validate.middleware.js";
import { assignSubscriptionSchema, planSchema, subscriptionStatusSchema } from "../validators/subscription.validators.js";
import { createAuthenticatedRouter } from "./authenticated.router.js";
export function createSubscriptionRouter(config: AppConfig) {
  const router: Router = createAuthenticatedRouter(config);
  router.get("/organizations/:organizationId/subscription", requireOrganizationPermission("organization.read", config), c.organizationOverview);
  const read = requirePlatformAdmin(config, { permission: "users.manage" });
  const sensitive = requirePlatformAdmin(config, { permission: "users.manage", sensitive: true });
  router.get("/admin/plans", ...read, c.plans);
  router.post("/admin/plans", ...sensitive, validateBody(planSchema), c.createPlan);
  router.patch("/admin/plans/:planId", ...sensitive, validateBody(planSchema), c.updatePlan);
  router.get("/admin/subscriptions", ...read, c.subscriptions);
  router.post("/admin/subscriptions", ...sensitive, validateBody(assignSubscriptionSchema), c.assign);
  router.patch("/admin/subscriptions/:subscriptionId/status", ...sensitive, validateBody(subscriptionStatusSchema), c.updateStatus);
  return router;
}
