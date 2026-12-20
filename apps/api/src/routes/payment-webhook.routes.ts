import { Router } from "express";
import type { Request, Response, NextFunction } from "express";
import type { AppConfig } from "../config/env.js";
import { PrismaCommerceError } from "../services/prisma-commerce.service.js";
import { prismaServices } from "../services/prisma-runtime.js";
export function createPaymentWebhookRouter(config: AppConfig) {
  const router = Router();
  router.post("/", async (request: Request, response: Response, next: NextFunction) => {
    try {
      if (!Buffer.isBuffer(request.body)) { response.status(400).json({ error: { code: "WEBHOOK_INVALID", message: "Webhook payload is invalid." } }); return; }
      const result = await prismaServices(config).commerce.processRazorpayWebhook(config, request.body, request.get("x-razorpay-signature") ?? "", request.get("x-razorpay-event-id") ?? "");
      response.status(200).json({ data: result });
    } catch (error) {
      if (error instanceof PrismaCommerceError) { response.status(error.status).json({ error: { code: error.code, message: error.status >= 500 ? "Payment service is unavailable." : "Webhook could not be verified." } }); return; }
      next(error);
    }
  });
  return router;
}
