import type { NextFunction, Request, Response } from "express";
import { randomUUID } from "node:crypto";
import { prismaServices } from "../services/prisma-runtime.js";
import { PrismaOrganizationError } from "../services/prisma-organization.service.js";

const service = (r: Request) => prismaServices(r.app.locals.config).organizations;
const actor = (r: Request) => r.authContext!.userId;
const requestId = (r: Request) => r.auditRequestId ?? randomUUID();
function fail(error: unknown, response: Response, next: NextFunction) { if (error instanceof PrismaOrganizationError) { response.status(error.status).json({ error: { code: error.code, message: error.status === 404 ? "The requested resource was not found." : error.status === 403 ? "Access is not permitted." : "The requested operation could not be completed." } }); return; } next(error); }
const run = (fn: (r: Request) => Promise<unknown>, status = 200) => async (r: Request, res: Response, next: NextFunction) => { try { res.status(status).json({ data: await fn(r) }); } catch (e) { fail(e, res, next); } };
export const organizationController = {
  myOrganizations: run(async (r) => ({ organizations: await service(r).listUserOrganizations(actor(r)) })),
  create: run((r) => service(r).createOrganization(actor(r), r.body, requestId(r)), 201),
  get: run((r) => service(r).getOrganization(actor(r), String(r.params.organizationId))),
  update: run((r) => service(r).updateOrganization(actor(r), String(r.params.organizationId), r.body, requestId(r))),
  invite: run(async (r) => { const invite = await service(r).createInvitation(actor(r), String(r.params.organizationId), r.body.email, r.body.roles, requestId(r)); return { id: invite.id, email: r.body.email.trim().toLowerCase(), roles: r.body.roles, status: "pending", expiresAt: invite.expiresAt, delivery: "not_configured", shareTokenOnce: invite.token }; }, 201),
  accept: run((r) => service(r).acceptInvitation(actor(r), r.body.token, requestId(r)), 201),
  members: run((r) => service(r).listMembers(String(r.params.organizationId), r.query.cursor as string | undefined, Number(r.query.limit ?? 25))),
  changeRoles: run((r) => service(r).updateMemberRoles(actor(r), String(r.params.organizationId), String(r.params.userId), r.body.roles, requestId(r))),
  remove: async (r: Request, res: Response, next: NextFunction) => { try { await service(r).removeMember(actor(r), String(r.params.organizationId), String(r.params.userId), requestId(r)); res.status(204).end(); } catch (e) { fail(e, res, next); } },
};
