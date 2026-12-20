import assert from "node:assert/strict";
import { createHash, createHmac } from "node:crypto";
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

test("Prisma checkout assigns and requests stable order-item positions", async () => {
  type CheckoutCreateArgs = {
    data: { items: { create: Array<{ position: number; courseId: string; tenantId: string }> } };
    include: { items: { orderBy: Array<Record<string, string>> } };
  };
  let createArgs: CheckoutCreateArgs | undefined;
  const courses = ["course-1", "course-2"].map((id) => ({
    id,
    tenantId: "org-1",
    ownerId: "instructor-1",
    ownerScope: "organization",
    status: "published",
    pricingAvailable: true,
    title: id,
    slug: id,
    pricingMode: "FREE",
    pricePaise: 0n,
    originalPricePaise: null,
    offerStartsAt: null,
    offerEndsAt: null,
    refundWindowDays: 7,
  }));
  const fakePrisma = {
    $transaction: async (fn: (tx: unknown) => Promise<unknown>) => fn(fakePrisma),
    order: {
      findUnique: async () => null,
      create: async (args: CheckoutCreateArgs) => {
        createArgs = args;
        return {
          id: "order-1",
          orderNumber: "LSO-1",
          userId: "student-1",
          items: args.data.items.create.map((item) => item),
        };
      },
    },
    cartItem: {
      findMany: async () => courses.map((course) => ({ course })),
      deleteMany: async () => ({ count: 1 }),
    },
    lesson: { count: async () => 1 },
    enrollment: { upsert: async () => ({}) },
    auditEvent: { create: async () => ({}) },
  } as unknown as PrismaClient;

  const result = await new PrismaCommerceService(fakePrisma).createCheckoutOrder(
    { ...enabledConfig, paymentsEnabled: false },
    "student-1",
    "ordering-key",
  );

  assert.ok(createArgs);
  assert.deepEqual(createArgs.data.items.create.map((item) => item.position), [0, 1]);
  assert.deepEqual(createArgs.include.items.orderBy, [
    { position: { sort: "asc", nulls: "last" } },
    { id: "asc" },
  ]);
  assert.deepEqual(result.items.map((item) => item.position), [0, 1]);
});

test("PrismaCommerceService validates coupons, idempotent webhooks, payment capture, refund rules, and receipt ownership (mocked PrismaClient)", async () => {
  let paymentStatus: "PENDING" | "CAPTURED" | "FAILED" | "REFUND_PENDING" | "PARTIALLY_REFUNDED" | "REFUNDED" = "PENDING";
  const webhookEvents = new Map<string, {
    id: string;
    payloadHash: string;
    processingResult: string;
    processingLockUntil: Date | null;
  }>();
  let refundStatus = "PENDING_PROVIDER";
  let refundedPaise = 0n;
  let orderStatus = "PAYMENT_PENDING";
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
      findUnique: async () => ({
        id: "pay-1",
        orderId: "ord-1",
        userId: "u1",
        providerOrderId: "order_rzp_1",
        providerPaymentId: "pay_rzp_1",
        amountPaise: 50000n,
        refundedPaise,
        status: paymentStatus,
      }),
      findUniqueOrThrow: async () => ({ id: "pay-1", orderId: "ord-1", status: paymentStatus }),
      updateMany: async ({
        where,
        data,
      }: {
        where: { status?: string; refundedPaise?: bigint };
        data: { status?: string; lastProviderEventAt?: Date; refundedPaise?: bigint };
      }) => {
        if (where.status === "REFUND_PENDING") {
          if (paymentStatus !== "REFUND_PENDING" || where.refundedPaise !== refundedPaise) return { count: 0 };
          if (data.status) paymentStatus = data.status as typeof paymentStatus;
          if (data.refundedPaise !== undefined) refundedPaise = data.refundedPaise;
          return { count: 1 };
        }
        if (paymentStatus !== "PENDING") return { count: 0 };
        if (data.status) paymentStatus = data.status as typeof paymentStatus;
        if (data.status === "CAPTURED") capturedCount++;
        return { count: 1 };
      },
    },
    order: {
      update: async ({ data }: { data: { status: string } }) => {
        orderStatus = data.status;
        return { id: "ord-1", orderNumber: "LSO-1", userId: "u1", items: [{ courseId: "course-1", tenantId: "org-1" }] };
      },
      findUnique: async () => ({
        id: "ord-1",
        orderNumber: "LSO-1",
        userId: "u1",
        status: orderStatus,
        items: [{ courseId: "course-1", tenantId: "org-1" }],
      }),
      updateMany: async ({ data }: { data: { status: string } }) => {
        orderStatus = data.status;
        return { count: 1 };
      },
      findFirst: async ({ where }: { where: { userId: string; orderNumber?: string; id?: string } }) => {
        if (where.userId !== "u1") return null;
        return { id: "ord-1", orderNumber: "LSO-1", userId: "u1", paymentId: "pay-1", paidAt: new Date(), items: [{ courseId: "course-1", tenantId: "org-1", refundWindowDays: 7 }] };
      },
    },
    lesson: { count: async () => 3 },
    lessonProgress: { count: async () => 1 },
    enrollment: {
      upsert: async () => ({}),
      updateMany: async () => ({ count: 1 }),
    },
    auditEvent: { create: async () => ({}) },
    refund: {
      findUnique: async () => ({
        id: "refund-1",
        orderId: "ord-1",
        paymentId: "pay-1",
        userId: "u1",
        amountPaise: 50000n,
        status: refundStatus,
      }),
      updateMany: async ({ data }: { data: { status: string } }) => {
        refundStatus = data.status;
        return { count: 1 };
      },
    },
    webhookEvent: {
      findUnique: async ({ where }: { where: { provider_eventId: { eventId: string } } }) =>
        webhookEvents.get(where.provider_eventId.eventId) ?? null,
      create: async ({ data }: { data: { eventId: string; payloadHash: string } }) => {
        const event = {
          id: `we-${data.eventId}`,
          payloadHash: data.payloadHash,
          processingResult: "processing",
          processingLockUntil: new Date(Date.now() + 60_000),
        };
        webhookEvents.set(data.eventId, event);
        return event;
      },
      updateMany: async () => ({ count: 0 }),
      findUniqueOrThrow: async ({ where }: { where: { id: string } }) =>
        [...webhookEvents.values()].find((item) => item.id === where.id),
      update: async ({
        where,
        data,
      }: {
        where: { id: string };
        data: { processingResult?: string; processingLockUntil?: Date | null };
      }) => {
        const event = [...webhookEvents.values()].find((item) => item.id === where.id);
        if (event && data.processingResult) event.processingResult = data.processingResult;
        if (event && data.processingLockUntil !== undefined) event.processingLockUntil = data.processingLockUntil;
        return event;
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

  const activeBody = Buffer.from(JSON.stringify({ event: "payment.failed", payload: { payment: { entity: { order_id: "order_rzp_1" } } } }));
  webhookEvents.set("evt_active", {
    id: "we-evt_active",
    payloadHash: createHash("sha256").update(activeBody).digest("hex"),
    processingResult: "processing",
    processingLockUntil: new Date(Date.now() + 60_000),
  });
  const activeSig = createHmac("sha256", enabledConfig.razorpayWebhookSecret!).update(activeBody).digest("hex");
  assert.deepEqual(await service.processRazorpayWebhook(enabledConfig, activeBody, activeSig, "evt_active"), { accepted: true, duplicate: true });

  const failedBody = Buffer.from(JSON.stringify({ event: "payment.failed", payload: { payment: { entity: { id: "pay_rzp_1", order_id: "order_rzp_1" } } } }));
  const failedSig = createHmac("sha256", enabledConfig.razorpayWebhookSecret!).update(failedBody).digest("hex");
  assert.deepEqual(await service.processRazorpayWebhook(enabledConfig, failedBody, failedSig, "evt_failed"), { accepted: true, duplicate: false });
  assert.equal(paymentStatus, "PENDING");
  assert.equal(capturedCount, 0);

  // A later capture remains valid after an earlier failed payment attempt.
  const rawBody = Buffer.from(JSON.stringify({ event: "payment.captured", payload: { payment: { entity: { id: "pay_rzp_1", order_id: "order_rzp_1", amount: 50000, currency: "INR" } } } }));
  const validSig = createHmac("sha256", enabledConfig.razorpayWebhookSecret!).update(rawBody).digest("hex");
  const firstWebhook = await service.processRazorpayWebhook(enabledConfig, rawBody, validSig, "evt_1");
  assert.deepEqual(firstWebhook, { accepted: true, duplicate: false });
  assert.equal(paymentStatus, "CAPTURED");
  assert.equal(capturedCount, 1);

  const dupWebhook = await service.processRazorpayWebhook(enabledConfig, rawBody, validSig, "evt_1");
  assert.deepEqual(dupWebhook, { accepted: true, duplicate: true });
  assert.equal(capturedCount, 1);

  // Refunds are still rejected when course content has already been used.
  await assert.rejects(
    () => service.requestRefund("u1", "ord-1", "Want refund"),
    (e: unknown) => e instanceof PrismaCommerceError && e.code === "COURSE_ALREADY_USED",
  );

  const refundBody = Buffer.from(JSON.stringify({
    event: "refund.processed",
    payload: {
      refund: { entity: { id: "refund_rzp_1", payment_id: "pay_rzp_1", amount: 50000 } },
    },
  }));
  const refundSig = createHmac("sha256", enabledConfig.razorpayWebhookSecret!).update(refundBody).digest("hex");
  paymentStatus = "REFUND_PENDING";
  orderStatus = "REFUND_PENDING";
  assert.deepEqual(await service.processRazorpayWebhook(enabledConfig, refundBody, refundSig, "evt_refund"), { accepted: true, duplicate: false });
  assert.equal(refundStatus, "SUCCEEDED");
  assert.equal(paymentStatus, "REFUNDED");
  assert.equal(refundedPaise, 50000n);
  assert.equal(orderStatus, "REFUNDED");

  const lateFailureBody = Buffer.from(JSON.stringify({
    event: "refund.failed",
    payload: {
      refund: { entity: { id: "refund_rzp_1", payment_id: "pay_rzp_1", amount: 50000 } },
    },
  }));
  const lateFailureSig = createHmac("sha256", enabledConfig.razorpayWebhookSecret!).update(lateFailureBody).digest("hex");
  assert.deepEqual(await service.processRazorpayWebhook(enabledConfig, lateFailureBody, lateFailureSig, "evt_refund_late_failure"), { accepted: true, duplicate: false });
  assert.equal(refundStatus, "SUCCEEDED");
  assert.equal(paymentStatus, "REFUNDED");

  // Receipt/order ownership enforced
  assert.equal((await service.orderDetails("u1", "LSO-1")).orderNumber, "LSO-1");
  await assert.rejects(() => service.orderDetails("u2", "LSO-1"), (e: unknown) => e instanceof PrismaCommerceError && e.code === "NOT_FOUND");
});

test("manual coupon-reservation release requires payment permission and recent MFA and is one-time", async () => {
  let grantAllowed = false;
  let sessionRecent = false;
  let orderStatus = "PAYMENT_PENDING";
  let paymentStatus = "PENDING";
  let reservationStatus: "RESERVED" | "RELEASED" = "RESERVED";
  let redemptionCount = 1;
  const audits: Array<Record<string, unknown>> = [];
  const fakePrisma = {
    $transaction: async (fn: (tx: unknown) => Promise<unknown>) => fn(fakePrisma),
    platformGrant: {
      findFirst: async ({ where }: { where: { permissions: { has: string } } }) => {
        assert.equal(where.permissions.has, "payments.manage");
        return grantAllowed ? { id: "grant-1" } : null;
      },
    },
    userCredential: {
      findUnique: async () => ({ mfaEnabled: true, totpSecretEncrypted: "encrypted-secret" }),
    },
    authSession: {
      findFirst: async ({ where }: { where: { userId: string; mfaVerifiedAt: { gte: Date; lte: Date } } }) => {
        assert.equal(where.userId, "admin-1");
        assert.ok(where.mfaVerifiedAt.gte < where.mfaVerifiedAt.lte);
        return sessionRecent ? { id: "session-1" } : null;
      },
    },
    order: {
      findFirst: async ({ where }: { where: { id: string; status: string } }) =>
        where.id === "order-1" && where.status === orderStatus
          ? { id: "order-1", couponId: "coupon-1", orderNumber: "LSO-1" }
          : null,
      updateMany: async ({ where, data }: { where: { id: string; status: string }; data: { status: string } }) => {
        if (where.id !== "order-1" || orderStatus !== where.status) return { count: 0 };
        orderStatus = data.status;
        return { count: 1 };
      },
    },
    payment: {
      findFirst: async ({ where }: { where: { orderId: string; status: string } }) =>
        where.orderId === "order-1" && where.status === paymentStatus
          ? { id: "payment-1", providerOrderId: "provider-order-1" }
          : null,
      updateMany: async ({ where, data }: { where: { id: string; status: string }; data: { status: string } }) => {
        if (where.id !== "payment-1" || paymentStatus !== where.status) return { count: 0 };
        paymentStatus = data.status;
        return { count: 1 };
      },
    },
    couponRedemption: {
      findUnique: async () => ({ id: "redemption-1", couponId: "coupon-1", status: reservationStatus }),
      updateMany: async ({ where, data }: { where: { id: string; couponId: string }; data: { status: "RELEASED"; redeemedAt: null } }) => {
        if (where.id !== "redemption-1" || where.couponId !== "coupon-1" || reservationStatus !== "RESERVED") return { count: 0 };
        reservationStatus = data.status;
        return { count: 1 };
      },
    },
    coupon: {
      updateMany: async ({ where, data }: { where: { id: string; redemptionCount: { gt: number } }; data: { redemptionCount: { decrement: number } } }) => {
        if (where.id !== "coupon-1" || redemptionCount <= where.redemptionCount.gt) return { count: 0 };
        redemptionCount -= data.redemptionCount.decrement;
        return { count: 1 };
      },
    },
    auditEvent: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        audits.push(data);
        return data;
      },
    },
  } as unknown as PrismaClient;
  const service = new PrismaCommerceService(fakePrisma);
  const releaseConfig = { ...enabledConfig, platformAdminSensitiveMfaMaxAgeSeconds: 300 } as AppConfig;
  const input = {
    terminalStatusConfirmed: true as const,
    providerConfirmationReference: "case-12345",
    reason: "Provider confirms terminal cancellation.",
  };

  await assert.rejects(
    () => service.releasePendingOrderReservation(releaseConfig, "admin-1", "session-1", "order-1", input, "release-1"),
    (error: unknown) => error instanceof PrismaCommerceError && error.code === "FORBIDDEN",
  );
  assert.equal(orderStatus, "PAYMENT_PENDING");

  grantAllowed = true;
  await assert.rejects(
    () => service.releasePendingOrderReservation(releaseConfig, "admin-1", "session-1", "order-1", input, "release-1"),
    (error: unknown) => error instanceof PrismaCommerceError && error.code === "MFA_REQUIRED",
  );
  assert.equal(paymentStatus, "PENDING");

  sessionRecent = true;
  assert.deepEqual(
    await service.releasePendingOrderReservation(releaseConfig, "admin-1", "session-1", "order-1", input, "release-1"),
    { orderId: "order-1", orderNumber: "LSO-1", status: "CANCELLED" },
  );
  assert.equal(orderStatus, "CANCELLED");
  assert.equal(paymentStatus, "FAILED");
  assert.equal(reservationStatus, "RELEASED");
  assert.equal(redemptionCount, 0);
  assert.equal(audits.length, 1);
  assert.equal(audits[0]?.actorId, "admin-1");
  assert.equal(audits[0]?.action, "payment.order_reservation_released");

  await assert.rejects(
    () => service.releasePendingOrderReservation(releaseConfig, "admin-1", "session-1", "order-1", input, "release-duplicate"),
    (error: unknown) => error instanceof PrismaCommerceError && error.code === "ORDER_NOT_RELEASEABLE",
  );
  assert.equal(redemptionCount, 0);
  assert.equal(audits.length, 1);
});
