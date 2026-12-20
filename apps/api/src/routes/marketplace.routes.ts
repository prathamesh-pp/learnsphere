import { Router } from "express";
import type { Request, Response, NextFunction } from "express";
import { prismaServices } from "../services/prisma-runtime.js";
import { PrismaMarketplaceError } from "../services/prisma-marketplace.service.js";
import { marketplaceQuerySchema } from "../validators/course.validators.js";

const fail = (error: unknown, response: Response, next: NextFunction) => { if (error instanceof PrismaMarketplaceError) { response.status(error.status).json({ error: { code: error.code, message: "The requested course was not found." } }); return; } next(error); };
export function createMarketplaceRouter() {
  const router = Router();
  router.get("/courses", async (request: Request, response: Response, next: NextFunction) => {
    const parsed = marketplaceQuerySchema.safeParse(request.query);
    if (!parsed.success) { response.status(400).json({ error: { code: "VALIDATION_ERROR", message: "Request input is invalid." } }); return; }
    try { response.json({ data: await prismaServices(request.app.locals.config).marketplace.list(parsed.data) }); } catch (error) { fail(error, response, next); }
  });
  router.get("/courses/:courseId", async (request: Request, response: Response, next: NextFunction) => {
    try { response.json({ data: await prismaServices(request.app.locals.config).marketplace.detail(String(request.params.courseId), request.authContext?.userId) }); } catch (error) { fail(error, response, next); }
  });
  return router;
}
