import { z } from "zod";
const id = z.string().regex(/^[a-f\d]{24}$/i);
export const cartItemSchema = z.object({ courseId: id }).strict();
export const checkoutOrderSchema = z.object({ couponCode: z.string().trim().min(1).max(40).optional() }).strict();
export const checkoutVerifySchema = z.object({ providerOrderId: z.string().trim().min(1).max(100), providerPaymentId: z.string().trim().min(1).max(100), signature: z.string().regex(/^[a-f\d]{64}$/i) }).strict();
export const couponQuoteSchema = z.object({ code: z.string().trim().min(1).max(40) }).strict();
export const couponStatusSchema = z.object({ active: z.boolean() }).strict();
export const refundRequestSchema = z.object({ reason: z.string().trim().min(5).max(1000) }).strict();
export const pendingOrderReservationReleaseSchema = z.object({
  terminalStatusConfirmed: z.literal(true),
  providerConfirmationReference: z.string().trim().min(1).max(160).refine((value) => !/[\u0000-\u001f\u007f]/.test(value)),
  reason: z.string().trim().min(10).max(500),
}).strict();
export const couponCreateSchema = z.object({ code: z.string().trim().regex(/^[A-Za-z0-9_-]{3,40}$/), tenantId: id.nullable().optional(), courseIds: z.array(id).max(100).default([]), discountType: z.enum(["percentage", "fixed_paise"]), discountValue: z.number().int().min(1).max(100000000), startsAt: z.iso.datetime(), endsAt: z.iso.datetime(), maxRedemptions: z.number().int().min(1).nullable().default(null), perUserLimit: z.number().int().min(1).max(20).default(1), active: z.boolean().default(true) }).strict().superRefine((coupon, context) => { if (coupon.discountType === "percentage" && coupon.discountValue > 99) context.addIssue({ code: "custom", path: ["discountValue"], message: "Percentage must be less than 100 so an order still requires a payable amount." }); });
