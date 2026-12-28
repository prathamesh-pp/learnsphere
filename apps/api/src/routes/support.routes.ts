import { Router } from "express";
import type { AppConfig } from "../config/env.js";
import { supportController as c } from "../controllers/support.controller.js";
import { requirePlatformAdmin } from "../middleware/auth.middleware.js";
import { validateBody, validateQuery } from "../middleware/validate.middleware.js";
import { supportReplySchema, supportTicketQuerySchema, supportTicketSchema, supportUpdateSchema } from "../validators/support.validators.js";
import { createAuthenticatedRouter } from "./authenticated.router.js";

export function createSupportRouter(config: AppConfig) {
  const router: Router = createAuthenticatedRouter(config);
  router.get("/support/tickets", validateQuery(supportTicketQuerySchema, c.list));
  router.post("/support/tickets", validateBody(supportTicketSchema), c.create);
  router.get("/support/tickets/:ticketId", c.get);
  router.post("/support/tickets/:ticketId/replies", validateBody(supportReplySchema), c.reply);
  router.patch("/support/tickets/:ticketId", ...requirePlatformAdmin(config, { permission: "users.manage", sensitive: true }), validateBody(supportUpdateSchema), c.update);
  return router;
}
