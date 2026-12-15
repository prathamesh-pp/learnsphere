import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import test from "node:test";
import type { PrismaClient } from "@prisma/client";
import type { AppConfig } from "../src/config/env.js";
import { computeCurrentPricePaise, PrismaCommerceError, PrismaCommerceService } from "../src/services/prisma-commerce.service.js";

const enabledConfig = {
  paymentsEnabled: true,
  razorpayKeyId: "rzp_test_123",
  razorpayKeySecret: "test_secret_key",
  razorpayWebhookSecret: "test_webhook_secret",
  platformFeeBps: 500,
} as AppConfig;

test("computeCurrentPricePaise calculates active offer and expired offer prices server-side", () => {
  const past = new Date(Date.now() - 86_400_000);
  const future = new Date(Date.now() + 86_400_000);
  assert.equal(computeCurrentPricePaise({ pricingMode: "FREE", pricePaise: 99900n }), 0);
  assert.equal(computeCurrentPricePaise({ pricingMode: "PAID", pricePaise: 49900n, originalPricePaise: 99900n, offerStartsAt: past, offerEndsAt: future }), 49900);
  assert.equal(computeCurrentPricePaise({ pricingMode: "PAID", pricePaise: 49900n, originalPricePaise: 99900n, offerStartsAt: past, offerEndsAt: past }), 99900);
});

test("PrismaCommerceService validates coupons, idempotent webhooks, payment capture, refund rules, and receipt ownership (mocked PrismaClient)", async () => {
  let paymentStatus: "PENDING" | "CAPTURED" | "FAILED" = "PENDING";
  let webhookProcessed = false;
  let capturedCount = 0;

  const fakePrisma = {
    $transaction: async (fn: (tx: unknown) => Promise<unknown>) => fn(fakePrisma),
    cartItem: {
      findMany: async () => [
        {
          course: {
            id: "course-1",
            tenantId: "org-1",
            ownerId: "inst-1",
            ownerScope: "organization",
            status: "published",
            pricingAvailable: true,
            title: "Course 1",
            slug: "course-1",
            pricingMode: "PAID",
            pricePaise: 100000n,
            originalPricePaise: null,
            offerStartsAt: null,
            offerEndsAt: null,
            refundWindowDays: 7,
          },
        },
      ],
      deleteMany: async () => ({ count: 1 }),
    },
    coupon: {
      findFirst: async ({ where }: { where: { code: string } }) =>
        where.code === "HALF"
          ? { id: "coup-1", code: "HALF", discountType: "percentage", discountValue: 50n, tenantId: null, maxRedemptions: 10, redemptionCount: 0, perUserLimit: 1, eligibleCourses: [] }
          : where.code === "FREE100"
            ? { id: "coup-2", code: "FREE100", discountType: "percentage", discountValue: 100n, tenantId: null, maxRedemptions: 10, redemptionCount: 0, perUserLimit: 1, eligibleCourses: [] }
            : null,
    },
    couponRedemption: {
      count: async () => 0,
    },
    payment: {
      findFirst: async () => ({ id: "pay-1", orderId: "ord-1", userId: "u1", providerOrderId: "order_rzp_1", amountPaise: 50000n, status: paymentStatus }),
      findUnique: async () => ({ id: "pay-1", orderId: "ord-1", userId: "u1", providerOrderId: "order_rzp_1", amountPaise: 50000n, status: paymentStatus }),
      findUniqueOrThrow: async () => ({ id: "pay-1", orderId: "ord-1", status: paymentStatus }),
      updateMany: async ({ data }: { data: { status: "CAPTURED" | "FAILED" } }) => {
        if (paymentStatus !== "PENDING") return { count: 0 };
        paymentStatus = data.status;
        if (data.status === "CAPTURED") capturedCount++;
        return { count: 1 };
      },
    },
    order: {
      update: async () => ({ id: "ord-1", orderNumber: "LSO-1", userId: "u1", items: [{ courseId: "course-1", tenantId: "org-1" }] }),
      findFirst: async ({ where }: { where: { userId: string; orderNumber?: string; id?: string } }) => {
        if (where.userId !== "u1") return null;
        return { id: "ord-1", orderNumber: "LSO-1", userId: "u1", paymentId: "pay-1", paidAt: new Date(), items: [{ courseId: "course-1", tenantId: "org-1", refundWindowDays: 7 }] };
      },
    },
    lesson: { count: async () => 3 },
    lessonProgress: { count: async () => 1 },
    enrollment: { upsert: async () => ({}) },
    auditEvent: { create: async () => ({}) },
    webhookEvent: {
      findUnique: async () => (webhookProcessed ? { id: "we-1", payloadHash: "ignored", processingResult: "processed" } : null),
      create: async () => ({ id: "we-1" }),
      update: async ({ data }: { data: { processingResult?: string } }) => {
        if (data.processingResult === "processed") webhookProcessed = true;
        return { id: "we-1" };
      },
    },
  } as unknown as PrismaClient;

  const service = new PrismaCommerceService(fakePrisma);

  // Coupon validation
  const quote = await service.quoteCart("u1", "HALF");
  assert.equal(quote.totalPaise, 50000);
  await assert.rejects(() => service.quoteCart("u1", "EXPIRED"), (e: unknown) => e instanceof PrismaCommerceError && e.code === "COUPON_INVALID");
  await assert.rejects(() => service.quoteCart("u1", "FREE100"), (e: unknown) => e instanceof PrismaCommerceError && e.code === "COUPON_TOTAL_ZERO");

  // Invalid checkout signature rejected
  await assert.rejects(
    () => service.verifyCheckout(enabledConfig, "u1", { providerOrderId: "order_rzp_1", providerPaymentId: "pay_rzp_1", signature: "bad" }),
    (e: unknown) => e instanceof PrismaCommerceError && e.code === "SIGNATURE_INVALID",
  );

  // Valid webhook signature processes once, duplicate delivery returns duplicate: true
  const rawBody = Buffer.from(JSON.stringify({ event: "payment.captured", payload: { payment: { entity: { id: "pay_rzp_1", order_id: "order_rzp_1", amount: 50000, currency: "INR" } } } }));
  const validSig = createHmac("sha256", enabledConfig.razorpayWebhookSecret!).update(rawBody).digest("hex");
  const firstWebhook = await service.processRazorpayWebhook(enabledConfig, rawBody, validSig, "evt_1");
  assert.deepEqual(firstWebhook, { accepted: true, duplicate: false });
  assert.equal(capturedCount, 1);

  const dupWebhook = await service.processRazorpayWebhook(enabledConfig, rawBody, validSig, "evt_1");
  assert.deepEqual(dupWebhook, { accepted: true, duplicate: true });
  assert.equal(capturedCount, 1);

  // Refund rejected when course already has completed lessons
  await assert.rejects(
    () => service.requestRefund("u1", "ord-1", "Want refund"),
    (e: unknown) => e instanceof PrismaCommerceError && e.code === "COURSE_ALREADY_USED",
  );

  // Receipt/order ownership enforced
  assert.equal((await service.orderDetails("u1", "LSO-1")).orderNumber, "LSO-1");
  await assert.rejects(() => service.orderDetails("u2", "LSO-1"), (e: unknown) => e instanceof PrismaCommerceError && e.code === "NOT_FOUND");
});
