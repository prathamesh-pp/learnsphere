import type { NextFunction, Request, Response } from "express";
import { randomUUID } from "node:crypto";
import { prismaServices } from "../services/prisma-runtime.js";
import { createEmailProvider } from "../services/email.service.js";
import { PrismaOrganizationError } from "../services/prisma-organization.service.js";

const service = (r: Request) => prismaServices(r.app.locals.config).organizations;
const actor = (r: Request) => r.authContext!.userId;
const requestId = (r: Request) => r.auditRequestId ?? randomUUID();
function fail(error: unknown, response: Response, next: NextFunction) { if (error instanceof PrismaOrganizationError) { const messages: Record<string, string> = { FORBIDDEN: "You do not have permission to manage invitations for this organization.", DUPLICATE_INVITATION: "A pending invitation already exists for this email address.", INVITATION_INVALID: "This invitation is invalid, expired, revoked, or already used.", INVITATION_NOT_PENDING: "Only a pending invitation can be revoked.", ROLE_NOT_ASSIGNABLE: "One or more selected roles cannot be assigned.", PLACEMENT_COORDINATOR_REQUIRES_INSTITUTION: "Placement Coordinators can only be invited to an institution." }; response.status(error.status).json({ error: { code: error.code, message: messages[error.code] ?? (error.status === 404 ? "The requested resource was not found." : error.status === 403 ? "Access is not permitted." : "The request could not be completed. Check the invitation details and try again.") } }); return; } next(error); }
const run = (fn: (r: Request) => Promise<unknown>, status = 200) => async (r: Request, res: Response, next: NextFunction) => { try { res.status(status).json({ data: await fn(r) }); } catch (e) { fail(e, res, next); } };
export const organizationController = {
  myOrganizations: run(async (r) => ({ organizations: await service(r).listUserOrganizations(actor(r)) })),
  create: run((r) => service(r).createOrganization(actor(r), r.body, requestId(r)), 201),
  get: run((r) => service(r).getOrganization(actor(r), String(r.params.organizationId))),
  update: run((r) => service(r).updateOrganization(actor(r), String(r.params.organizationId), r.body, requestId(r))),
  invite: async (r: Request, res: Response, next: NextFunction) => {
    try {
      const organizationService = service(r);
      const organizationId = String(r.params.organizationId);
      const organization = await organizationService.getOrganization(actor(r), organizationId);
      const invite = await organizationService.createInvitation(actor(r), organizationId, r.body.email, r.body.roles, requestId(r));
      const emailProvider = createEmailProvider(r.app.locals.config);
      let delivery: "sent" | "not_configured" | "failed" = "not_configured";
      if (emailProvider.isConfigured && emailProvider.sendInvitationEmail) {
        try {
          await emailProvider.sendInvitationEmail({ to: r.body.email.trim().toLowerCase(), inviteUrl: `${r.app.locals.config.webOrigin}/accept-invite?token=${encodeURIComponent(invite.token)}`, organizationName: organization.name, roles: r.body.roles, expiresInDays: 7 });
          delivery = "sent";
        } catch { delivery = "failed"; }
      }
      res.status(201).json({ data: { id: invite.id, email: r.body.email.trim().toLowerCase(), roles: r.body.roles, status: "pending", expiresAt: invite.expiresAt, delivery, shareTokenOnce: invite.token } });
    } catch (error) { fail(error, res, next); }
  },
  invitations: run((r) => service(r).listInvitations(actor(r), String(r.params.organizationId))),
  revokeInvitation: run((r) => service(r).revokeInvitation(actor(r), String(r.params.organizationId), String(r.params.invitationId), requestId(r)), 200),
  accept: run((r) => service(r).acceptInvitation(actor(r), r.body.token, requestId(r)), 201),
  members: run((r) => service(r).listMembers(String(r.params.organizationId), r.query.cursor as string | undefined, Number(r.query.limit ?? 25))),
  changeRoles: run((r) => service(r).updateMemberRoles(actor(r), String(r.params.organizationId), String(r.params.userId), r.body.roles, requestId(r))),
  remove: async (r: Request, res: Response, next: NextFunction) => { try { await service(r).removeMember(actor(r), String(r.params.organizationId), String(r.params.userId), requestId(r)); res.status(204).end(); } catch (e) { fail(e, res, next); } },
};
