import { Router } from "express";
import type { AppConfig } from "../config/env.js";
import { paymentController } from "../controllers/payment.controller.js";
import { requireManagedCourse } from "../middleware/course-authorization.middleware.js";
import { requirePlatformAdmin } from "../middleware/auth.middleware.js";
import { validateBody } from "../middleware/validate.middleware.js";
import { cartItemSchema, checkoutOrderSchema, checkoutVerifySchema, couponCreateSchema, couponQuoteSchema, couponStatusSchema, pendingOrderReservationReleaseSchema, refundRequestSchema } from "../validators/payment.validators.js";
import { createAuthenticatedRouter } from "./authenticated.router.js";
import { createAuthRateLimiter } from "../middleware/auth-rate-limit.middleware.js";
export function createPaymentRouter(config: AppConfig) {
  const router = createAuthenticatedRouter(config); const c = paymentController(config); const checkoutLimiter = createAuthRateLimiter(10, 60_000); const verifyLimiter = createAuthRateLimiter(20, 60_000);
  router.get("/cart", c.cart); router.post("/cart/items", validateBody(cartItemSchema), c.add); router.delete("/cart/items/:courseId", c.remove);
  router.post("/cart/coupon-quote", validateBody(couponQuoteSchema), c.quote);
  router.post("/checkout/orders", checkoutLimiter, validateBody(checkoutOrderSchema), c.createOrder);
  router.post("/checkout/verify", verifyLimiter, validateBody(checkoutVerifySchema), c.verify);
  router.get("/purchases", c.history); router.get("/purchases/:orderNumber/receipt.pdf", c.receipt); router.get("/purchases/:orderNumber", c.order); router.post("/purchases/:orderId/refunds", validateBody(refundRequestSchema), c.refund);
  router.get("/instructor/courses/:courseId/revenue", requireManagedCourse(config), c.revenue);
  router.get("/admin/payments", ...requirePlatformAdmin(config, { permission: "payments.read" }), c.adminPayments);
  router.get("/admin/refunds", ...requirePlatformAdmin(config, { permission: "payments.manage" }), c.adminRefunds);
  router.get("/admin/coupons", ...requirePlatformAdmin(config, { permission: "payments.manage" }), c.adminCoupons);
  router.post("/admin/coupons", ...requirePlatformAdmin(config, { permission: "payments.manage" }), validateBody(couponCreateSchema), c.createCoupon);
  router.patch("/admin/coupons/:couponId", ...requirePlatformAdmin(config, { permission: "payments.manage" }), validateBody(couponStatusSchema), c.updateCouponStatus);
  router.post("/admin/refunds/:refundId/process", ...requirePlatformAdmin(config, { permission: "payments.manage" }), c.processRefund);
  router.post("/admin/refunds/:refundId/reject", ...requirePlatformAdmin(config, { permission: "payments.manage" }), validateBody(refundRequestSchema), c.rejectRefund);
  router.post("/admin/orders/:orderId/release-reservation", ...requirePlatformAdmin(config, { permission: "payments.manage", sensitive: true }), validateBody(pendingOrderReservationReleaseSchema), c.releasePendingOrderReservation);
  return router;
}
