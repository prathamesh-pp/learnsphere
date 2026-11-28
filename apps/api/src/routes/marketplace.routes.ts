import { Router } from "express";
import type { Request, Response, NextFunction } from "express";
import { getMarketplaceCourse, listMarketplaceCourses, MarketplaceError } from "../services/marketplace.service.js";
import { marketplaceQuerySchema } from "../validators/course.validators.js";

const fail = (error: unknown, response: Response, next: NextFunction) => { if (error instanceof MarketplaceError) { response.status(error.status).json({ error: { code: error.code, message: error.status === 404 ? "The requested course was not found." : "Request could not be completed." } }); return; } next(error); };
export function createMarketplaceRouter() {
  const router = Router();
  router.get("/courses", async (request: Request, response: Response, next: NextFunction) => {
    const parsed = marketplaceQuerySchema.safeParse(request.query);
    if (!parsed.success) { response.status(400).json({ error: { code: "VALIDATION_ERROR", message: "Request input is invalid." } }); return; }
    try { response.json({ data: await listMarketplaceCourses(parsed.data) }); } catch (error) { fail(error, response, next); }
  });
  router.get("/courses/:courseId", async (request: Request, response: Response, next: NextFunction) => {
    try { response.json({ data: await getMarketplaceCourse(String(request.params.courseId), request.authContext?.userId) }); } catch (error) { fail(error, response, next); }
  });
  return router;
}
