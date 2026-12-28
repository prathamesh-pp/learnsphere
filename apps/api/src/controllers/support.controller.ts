import type { NextFunction, Request, Response } from "express";
import { prismaServices } from "../services/prisma-runtime.js";
import { PrismaSupportError } from "../services/prisma-support.service.js";

function run(fn: (request: Request) => Promise<unknown>, status = 200) {
  return async (request: Request, response: Response, next: NextFunction) => {
    try { response.status(status).json({ data: await fn(request) }); }
    catch (error) {
      if (error instanceof PrismaSupportError) { response.status(error.status).json({ error: { code: error.code, message: error.status === 404 ? "The requested resource was not found." : "The request could not be completed." } }); return; }
      next(error);
    }
  };
}
const services = (request: Request) => prismaServices(request.app.locals.config);
const actor = (request: Request) => request.authContext!.userId;
const isPlatformAdmin = (request: Request) => services(request).identity.hasPlatformPermission(actor(request), "users.manage");
export const supportController = {
  list: run(async (r) => services(r).support.list(actor(r), await isPlatformAdmin(r), r.query as { status?: "OPEN" | "IN_PROGRESS" | "WAITING_FOR_RESPONSE" | "RESOLVED" | "CLOSED"; category?: string; search?: string; page?: number; limit?: number })),
  create: run((r) => services(r).support.create(actor(r), r.body), 201),
  get: run(async (r) => services(r).support.get(String(r.params.ticketId), actor(r), await isPlatformAdmin(r))),
  reply: run(async (r) => services(r).support.reply(String(r.params.ticketId), actor(r), r.body.body, await isPlatformAdmin(r)), 201),
  update: run((r) => services(r).support.update(actor(r), String(r.params.ticketId), r.body, r.auditRequestId ?? "unavailable")),
};
