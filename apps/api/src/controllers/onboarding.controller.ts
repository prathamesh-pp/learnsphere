import type { NextFunction, Request, Response } from "express";
import { randomUUID } from "node:crypto";
import { prismaServices } from "../services/prisma-runtime.js";
import { PrismaOnboardingError } from "../services/prisma-onboarding.service.js";

const service = (request: Request) => prismaServices(request.app.locals.config).onboarding;
const actor = (request: Request) => request.authContext!.userId;
const requestId = (request: Request) => request.auditRequestId ?? randomUUID();
function fail(error: unknown, response: Response, next: NextFunction) {
  if (error instanceof PrismaOnboardingError) {
    response.status(error.status).json({ error: { code: error.code, message: error.status === 404 ? "The requested onboarding record was not found." : error.status === 403 ? "Access is not permitted." : error.status === 409 ? "This request cannot be changed in its current state." : "Review the application fields and try again." } });
    return;
  }
  next(error);
}
const run = (handler: (request: Request) => Promise<unknown>, status = 200) => async (request: Request, response: Response, next: NextFunction) => {
  try { response.status(status).json({ data: await handler(request) }); } catch (error) { fail(error, response, next); }
};

export const onboardingController = {
  mine: run((request) => service(request).mine(actor(request))),
  submit: run((request) => service(request).submit(actor(request), request.body.type, request.body.details, requestId(request)), 201),
  reviewQueue: run((request) => service(request).pending()),
  review: run((request) => service(request).review(actor(request), String(request.params.requestId), request.body.decision, request.body, requestId(request))),
};
