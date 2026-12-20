import assert from "node:assert/strict";
import { createHash, createHmac, randomUUID } from "node:crypto";
import { after, afterEach, test } from "node:test";
import type { AppConfig } from "../../src/config/env.js";
import { PrismaCommerceError, PrismaCommerceService } from "../../src/services/prisma-commerce.service.js";
import { createPostgresTestPrisma, uniqueTestEmail } from "./postgres-test-helper.js";

const prisma = createPostgresTestPrisma("PG_COURSE_TEST_URL");
const runId = randomUUID();
const userIds = new Set<string>();
const organizationIds = new Set<string>();
const courseIds = new Set<string>();
const couponIds = new Set<string>();
const orderIds = new Set<string>();
const eventIds = new Set<string>();

after(async () => prisma.$disconnect());

afterEach(async () => {
  const users = [...userIds];
  const organizations = [...organizationIds];
  const courses = [...courseIds];
  const coupons = [...couponIds];
  const orders = [...orderIds];

  if (orders.length) {
    await prisma.auditEvent.deleteMany({ where: { resourceId: { in: orders } } });
    await prisma.refund.deleteMany({ where: { orderId: { in: orders } } });
    await prisma.couponRedemption.deleteMany({ where: { orderId: { in: orders } } });
    await prisma.orderItem.deleteMany({ where: { orderId: { in: orders } } });
    await prisma.payment.deleteMany({ where: { orderId: { in: orders } } });
    await prisma.order.deleteMany({ where: { id: { in: orders } } });
  }
  if (eventIds.size) {
    await prisma.webhookEvent.deleteMany({ where: { provider: "razorpay", eventId: { in: [...eventIds] } } });
  }
  if (coupons.length) await prisma.coupon.deleteMany({ where: { id: { in: coupons } } });
  if (courses.length) await prisma.course.deleteMany({ where: { id: { in: courses } } });
  if (organizations.length) await prisma.organization.deleteMany({ where: { id: { in: organizations } } });
  if (users.length) {
    await prisma.auditEvent.deleteMany({ where: { actorId: { in: users } } });
    await prisma.authSession.deleteMany({ where: { userId: { in: users } } });
    await prisma.userCredential.deleteMany({ where: { userId: { in: users } } });
    await prisma.platformGrant.deleteMany({ where: { userId: { in: users } } });
    await prisma.user.deleteMany({ where: { id: { in: users } } });
  }

  userIds.clear();
  organizationIds.clear();
  courseIds.clear();
  couponIds.clear();
  orderIds.clear();
  eventIds.clear();
});

async function createUser(label: string) {
  const user = await prisma.user.create({
    data: {
      emailNormalized: uniqueTestEmail(`${label}-${runId}`),
      displayName: label,
      status: "active",
    },
  });
  userIds.add(user.id);
  return user;
}

test("PostgreSQL preserves coupon capacity after payment failure and releases it once with authorization", async () => {
  const admin = await createUser("Commerce Admin");
  const instructor = await createUser("Commerce Instructor");
  const outsider = await createUser("Commerce Outsider");
  const now = new Date();
  const organization = await prisma.organization.create({
    data: {
      name: `Commerce Org ${runId}`,
      slug: `commerce-org-${runId}`,
      kind: "institution",
      status: "active",
      createdBy: admin.id,
    },
  });
  organizationIds.add(organization.id);
  const course = await prisma.course.create({
    data: {
      ownerScope: "organization",
      tenantId: organization.id,
      ownerId: instructor.id,
      createdBy: admin.id,
      title: "Commerce Test Course",
      slug: `commerce-${runId}`,
      shortDescription: "Test course",
      description: "Isolated commerce integration fixture",
      category: "Testing",
      difficulty: "beginner",
      status: "published",
      pricingMode: "PAID",
      pricePaise: 50_000n,
    },
  });
  courseIds.add(course.id);
  const coupon = await prisma.coupon.create({
    data: {
      code: `TEST-${runId}`,
      discountType: "fixed_paise",
      discountValue: 1_000n,
      startsAt: new Date(now.getTime() - 60_000),
      endsAt: new Date(now.getTime() + 3_600_000),
      maxRedemptions: 1,
      redemptionCount: 1,
      perUserLimit: 1,
      createdBy: admin.id,
    },
  });
  couponIds.add(coupon.id);
  const order = await prisma.order.create({
    data: {
      orderNumber: `LSO-${runId}`,
      idempotencyKey: `commerce-${runId}`,
      userId: admin.id,
      currency: "INR",
      subtotalPaise: 50_000n,
      couponDiscountPaise: 1_000n,
      totalPaise: 49_000n,
      couponId: coupon.id,
      couponCode: coupon.code,
      status: "PAYMENT_PENDING",
      items: {
        create: [{
          position: 0,
          courseId: course.id,
          tenantId: organization.id,
          instructorId: instructor.id,
          titleSnapshot: course.title,
          slugSnapshot: course.slug,
          unitPricePaise: 50_000n,
          discountPaise: 1_000n,
          platformFeePaise: 2_450n,
          instructorNetPaise: 46_550n,
          refundWindowDays: 7,
        }],
      },
    },
  });
  orderIds.add(order.id);
  const providerOrderId = `provider-order-${runId}`;
  await prisma.payment.create({
    data: {
      orderId: order.id,
      userId: admin.id,
      provider: "razorpay",
      providerOrderId,
      amountPaise: 49_000n,
      currency: "INR",
      status: "PENDING",
    },
  });
  await prisma.couponRedemption.create({
    data: { couponId: coupon.id, userId: admin.id, orderId: order.id, status: "RESERVED" },
  });
  await prisma.userCredential.create({
    data: {
      userId: admin.id,
      passwordHash: "fixture-password-hash",
      passwordChangedAt: now,
      mfaEnabled: true,
      totpSecretEncrypted: "fixture-encrypted-totp",
    },
  });
  await prisma.platformGrant.create({
    data: {
      userId: admin.id,
      roleKey: "PLATFORM_ADMIN",
      permissions: ["payments.manage"],
      startsAt: new Date(now.getTime() - 60_000),
      expiresAt: new Date(now.getTime() + 3_600_000),
    },
  });
  const validSession = await prisma.authSession.create({
    data: {
      userId: admin.id,
      tokenHash: createHash("sha256").update(randomUUID()).digest("hex"),
      csrfTokenHash: createHash("sha256").update(randomUUID()).digest("hex"),
      lastSeenAt: now,
      expiresAt: new Date(now.getTime() + 3_600_000),
      absoluteExpiresAt: new Date(now.getTime() + 7_200_000),
      mfaVerifiedAt: now,
    },
  });
  const staleSession = await prisma.authSession.create({
    data: {
      userId: admin.id,
      tokenHash: createHash("sha256").update(randomUUID()).digest("hex"),
      csrfTokenHash: createHash("sha256").update(randomUUID()).digest("hex"),
      lastSeenAt: now,
      expiresAt: new Date(now.getTime() + 3_600_000),
      absoluteExpiresAt: new Date(now.getTime() + 7_200_000),
      mfaVerifiedAt: new Date(now.getTime() - 600_000),
    },
  });

  const service = new PrismaCommerceService(prisma);
  const config = {
    paymentsEnabled: true,
    razorpayWebhookSecret: "isolated-integration-test-webhook-secret",
    platformAdminSensitiveMfaMaxAgeSeconds: 300,
  } as AppConfig;
  const failedEventId = `failed-${runId}`;
  eventIds.add(failedEventId);
  const failedBody = Buffer.from(JSON.stringify({
    event: "payment.failed",
    payload: { payment: { entity: { order_id: providerOrderId } } },
  }));
  const failedSignature = createHmac("sha256", config.razorpayWebhookSecret!)
    .update(failedBody)
    .digest("hex");
  await service.processRazorpayWebhook(config, failedBody, failedSignature, failedEventId);

  assert.equal((await prisma.payment.findFirst({ where: { orderId: order.id } }))?.status, "PENDING");
  assert.equal((await prisma.order.findUnique({ where: { id: order.id } }))?.status, "PAYMENT_PENDING");
  assert.equal((await prisma.coupon.findUnique({ where: { id: coupon.id } }))?.redemptionCount, 1);
  assert.equal((await prisma.couponRedemption.findUnique({ where: { orderId: order.id } }))?.status, "RESERVED");

  const releaseInput = {
    terminalStatusConfirmed: true as const,
    providerConfirmationReference: "test-provider-case",
    reason: "Isolated provider fixture confirms terminal cancellation.",
  };
  await assert.rejects(
    () => service.releasePendingOrderReservation(config, outsider.id, validSession.id, order.id, releaseInput, `release-denied-${runId}`),
    (error: unknown) => error instanceof PrismaCommerceError && error.code === "FORBIDDEN",
  );
  await assert.rejects(
    () => service.releasePendingOrderReservation(config, admin.id, staleSession.id, order.id, releaseInput, `release-stale-${runId}`),
    (error: unknown) => error instanceof PrismaCommerceError && error.code === "MFA_REQUIRED",
  );

  const concurrentReleases = await Promise.allSettled([
    service.releasePendingOrderReservation(config, admin.id, validSession.id, order.id, releaseInput, `release-a-${runId}`),
    service.releasePendingOrderReservation(config, admin.id, validSession.id, order.id, releaseInput, `release-b-${runId}`),
  ]);
  assert.equal(concurrentReleases.filter((result) => result.status === "fulfilled").length, 1);
  assert.equal((await prisma.payment.findFirst({ where: { orderId: order.id } }))?.status, "FAILED");
  assert.equal((await prisma.order.findUnique({ where: { id: order.id } }))?.status, "CANCELLED");
  assert.equal((await prisma.coupon.findUnique({ where: { id: coupon.id } }))?.redemptionCount, 0);
  assert.equal((await prisma.couponRedemption.findUnique({ where: { orderId: order.id } }))?.status, "RELEASED");
  assert.equal(await prisma.auditEvent.count({
    where: { actorId: admin.id, resourceId: order.id, action: "payment.order_reservation_released" },
  }), 1);
});
