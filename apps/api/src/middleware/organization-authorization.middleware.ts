import type { RequestHandler } from "express";
import { prismaServices } from "../services/prisma-runtime.js";
import { rolesAllow } from "../authorization/organization-policy.js";
import type { AppConfig } from "../config/env.js";

const validId = (value: string) => /^[a-f\d]{24}$/i.test(value);

export function requirePrivilegedMfa(config: AppConfig): RequestHandler {
  return async (request, response, next) => {
    const context = request.authContext; const now = Date.now(); const verifiedAt = context?.mfaVerifiedAt?.getTime();
    if (!context || !context.mfaVerified || verifiedAt === undefined || verifiedAt > now || now - verifiedAt > config.platformAdminSensitiveMfaMaxAgeSeconds * 1000) { response.status(403).json({ error: { code: "MFA_REQUIRED", message: "Recent multi-factor verification is required." } }); return; }
    try { if (!await prismaServices(config).identity.mfaEnabled(context.userId)) { response.status(403).json({ error: { code: "MFA_REQUIRED", message: "Recent multi-factor verification is required." } }); return; } next(); }
    catch { response.status(503).json({ error: { code: "AUTHORIZATION_UNAVAILABLE", message: "Authorization is temporarily unavailable." } }); }
  };
}

export function requireOrganizationPermission(permission: string, config: AppConfig): RequestHandler {
  return async (request, response, next) => {
    const actorId = request.authContext?.userId; const tenantId = String(request.params.organizationId ?? "");
    if (!actorId) { response.status(401).json({ error: { code: "UNAUTHENTICATED", message: "Authentication is required." } }); return; }
    if (!validId(tenantId)) { response.status(404).json({ error: { code: "NOT_FOUND", message: "The requested resource was not found." } }); return; }
    try {
      const { prisma, identity } = prismaServices(config);
      const member = await prisma.organizationMembership.findFirst({ where: { tenantId, userId: actorId, status: "active", organization: { status: "active" } }, include: { roleBindings: { select: { role: true } } } });
      if (!member) { await recordDenied(request, actorId, tenantId, permission, config); response.status(404).json({ error: { code: "NOT_FOUND", message: "The requested resource was not found." } }); return; }
      const roles = member.roleBindings.map(({ role }) => role);
      if (!rolesAllow(roles, permission)) { await recordDenied(request, actorId, tenantId, permission, config); response.status(403).json({ error: { code: "FORBIDDEN", message: "Access is not permitted." } }); return; }
      if (roles.includes("ORGANIZATION_ADMIN") || roles.includes("COMPANY_ADMIN")) {
        const context = request.authContext!; const now = Date.now(); const verifiedAt = context.mfaVerifiedAt?.getTime();
        const maxAge = permission === "organization.read" ? config.platformAdminMfaMaxAgeSeconds : config.platformAdminSensitiveMfaMaxAgeSeconds;
        if (!context.mfaVerified || verifiedAt === undefined || verifiedAt > now || now - verifiedAt > maxAge * 1000 || !await identity.mfaEnabled(actorId)) { response.status(403).json({ error: { code: "MFA_REQUIRED", message: "Recent multi-factor verification is required." } }); return; }
      }
      next();
    } catch { response.status(503).json({ error: { code: "AUTHORIZATION_UNAVAILABLE", message: "Authorization is temporarily unavailable." } }); }
  };
}

async function recordDenied(request: import("express").Request, actorId: string, tenantId: string, permission: string, config: AppConfig) {
  await prismaServices(config).prisma.auditEvent.create({ data: { tenantId, actorId, action: "authorization.denied", resourceType: "organization", resourceId: tenantId, requestId: request.auditRequestId ?? "unavailable", metadata: { permission } } });
}
