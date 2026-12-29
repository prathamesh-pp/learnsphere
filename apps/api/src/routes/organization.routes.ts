import { Router } from "express";
import { organizationController as controller } from "../controllers/organization.controller.js";
import { requireOrganizationPermission } from "../middleware/organization-authorization.middleware.js";
import { acceptInvitationSchema, createOrganizationSchema, invitationSchema, memberQuerySchema, memberRolesSchema, updateOrganizationSchema } from "../validators/organization.validators.js";
import { createAuthenticatedRouter } from "./authenticated.router.js";
import { requirePlatformAdmin } from "../middleware/auth.middleware.js";
import type { AppConfig } from "../config/env.js";
import { validateBody, validateQuery } from "../middleware/validate.middleware.js";
export function createOrganizationRouter(config: AppConfig) {
  const router = createAuthenticatedRouter(config);
  router.get("/users/me/organizations", controller.myOrganizations);
  router.post("/organizations", ...requirePlatformAdmin(config, { permission: "organizations.create", sensitive: true }), validateBody(createOrganizationSchema), controller.create);
  router.post("/organization-invitations/accept", validateBody(acceptInvitationSchema), controller.accept);
  router.get("/organizations/:organizationId", requireOrganizationPermission("organization.read", config), controller.get);
  router.patch("/organizations/:organizationId", requireOrganizationPermission("organization.manage", config), validateBody(updateOrganizationSchema), controller.update);
  router.post("/organizations/:organizationId/invitations", requireOrganizationPermission("member.invite", config), validateBody(invitationSchema), controller.invite);
  router.get("/organizations/:organizationId/invitations", requireOrganizationPermission("member.invite", config), controller.invitations);
  router.delete("/organizations/:organizationId/invitations/:invitationId", requireOrganizationPermission("member.invite", config), controller.revokeInvitation);
  router.get("/organizations/:organizationId/members", requireOrganizationPermission("organization.members.read", config), validateQuery(memberQuerySchema, controller.members));
  router.patch("/organizations/:organizationId/members/:userId", requireOrganizationPermission("member.manage", config), validateBody(memberRolesSchema), controller.changeRoles);
  router.delete("/organizations/:organizationId/members/:userId", requireOrganizationPermission("member.manage", config), controller.remove);
  return router;
}
