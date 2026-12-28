import { Router, type NextFunction, type Request, type Response } from "express";
import type { AppConfig } from "../config/env.js";
import { PrismaBatchError } from "../services/prisma-batch.service.js";
import { prismaServices } from "../services/prisma-runtime.js";
import { requireOrganizationPermission } from "../middleware/organization-authorization.middleware.js";
import { validateBody } from "../middleware/validate.middleware.js";
import { assignBatchMemberSchema, createBatchSchema } from "../validators/batch.validators.js";
import { createAuthenticatedRouter } from "./authenticated.router.js";

const service = (request: Request) => prismaServices(request.app.locals.config).batches;
const actor = (request: Request) => request.authContext!.userId;
const run = (handler: (request: Request) => Promise<unknown>, status = 200) => async (request: Request, response: Response, next: NextFunction) => {
  try { response.status(status).json({ data: await handler(request) }); }
  catch (error) {
    if (error instanceof PrismaBatchError) {
      response.status(error.status).json({ error: { code: error.code, message: error.status === 404 ? "The requested resource was not found." : error.status === 403 ? "Access is not permitted." : "The request could not be completed." } });
      return;
    }
    next(error);
  }
};

export function createBatchRouter(config: AppConfig): Router {
  const router = createAuthenticatedRouter(config);
  router.get("/batches/mine", run((request) => service(request).listMine(actor(request))));
  router.get("/organizations/:organizationId/batches", requireOrganizationPermission("batch.read", config), run((request) => service(request).list(actor(request), String(request.params.organizationId))));
  router.post("/organizations/:organizationId/batches", requireOrganizationPermission("batch.manage", config), validateBody(createBatchSchema), run((request) => service(request).create(actor(request), String(request.params.organizationId), request.body, request.auditRequestId ?? "unavailable"), 201));
  router.put("/organizations/:organizationId/batches/:batchId/courses/:courseId", requireOrganizationPermission("batch.manage", config), run((request) => service(request).assignCourse(actor(request), String(request.params.organizationId), String(request.params.batchId), String(request.params.courseId), request.auditRequestId ?? "unavailable"), 201));
  router.delete("/organizations/:organizationId/batches/:batchId/courses/:courseId", requireOrganizationPermission("batch.manage", config), run((request) => service(request).removeCourse(actor(request), String(request.params.organizationId), String(request.params.batchId), String(request.params.courseId), request.auditRequestId ?? "unavailable")));
  router.put("/organizations/:organizationId/batches/:batchId/members/:userId", requireOrganizationPermission("batch.manage", config), validateBody(assignBatchMemberSchema), run((request) => service(request).assignMember(actor(request), String(request.params.organizationId), String(request.params.batchId), String(request.params.userId), request.body.role, request.auditRequestId ?? "unavailable"), 201));
  router.delete("/organizations/:organizationId/batches/:batchId/members/:userId", requireOrganizationPermission("batch.manage", config), run((request) => service(request).removeMember(actor(request), String(request.params.organizationId), String(request.params.batchId), String(request.params.userId), request.auditRequestId ?? "unavailable")));
  return router;
}
