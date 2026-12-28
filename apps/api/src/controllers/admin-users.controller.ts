import { randomUUID } from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import type { InvitationStatus } from "@prisma/client";
import type { AppConfig } from "../config/env.js";
import { createEmailProvider } from "../services/email.service.js";
import { PrismaAdminUsersError } from "../services/prisma-admin-users.service.js";
import { prismaServices } from "../services/prisma-runtime.js";

const requestId = (req: Request) => req.auditRequestId ?? randomUUID();
const boundedInteger = (value: unknown, fallback: number, max = 1000) => typeof value === "string" && /^\d+$/.test(value) ? Math.min(max, Math.max(1, Number(value))) : fallback;

function handleError(error: unknown, res: Response, next: NextFunction) {
  if (error instanceof PrismaAdminUsersError) {
    res.status(error.status).json({ error: { code: error.code, message: error.message } });
    return;
  }
  next(error);
}

export function createAdminUsersController(config: AppConfig) {
  const emailProvider = createEmailProvider(config);
  const service = (req: Request) => req.app.locals.adminUsersService ?? prismaServices(config).adminUsers;

  const run = (fn: (req: Request) => Promise<unknown>, status = 200) =>
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        res.status(status).json({ data: await fn(req) });
      } catch (error) {
        handleError(error, res, next);
      }
    };

  return {
    overview: run((req) => service(req).overview()),
    listUsers: run((req) =>
      service(req).listUsers({
        ...(typeof req.query.role === "string" ? { role: req.query.role } : {}),
        ...(req.query.status === "active" || req.query.status === "suspended" ? { status: req.query.status } : {}),
        ...(typeof req.query.search === "string" ? { search: req.query.search } : {}),
        page: boundedInteger(req.query.page, 1),
      }),
    ),
    updateUserStatus: run((req) =>
      service(req).updateUserStatus(req.authContext!.userId, String(req.params.userId), req.body.status, requestId(req)),
    ),
    listOrganizations: run((req) => service(req).listOrganizations(boundedInteger(req.query.limit, 50, 100), { ...(typeof req.query.search === "string" ? { search: req.query.search } : {}), ...(req.query.status === "active" || req.query.status === "suspended" ? { status: req.query.status } : {}), page: boundedInteger(req.query.page, 1) })),
    organizationDetail: run((req) => service(req).organizationDetail(String(req.params.organizationId))),
    updateOrganizationStatus: run((req) => service(req).updateOrganizationStatus(req.authContext!.userId, String(req.params.organizationId), req.body.status, requestId(req))),
    createOrganization: run(
      (req) =>
        service(req).createOrganization(
          req.authContext!.userId,
          req.body,
          requestId(req),
          emailProvider,
          config.webOrigin,
          config.nodeEnv,
        ),
      201,
    ),
    listInvitations: run((req) => {
      const s = typeof req.query.status === "string" ? (req.query.status as InvitationStatus) : undefined;
      return service(req).listInvitations(s);
    }),
    createInvitation: run(
      (req) =>
        service(req).createInvitation(
          req.authContext!.userId,
          req.body,
          requestId(req),
          emailProvider,
          config.webOrigin,
          config.nodeEnv,
        ),
      201,
    ),
    revokeInvitation: run((req) =>
      service(req).revokeInvitation(req.authContext!.userId, String(req.params.invitationId), requestId(req)),
    ),
    listAuditLogs: run((req) => service(req).listAuditLogs()),
    listCourses: run((req) => service(req).listCourses()),
    commerceSummary: run((req) => service(req).commerceSummary()),
    previewInvitation: run((req) =>
      service(req).getInvitationPreview(String(req.query.token ?? "")),
    ),
    acceptInvitationWithPassword: run(
      (req) =>
        service(req).acceptInvitationWithPassword(
          req.body.token,
          { displayName: req.body.displayName, password: req.body.password },
          requestId(req),
        ),
      200,
    ),
  };
}
