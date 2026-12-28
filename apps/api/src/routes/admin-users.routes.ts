import { Router } from "express";
import type { AppConfig } from "../config/env.js";
import { createAdminUsersController } from "../controllers/admin-users.controller.js";
import { createAuthRateLimiter } from "../middleware/auth-rate-limit.middleware.js";
import { requirePlatformAdmin } from "../middleware/auth.middleware.js";
import { validateBody } from "../middleware/validate.middleware.js";
import {
  acceptInviteWithPasswordSchema,
  adminCreateOrganizationSchema,
  adminInviteSchema,
  adminUserStatusSchema,
  adminOrganizationStatusSchema,
} from "../validators/auth.validators.js";
import { createAuthenticatedRouter } from "./authenticated.router.js";
import { getPrismaClient } from "../config/prisma-client.js";
import { PrismaRateLimitStore } from "../middleware/prisma-rate-limit.store.js";
import { ProcessLocalRateLimitStore } from "../middleware/auth-rate-limit.middleware.js";

export function createPublicInvitationRouter(config: AppConfig): Router {
  const router = Router();
  const c = createAdminUsersController(config);
  const store = config.nodeEnv === "test" ? new ProcessLocalRateLimitStore() : new PrismaRateLimitStore(getPrismaClient(config.databaseUrl));
  const limiter = createAuthRateLimiter(15, 15 * 60 * 1000, store);
  router.get("/auth/invitations/preview", limiter, c.previewInvitation);
  router.post("/auth/invitations/accept", limiter, validateBody(acceptInviteWithPasswordSchema), c.acceptInvitationWithPassword);
  return router;
}

export function createAdminUsersRouter(config: AppConfig): Router {
  const router = createAuthenticatedRouter(config);
  const c = createAdminUsersController(config);
  const guard = requirePlatformAdmin(config, { permission: "users.manage" });
  const sensitiveGuard = requirePlatformAdmin(config, { permission: "users.manage", sensitive: true });

  router.get("/admin/overview", ...guard, c.overview);
  router.get("/admin/users", ...guard, c.listUsers);
  router.patch("/admin/users/:userId/status", ...sensitiveGuard, validateBody(adminUserStatusSchema), c.updateUserStatus);
  router.get("/admin/organizations", ...guard, c.listOrganizations);
  router.get("/admin/organizations/:organizationId", ...guard, c.organizationDetail);
  router.patch("/admin/organizations/:organizationId/status", ...sensitiveGuard, validateBody(adminOrganizationStatusSchema), c.updateOrganizationStatus);
  router.post("/admin/organizations", ...sensitiveGuard, validateBody(adminCreateOrganizationSchema), c.createOrganization);
  router.get("/admin/invitations", ...guard, c.listInvitations);
  router.post("/admin/invitations", ...sensitiveGuard, validateBody(adminInviteSchema), c.createInvitation);
  router.delete("/admin/invitations/:invitationId", ...sensitiveGuard, c.revokeInvitation);
  router.get("/admin/audit-logs", ...guard, c.listAuditLogs);
  router.get("/admin/courses", ...guard, c.listCourses);
  router.get("/admin/commerce", ...guard, c.commerceSummary);
  return router;
}
