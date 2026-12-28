import type { RequestHandler } from "express";
import { prismaServices } from "../services/prisma-runtime.js";
import { rolesAllow } from "../authorization/organization-policy.js";
import { hasAssignedBatchCourseAccess } from "../authorization/course-assignment.js";
import type { AppConfig } from "../config/env.js";

const validId = (value: string) => /^[a-f\d]{24}$/i.test(value);
const denied = (response: import("express").Response, status: number, code: string) => response.status(status).json({ error: { code, message: code === "NOT_FOUND" ? "The requested resource was not found." : code === "MFA_REQUIRED" ? "Recent multi-factor verification is required." : "Authorization is temporarily unavailable." } });
export function requireManagedCourse(config: AppConfig, sensitive = false): RequestHandler {
  return async (request, response, next) => {
    const actor = request.authContext?.userId; const courseId = String(request.params.courseId ?? "");
    if (!actor) { denied(response, 401, "UNAUTHENTICATED"); return; }
    if (!validId(courseId)) { denied(response, 404, "NOT_FOUND"); return; }
    try {
      const { prisma, identity } = prismaServices(config);
      const course = await prisma.course.findFirst({ where: { id: courseId, ownerScope: "organization" }, select: { tenantId: true, ownerId: true } });
      if (!course?.tenantId) { denied(response, 404, "NOT_FOUND"); return; }
      const member = await prisma.organizationMembership.findFirst({ where: { tenantId: course.tenantId, userId: actor, status: "active", organization: { status: "active" } }, include: { roleBindings: { select: { role: true } } } });
      if (!member) { denied(response, 404, "NOT_FOUND"); return; }
      const roles = member.roleBindings.map((r) => r.role); const admin = rolesAllow(roles, "course.manage"); const owns = course.ownerId === actor && rolesAllow(roles, "course.manage.own");
      const assigned = !admin && !owns && rolesAllow(roles, "batch.read") && await hasAssignedBatchCourseAccess(prisma, course.tenantId, courseId, actor);
      if (!admin && !owns && !assigned) { denied(response, 404, "NOT_FOUND"); return; }
      if (admin) {
        const context = request.authContext!; const now = Date.now(); const verifiedAt = context.mfaVerifiedAt?.getTime(); const maxAge = sensitive ? config.platformAdminSensitiveMfaMaxAgeSeconds : config.platformAdminMfaMaxAgeSeconds;
        if (!context.mfaVerified || verifiedAt === undefined || verifiedAt > now || now - verifiedAt > maxAge * 1000 || !await identity.mfaEnabled(actor)) { denied(response, 403, "MFA_REQUIRED"); return; }
      }
      next();
    } catch { denied(response, 503, "AUTHORIZATION_UNAVAILABLE"); }
  };
}
export function requireManagedCourseList(config: AppConfig): RequestHandler {
  return async (request, response, next) => {
    const actor = request.authContext?.userId;
    if (!actor) { denied(response, 401, "UNAUTHENTICATED"); return; }
    try {
      const { prisma, identity } = prismaServices(config);
      const memberships = await prisma.organizationMembership.findMany({ where: { userId: actor, status: "active", organization: { status: "active", kind: { not: "company" } }, roleBindings: { some: { role: "ORGANIZATION_ADMIN" } } }, include: { roleBindings: { select: { role: true } } } });
      if (!memberships.some((member) => rolesAllow(member.roleBindings.map((r) => r.role), "course.manage"))) { next(); return; }
      const context = request.authContext!; const now = Date.now(); const verifiedAt = context.mfaVerifiedAt?.getTime();
      if (!context.mfaVerified || verifiedAt === undefined || verifiedAt > now || now - verifiedAt > config.platformAdminMfaMaxAgeSeconds * 1000 || !await identity.mfaEnabled(actor)) { denied(response, 403, "MFA_REQUIRED"); return; }
      next();
    } catch { denied(response, 503, "AUTHORIZATION_UNAVAILABLE"); }
  };
}
