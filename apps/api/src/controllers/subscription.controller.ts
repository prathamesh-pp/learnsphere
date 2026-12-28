import type { NextFunction, Request, Response } from "express";
import { prismaServices } from "../services/prisma-runtime.js";
import { PrismaSubscriptionError } from "../services/prisma-subscription.service.js";
const run = (fn: (r: Request) => Promise<unknown>, status = 200) => async (r: Request, res: Response, next: NextFunction) => { try { res.status(status).json({ data: await fn(r) }); } catch (error) { if (error instanceof PrismaSubscriptionError) { res.status(error.status).json({ error: { code: error.code, message: error.status === 404 ? "The requested resource was not found." : "The request could not be completed." } }); return; } next(error); } };
const svc = (r: Request) => prismaServices(r.app.locals.config);
export const subscriptionController = {
  plans: run((r) => svc(r).subscriptions.listPlans()),
  createPlan: run((r) => svc(r).subscriptions.savePlan(r.authContext!.userId, r.body, r.auditRequestId ?? "unavailable"), 201),
  updatePlan: run((r) => svc(r).subscriptions.savePlan(r.authContext!.userId, r.body, r.auditRequestId ?? "unavailable", String(r.params.planId))),
  subscriptions: run((r) => svc(r).subscriptions.listSubscriptions()),
  assign: run((r) => svc(r).subscriptions.assign(r.authContext!.userId, r.body.tenantId, r.body.planId, r.body.status, r.body.startsAt, r.body.endsAt ?? null, r.auditRequestId ?? "unavailable"), 201),
  updateStatus: run((r) => svc(r).subscriptions.updateStatus(r.authContext!.userId, String(r.params.subscriptionId), r.body.status, r.auditRequestId ?? "unavailable")),
  organizationOverview: run((r) => svc(r).subscriptions.organizationOverview(String(r.params.organizationId))),
};
