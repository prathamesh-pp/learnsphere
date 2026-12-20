import { createHash, randomUUID } from "node:crypto";
import { Prisma, type PrismaClient } from "@prisma/client";
import type { AppConfig } from "../config/env.js";
import { getPaymentProvider, verifyCheckoutSignature, verifyWebhookSignature } from "./payment-provider.service.js";

export class PrismaCommerceError extends Error {
  constructor(readonly status: number, readonly code: string) {
    super(code);
    this.name = "PrismaCommerceError";
  }
}

const orderNo = () => `LSO-${randomUUID().replaceAll("-", "").slice(0, 20).toUpperCase()}`;
const isUniqueConstraintError = (error: unknown) =>
  error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";

export function computeCurrentPricePaise(course: {
  pricingMode: string;
  pricePaise: bigint | number;
  originalPricePaise?: bigint | number | null;
  offerStartsAt?: Date | null;
  offerEndsAt?: Date | null;
}): number {
  if (course.pricingMode !== "PAID") return 0;
  const price = Number(course.pricePaise);
  const orig = course.originalPricePaise != null ? Number(course.originalPricePaise) : null;
  const now = new Date();
  const future = Boolean(course.offerStartsAt && course.offerStartsAt > now);
  const active = Boolean(orig !== null && orig > price && !future && (!course.offerEndsAt || course.offerEndsAt > now));
  return future ? (orig ?? price) : active ? price : (orig ?? price);
}

export class PrismaCommerceService {
  constructor(private readonly prisma: PrismaClient) {}

  async instructorRevenue(actorId: string, courseId: string) {
    const course = await this.prisma.course.findFirst({
      where: { id: courseId, ownerScope: "organization", ownerId: actorId },
      select: { id: true },
    });
    if (!course) throw new PrismaCommerceError(404, "NOT_FOUND");
    const totalsRows = await this.prisma.orderItem.findMany({
      where: { courseId, order: { status: { in: ["PAID", "PARTIALLY_REFUNDED", "REFUNDED"] } } },
      include: { order: { include: { payment: true } } },
    });
    const totals = totalsRows.reduce((acc, item) => {
      const payment = item.order.payment;
      if (!payment) return acc;
      const refundShare = payment.amountPaise > 0n
        ? (payment.refundedPaise * item.instructorNetPaise) / payment.amountPaise
        : 0n;
      acc.sales += 1;
      acc.gross += item.unitPricePaise - item.discountPaise;
      acc.refunds += refundShare;
      acc.net += item.instructorNetPaise - refundShare;
      return acc;
    }, { sales: 0, gross: 0n, refunds: 0n, net: 0n });
    const orders = await this.prisma.order.findMany({
      where: {
        status: { in: ["PAID", "PARTIALLY_REFUNDED", "REFUNDED"] },
        items: { some: { courseId } },
      },
      orderBy: { paidAt: "desc" },
      take: 200,
      include: { items: { where: { courseId } }, payment: true },
    });
    let grossPaise = 0n;
    let refundsPaise = 0n;
    let netRevenuePaise = 0n;
    const recentTransactions = orders.flatMap((order) => {
      const item = order.items[0];
      const payment = order.payment;
      if (!item || !payment) return [];
      const refundShare = payment.amountPaise > 0n
        ? (payment.refundedPaise * item.instructorNetPaise) / payment.amountPaise
        : 0n;
      const itemGross = item.unitPricePaise - item.discountPaise;
      grossPaise += itemGross;
      refundsPaise += refundShare;
      netRevenuePaise += item.instructorNetPaise - refundShare;
      return [{
        orderNumber: order.orderNumber,
        paidAt: order.paidAt,
        grossPaise: Number(itemGross),
        platformFeePaise: Number(item.platformFeePaise),
        capturedNetPaise: Number(item.instructorNetPaise),
        refundedNetPaise: Number(refundShare),
        netPaise: Number(item.instructorNetPaise - refundShare),
        status: payment.status,
      }];
    });
    return {
      courseId,
      currency: "INR",
      capturedSales: totals.sales,
      grossPaise: Number(totals.gross),
      refundsPaise: Number(totals.refunds),
      netRevenuePaise: Number(totals.net),
      withdrawablePaise: 0,
      payoutAvailable: false,
      recentTransactions,
    };
  }

  async getCart(userId: string) {
    const rows = await this.prisma.cartItem.findMany({
      where: { userId },
      include: { course: true },
      orderBy: { addedAt: "asc" },
    });
    const validRows = rows.filter(
      (r) => r.course.ownerScope === "organization" && r.course.status === "published" && r.course.pricingAvailable,
    );
    const items = validRows.map((r) => ({
      courseId: r.course.id,
      title: r.course.title,
      slug: r.course.slug,
      currentPricePaise: computeCurrentPricePaise(r.course),
      currency: "INR",
    }));
    return { items, subtotalPaise: items.reduce((sum, i) => sum + i.currentPricePaise, 0), currency: "INR" };
  }

  async addCartItem(userId: string, courseId: string) {
    const course = await this.prisma.course.findFirst({
      where: { id: courseId, ownerScope: "organization", status: "published", pricingAvailable: true },
    });
    if (!course || !course.tenantId) throw new PrismaCommerceError(404, "NOT_FOUND");
    const enrolled = await this.prisma.enrollment.findFirst({
      where: { studentId: userId, courseId: course.id, status: { in: ["active", "completed"] } },
      select: { id: true },
    });
    if (enrolled) throw new PrismaCommerceError(409, "ALREADY_ENROLLED");
    const existing = await this.prisma.cartItem.findUnique({ where: { userId_courseId: { userId, courseId: course.id } } });
    if (!existing) {
      const count = await this.prisma.cartItem.count({ where: { userId } });
      if (count >= 20) throw new PrismaCommerceError(422, "CART_LIMIT_REACHED");
      await this.prisma.cartItem.create({ data: { userId, courseId: course.id } });
    }
    return this.getCart(userId);
  }

  async removeCartItem(userId: string, courseId: string) {
    await this.prisma.cartItem.deleteMany({ where: { userId, courseId } });
    return this.getCart(userId);
  }

  private async evaluateCoupon(
    tx: Prisma.TransactionClient,
    userId: string,
    courses: Array<{ id: string; tenantId: string | null }>,
    subtotal: number,
    code?: string,
  ) {
    if (!code?.trim()) return { coupon: null, discount: 0 };
    if (subtotal < 1) throw new PrismaCommerceError(422, "COUPON_INVALID");
    const now = new Date();
    const normalized = code.trim().toUpperCase();
    const tenants = [...new Set(courses.map((c) => c.tenantId).filter(Boolean))] as string[];
    const coupon = await tx.coupon.findFirst({
      where: {
        code: normalized,
        active: true,
        startsAt: { lte: now },
        endsAt: { gt: now },
        OR: [{ tenantId: null }, { tenantId: { in: tenants } }],
      },
      include: { eligibleCourses: { select: { courseId: true } } },
    });
    if (!coupon) throw new PrismaCommerceError(422, "COUPON_INVALID");
    if (
      (coupon.eligibleCourses.length > 0 &&
        courses.some((c) => !coupon.eligibleCourses.some((ec) => ec.courseId === c.id))) ||
      (coupon.tenantId && courses.some((c) => c.tenantId !== coupon.tenantId)) ||
      (coupon.maxRedemptions != null && coupon.redemptionCount >= coupon.maxRedemptions)
    ) {
      throw new PrismaCommerceError(422, "COUPON_INVALID");
    }
    const prior = await tx.couponRedemption.count({
      where: {
        couponId: coupon.id,
        userId,
        OR: [{ status: null }, { status: { in: ["RESERVED", "REDEEMED"] } }],
      },
    });
    if (prior >= coupon.perUserLimit) throw new PrismaCommerceError(409, "COUPON_LIMIT_REACHED");

    const val = Number(coupon.discountValue);
    const discount = coupon.discountType === "percentage" ? Math.floor((subtotal * val) / 100) : Math.min(subtotal, val);
    if (discount >= subtotal) throw new PrismaCommerceError(422, "COUPON_TOTAL_ZERO");
    return { coupon, discount };
  }

  async quoteCart(userId: string, couponCode?: string) {
    const cartRows = await this.prisma.cartItem.findMany({
      where: { userId },
      include: { course: true },
      orderBy: { addedAt: "asc" },
    });
    const courses = cartRows
      .map((r) => r.course)
      .filter((c) => c.ownerScope === "organization" && c.status === "published" && c.pricingAvailable);
    const subtotalPaise = courses.reduce((sum, c) => sum + computeCurrentPricePaise(c), 0);
    const { coupon, discount } = await this.evaluateCoupon(this.prisma, userId, courses, subtotalPaise, couponCode);
    return {
      subtotalPaise,
      discountPaise: discount,
      totalPaise: Math.max(0, subtotalPaise - discount),
      couponCode: coupon?.code ?? null,
      currency: "INR",
    };
  }

  async createCheckoutOrder(config: AppConfig, userId: string, idempotencyKey: string, couponCode?: string, requestId = "checkout") {
    const existing = await this.prisma.order.findUnique({
      where: { userId_idempotencyKey: { userId, idempotencyKey } },
      include: { items: { orderBy: [{ position: { sort: "asc", nulls: "last" } }, { id: "asc" }] } },
    });
    if (existing) return existing;

    return this.prisma.$transaction(async (tx) => {
      const cartRows = await tx.cartItem.findMany({
        where: { userId },
        include: { course: true },
        orderBy: [{ addedAt: "asc" }, { id: "asc" }],
      });
      const courses = cartRows
        .map((r) => r.course)
        .filter((c) => c.ownerScope === "organization" && c.status === "published" && c.pricingAvailable && c.tenantId);
      if (!courses.length) throw new PrismaCommerceError(422, "CART_EMPTY");

      const subtotalPaise = courses.reduce((sum, c) => sum + computeCurrentPricePaise(c), 0);
      const { coupon, discount } = await this.evaluateCoupon(tx, userId, courses, subtotalPaise, couponCode);
      const totalPaise = subtotalPaise - discount;
      if (totalPaise > 0 && !config.paymentsEnabled) throw new PrismaCommerceError(503, "PAYMENTS_DISABLED");

      const order = await tx.order.create({
        data: {
          orderNumber: orderNo(),
          idempotencyKey,
          userId,
          currency: "INR",
          subtotalPaise: BigInt(subtotalPaise),
          couponDiscountPaise: BigInt(discount),
          totalPaise: BigInt(totalPaise),
          couponId: coupon?.id ?? null,
          couponCode: coupon?.code ?? null,
          status: totalPaise === 0 ? "PAID" : "PAYMENT_PENDING",
          paidAt: totalPaise === 0 ? new Date() : null,
          items: {
            create: courses.map((c, position) => {
              const unit = computeCurrentPricePaise(c);
              const itemDiscount = subtotalPaise > 0 ? Math.floor((unit * discount) / subtotalPaise) : 0;
              const netAfterDiscount = Math.max(0, unit - itemDiscount);
              const platformFee = Math.floor((netAfterDiscount * config.platformFeeBps) / 10000);
              return {
                position,
                courseId: c.id,
                tenantId: c.tenantId!,
                instructorId: c.ownerId,
                titleSnapshot: c.title,
                slugSnapshot: c.slug,
                unitPricePaise: BigInt(unit),
                discountPaise: BigInt(itemDiscount),
                platformFeePaise: BigInt(platformFee),
                instructorNetPaise: BigInt(netAfterDiscount - platformFee),
                refundWindowDays: c.refundWindowDays,
              };
            }),
          },
        },
        include: { items: { orderBy: [{ position: { sort: "asc", nulls: "last" } }, { id: "asc" }] } },
      });

      if (coupon) {
        const incremented = await tx.coupon.updateMany({
          where: { id: coupon.id, ...(coupon.maxRedemptions != null ? { redemptionCount: { lt: coupon.maxRedemptions } } : {}) },
          data: { redemptionCount: { increment: 1 } },
        });
        if (incremented.count !== 1) throw new PrismaCommerceError(409, "COUPON_LIMIT_REACHED");
        await tx.couponRedemption.create({
          data: {
            couponId: coupon.id,
            userId,
            orderId: order.id,
            status: totalPaise === 0 ? "REDEEMED" : "RESERVED",
            redeemedAt: totalPaise === 0 ? new Date() : null,
          },
        });
      }

      if (totalPaise === 0) {
        await this.fulfillOrderItems(tx, order.items, userId, order.id, order.orderNumber, requestId);
        return order;
      }

      await tx.payment.create({
        data: {
          orderId: order.id,
          userId,
          provider: "razorpay",
          amountPaise: BigInt(totalPaise),
          currency: "INR",
          status: "PENDING",
        },
      });
      return order;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  }

  private async fulfillOrderItems(
    tx: Prisma.TransactionClient,
    items: Array<{ courseId: string; tenantId: string }>,
    userId: string,
    orderId: string,
    orderNumber: string,
    requestId: string,
  ) {
    for (const item of items) {
      const totalLessons = await tx.lesson.count({ where: { tenantId: item.tenantId, courseId: item.courseId, status: "published" } });
      if (totalLessons < 1) throw new PrismaCommerceError(409, "COURSE_UNAVAILABLE");
      await tx.enrollment.upsert({
        where: { tenantId_courseId_studentId: { tenantId: item.tenantId, courseId: item.courseId, studentId: userId } },
        create: { tenantId: item.tenantId, courseId: item.courseId, studentId: userId, status: "active", totalLessons, completedLessons: 0, progressPercent: 0 },
        update: { status: "active", totalLessons },
      });
      await tx.auditEvent.create({
        data: { tenantId: item.tenantId, actorId: userId, action: "order.course.purchased", resourceType: "order", resourceId: orderId, requestId, metadata: { courseId: item.courseId, orderNumber } },
      });
      await tx.cartItem.deleteMany({ where: { userId, courseId: item.courseId } });
    }
  }

  async verifyCheckout(config: AppConfig, userId: string, input: { providerOrderId: string; providerPaymentId: string; signature: string }) {
    const provider = getPaymentProvider(config);
    if (!provider || !config.razorpayKeySecret) throw new PrismaCommerceError(503, "PAYMENTS_DISABLED");
    const payment = await this.prisma.payment.findFirst({ where: { providerOrderId: input.providerOrderId, userId } });
    if (!payment) throw new PrismaCommerceError(404, "NOT_FOUND");
    if (!verifyCheckoutSignature(input.providerOrderId, input.providerPaymentId, input.signature, config.razorpayKeySecret)) {
      throw new PrismaCommerceError(400, "SIGNATURE_INVALID");
    }
    const remote = await provider.fetchPayment(input.providerPaymentId);
    if (
      remote.id !== input.providerPaymentId ||
      remote.order_id !== input.providerOrderId ||
      BigInt(remote.amount) !== payment.amountPaise ||
      remote.currency !== "INR" ||
      remote.status !== "captured" ||
      !remote.captured
    ) {
      throw new PrismaCommerceError(409, "PAYMENT_NOT_CAPTURED");
    }
    return this.capturePayment(input.providerOrderId, input.providerPaymentId, remote.amount, remote.currency, `checkout:${payment.orderId}`, new Date());
  }

  async capturePayment(providerOrderId: string, providerPaymentId: string, amountPaise: number, currency: string, requestId: string, capturedAt: Date) {
    return this.prisma.$transaction(async (tx) => {
      const payment = await tx.payment.findUnique({ where: { providerOrderId } });
      if (!payment) throw new PrismaCommerceError(404, "NOT_FOUND");
      if (payment.status !== "PENDING") return payment;
      if (BigInt(amountPaise) !== payment.amountPaise || currency !== "INR") throw new PrismaCommerceError(409, "PAYMENT_AMOUNT_MISMATCH");

      const claimed = await tx.payment.updateMany({
        where: { id: payment.id, status: "PENDING" },
        data: { status: "CAPTURED", providerPaymentId, capturedAt, lastProviderEventAt: capturedAt },
      });
      if (claimed.count !== 1) return tx.payment.findUniqueOrThrow({ where: { id: payment.id } });

      const order = await tx.order.update({
        where: { id: payment.orderId },
        data: { status: "PAID", paidAt: capturedAt, paymentId: payment.id },
        include: { items: { orderBy: [{ position: { sort: "asc", nulls: "last" } }, { id: "asc" }] } },
      });
      if (order.couponId) {
        const redemption = await tx.couponRedemption.updateMany({
          where: {
            orderId: order.id,
            couponId: order.couponId,
            OR: [{ status: "RESERVED" }, { status: null }],
          },
          data: { status: "REDEEMED", redeemedAt: capturedAt },
        });
        if (redemption.count !== 1) throw new PrismaCommerceError(409, "COUPON_RESERVATION_MISSING");
      }
      await this.fulfillOrderItems(tx, order.items, order.userId, order.id, order.orderNumber, requestId);
      return tx.payment.findUniqueOrThrow({ where: { id: payment.id } });
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  }

  private async claimWebhookEvent(eventId: string, eventType: string, payloadHash: string) {
    const now = new Date();
    const processingLockUntil = new Date(now.getTime() + 60_000);
    const uniqueKey = { provider_eventId: { provider: "razorpay" as const, eventId } };
    const claimExisting = async (existing: NonNullable<Awaited<ReturnType<typeof this.prisma.webhookEvent.findUnique>>>) => {
      if (existing.payloadHash !== payloadHash || existing.processingResult === "processed") return null;
      const claimed = await this.prisma.webhookEvent.updateMany({
        where: {
          id: existing.id,
          payloadHash,
          OR: [
            { processingResult: { in: ["failed", "received"] } },
            {
              processingResult: "processing",
              OR: [{ processingLockUntil: null }, { processingLockUntil: { lte: now } }],
            },
          ],
        },
        data: { processingResult: "processing", processingLockUntil, processedAt: null },
      });
      if (claimed.count !== 1) return null;
      return this.prisma.webhookEvent.findUniqueOrThrow({ where: { id: existing.id } });
    };

    const existing = await this.prisma.webhookEvent.findUnique({ where: uniqueKey });
    if (existing) return claimExisting(existing);

    try {
      return await this.prisma.webhookEvent.create({
        data: {
          provider: "razorpay",
          eventId,
          eventType,
          payloadHash,
          processingResult: "processing",
          processingLockUntil,
        },
      });
    } catch (error) {
      if (!isUniqueConstraintError(error)) throw error;
      const raced = await this.prisma.webhookEvent.findUnique({ where: uniqueKey });
      return raced ? claimExisting(raced) : null;
    }
  }

  private async settleRefund(
    providerRefundId: string,
    state: "SUCCEEDED" | "FAILED",
    amountPaise: number,
    providerPaymentId: string,
    requestId: string,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const refund = await tx.refund.findUnique({ where: { providerRefundId } });
      if (!refund || ["SUCCEEDED", "FAILED", "REJECTED"].includes(refund.status)) return;

      const [payment, order] = await Promise.all([
        tx.payment.findUnique({ where: { id: refund.paymentId } }),
        tx.order.findUnique({
          where: { id: refund.orderId },
          include: { items: { select: { courseId: true, tenantId: true } } },
        }),
      ]);
      if (
        !payment ||
        !order ||
        payment.providerPaymentId !== providerPaymentId ||
        refund.amountPaise !== BigInt(amountPaise) ||
        order.status !== "REFUND_PENDING" ||
        order.items.length === 0
      ) {
        throw new PrismaCommerceError(409, "REFUND_MISMATCH");
      }

      const now = new Date();
      const settled = await tx.refund.updateMany({
        where: { id: refund.id, status: { in: ["REQUESTED", "PROCESSING", "PENDING_PROVIDER"] } },
        data: { status: state, settledAt: now },
      });
      if (settled.count !== 1) return;

      const refundedPaise = state === "SUCCEEDED" ? payment.refundedPaise + BigInt(amountPaise) : payment.refundedPaise;
      if (refundedPaise > payment.amountPaise) throw new PrismaCommerceError(409, "REFUND_OVER_CAPTURED");
      const fullyRefunded = refundedPaise === payment.amountPaise;
      const paymentStatus = state === "SUCCEEDED"
        ? fullyRefunded ? "REFUNDED" : "PARTIALLY_REFUNDED"
        : payment.refundedPaise > 0n ? "PARTIALLY_REFUNDED" : "CAPTURED";
      const orderStatus = state === "SUCCEEDED"
        ? fullyRefunded ? "REFUNDED" : "PARTIALLY_REFUNDED"
        : payment.refundedPaise > 0n ? "PARTIALLY_REFUNDED" : "PAID";

      const paymentUpdated = await tx.payment.updateMany({
        where: { id: payment.id, status: "REFUND_PENDING", refundedPaise: payment.refundedPaise },
        data: { status: paymentStatus, refundedPaise },
      });
      const orderUpdated = await tx.order.updateMany({
        where: { id: order.id, status: "REFUND_PENDING" },
        data: { status: orderStatus },
      });
      if (paymentUpdated.count !== 1 || orderUpdated.count !== 1) {
        throw new PrismaCommerceError(409, "REFUND_STATE_CHANGED");
      }

      if (fullyRefunded) {
        for (const item of order.items) {
          await tx.enrollment.updateMany({
            where: {
              tenantId: item.tenantId,
              courseId: item.courseId,
              studentId: payment.userId,
              status: { in: ["active", "completed"] },
            },
            data: { status: "revoked" },
          });
        }
      }

      await tx.auditEvent.create({
        data: {
          tenantId: order.items[0]!.tenantId,
          actorId: refund.userId,
          action: `refund.${state.toLowerCase()}`,
          resourceType: "refund",
          resourceId: refund.id,
          requestId,
          occurredAt: now,
          metadata: { orderNumber: order.orderNumber, amountPaise },
        },
      });
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  }

  async processRazorpayWebhook(config: AppConfig, rawBody: Buffer, signature: string, eventId: string) {
    if (!config.paymentsEnabled || !config.razorpayWebhookSecret) throw new PrismaCommerceError(503, "PAYMENTS_DISABLED");
    if (!verifyWebhookSignature(rawBody, signature, config.razorpayWebhookSecret)) throw new PrismaCommerceError(400, "WEBHOOK_SIGNATURE_INVALID");
    let body: {
      event?: string;
      payload?: {
        payment?: { entity?: Record<string, unknown> };
        refund?: { entity?: Record<string, unknown> };
      };
    };
    try { body = JSON.parse(rawBody.toString("utf8")); } catch { throw new PrismaCommerceError(400, "WEBHOOK_INVALID"); }
    if (!/^[A-Za-z0-9_-]{1,100}$/.test(eventId) || typeof body.event !== "string") throw new PrismaCommerceError(400, "WEBHOOK_INVALID");

    const payloadHash = createHash("sha256").update(rawBody).digest("hex");
    const event = await this.claimWebhookEvent(eventId, body.event, payloadHash);
    if (!event) return { accepted: true, duplicate: true };

    try {
      if (body.event === "payment.captured" || body.event === "order.paid") {
        const entity = body.payload?.payment?.entity;
        if (!entity || typeof entity.order_id !== "string" || typeof entity.id !== "string") throw new PrismaCommerceError(400, "WEBHOOK_INVALID");
        await this.capturePayment(entity.order_id, entity.id, Number(entity.amount), String(entity.currency), `webhook:${eventId}`, new Date());
      } else if (body.event === "payment.failed") {
        const orderId = body.payload?.payment?.entity?.order_id;
        if (typeof orderId === "string") {
          await this.prisma.payment.updateMany({
            where: { providerOrderId: orderId, status: "PENDING" },
            data: { lastProviderEventAt: new Date() },
          });
        }
      } else if (body.event === "refund.processed" || body.event === "refund.failed") {
        const refundEntity = body.payload?.refund?.entity;
        const paymentEntity = body.payload?.payment?.entity;
        const providerRefundId = refundEntity?.id;
        const providerPaymentId = paymentEntity?.id ?? refundEntity?.payment_id;
        const amountPaise = refundEntity?.amount;
        if (
          typeof providerRefundId !== "string" ||
          typeof providerPaymentId !== "string" ||
          typeof amountPaise !== "number" ||
          !Number.isSafeInteger(amountPaise) ||
          amountPaise <= 0
        ) {
          throw new PrismaCommerceError(400, "WEBHOOK_INVALID");
        }
        await this.settleRefund(
          providerRefundId,
          body.event === "refund.processed" ? "SUCCEEDED" : "FAILED",
          amountPaise,
          providerPaymentId,
          `webhook:${eventId}`,
        );
      }
      await this.prisma.webhookEvent.update({ where: { id: event.id }, data: { processedAt: new Date(), processingResult: "processed", processingLockUntil: null } });
      return { accepted: true, duplicate: false };
    } catch (error) {
      await this.prisma.webhookEvent.update({ where: { id: event.id }, data: { processedAt: new Date(), processingResult: "failed", processingLockUntil: null } }).catch(() => undefined);
      throw error;
    }
  }

  async requestRefund(userId: string, orderId: string, reason: string) {
    return this.prisma.$transaction(async (tx) => {
      const order = await tx.order.findFirst({
        where: { id: orderId, userId, status: { in: ["PAID", "PARTIALLY_REFUNDED"] } },
        include: { items: { orderBy: [{ position: { sort: "asc", nulls: "last" } }, { id: "asc" }] } },
      });
      if (!order?.paymentId || !order.paidAt) throw new PrismaCommerceError(404, "NOT_FOUND");
      const now = new Date();
      if (order.items.some((item) => !item.refundWindowDays || now > new Date(order.paidAt!.getTime() + item.refundWindowDays * 86_400_000))) {
        throw new PrismaCommerceError(409, "REFUND_WINDOW_CLOSED");
      }
      const completedCount = await tx.lessonProgress.count({
        where: { studentId: userId, courseId: { in: order.items.map((i) => i.courseId) }, isComplete: true },
      });
      if (completedCount > 0) throw new PrismaCommerceError(409, "COURSE_ALREADY_USED");
      const payment = await tx.payment.findUnique({ where: { id: order.paymentId } });
      if (!payment || payment.status === "REFUNDED") throw new PrismaCommerceError(409, "REFUND_UNAVAILABLE");
      const amountPaise = payment.amountPaise - payment.refundedPaise;
      if (amountPaise <= 0n) throw new PrismaCommerceError(409, "REFUND_UNAVAILABLE");

      const openRefund = await tx.refund.findFirst({ where: { orderId: order.id, status: { in: ["REQUESTED", "PROCESSING", "PENDING_PROVIDER"] } } });
      if (openRefund) throw new PrismaCommerceError(409, "REFUND_ALREADY_REQUESTED");

      const refund = await tx.refund.create({ data: { orderId: order.id, paymentId: payment.id, userId, amountPaise, reason, status: "REQUESTED" } });
      await tx.order.update({ where: { id: order.id }, data: { status: "REFUND_PENDING" } });
      await tx.payment.update({ where: { id: payment.id }, data: { status: "REFUND_PENDING" } });
      const tenantId = order.items[0]?.tenantId;
      if (!tenantId) throw new PrismaCommerceError(409, "REFUND_UNAVAILABLE");
      await tx.auditEvent.create({
        data: {
          tenantId,
          actorId: userId,
          action: "refund.requested",
          resourceType: "refund",
          resourceId: refund.id,
          requestId: `refund:${refund.id}`,
          metadata: { amountPaise: amountPaise.toString() },
        },
      });
      return refund;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  }

  async adminPayments() {
    const rows = await this.prisma.payment.findMany({ orderBy: { createdAt: "desc" }, take: 200, select: { id: true, orderId: true, provider: true, providerOrderId: true, providerPaymentId: true, amountPaise: true, currency: true, status: true, capturedAt: true, refundedPaise: true, createdAt: true } });
    return rows.map((row) => ({ ...row, amountPaise: Number(row.amountPaise), refundedPaise: Number(row.refundedPaise) }));
  }

  async adminRefunds() {
    const rows = await this.prisma.refund.findMany({ orderBy: { createdAt: "desc" }, take: 200, include: { order: { select: { orderNumber: true } } } });
    return rows.map(({ order, amountPaise, createdAt, ...refund }) => ({ ...refund, orderNumber: order.orderNumber, amountPaise: Number(amountPaise), requestedAt: createdAt }));
  }

  async adminCoupons() {
    const rows = await this.prisma.coupon.findMany({ orderBy: { createdAt: "desc" }, take: 200, include: { eligibleCourses: { select: { courseId: true } } } });
    return rows.map(({ eligibleCourses, discountValue, ...coupon }) => ({ ...coupon, courseIds: eligibleCourses.map(({ courseId }) => courseId), discountValue: Number(discountValue) }));
  }

  async updateCouponStatus(actorId: string, couponId: string, active: boolean) {
    if (!/^[a-f\d]{24}$/i.test(couponId)) throw new PrismaCommerceError(404, "NOT_FOUND");
    const coupon = await this.prisma.coupon.findUnique({ where: { id: couponId }, select: { code: true } });
    if (!coupon) throw new PrismaCommerceError(404, "NOT_FOUND");
    await this.prisma.$transaction(async (tx) => {
      await tx.coupon.update({ where: { id: couponId }, data: { active } });
      await tx.auditEvent.create({ data: { actorId, action: active ? "coupon.activated" : "coupon.deactivated", resourceType: "coupon", resourceId: couponId, requestId: `coupon:${couponId}:${active ? "active" : "inactive"}:${Date.now()}`, metadata: { code: coupon.code } } });
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    return { id: couponId, code: coupon.code, active };
  }

  async createCoupon(actorId: string, input: { code: string; tenantId?: string | null; courseIds?: string[]; discountType: "percentage" | "fixed_paise"; discountValue: number; startsAt: string; endsAt: string; maxRedemptions?: number | null; perUserLimit?: number; active?: boolean }) {
    const code = input.code.trim().toUpperCase(); const startsAt = new Date(input.startsAt); const endsAt = new Date(input.endsAt); const courseIds = [...new Set(input.courseIds ?? [])];
    if (endsAt <= startsAt || courseIds.some((id) => !/^[a-f\d]{24}$/i.test(id))) throw new PrismaCommerceError(422, "INVALID_COUPON_WINDOW");
    try {
      const coupon = await this.prisma.$transaction(async (tx) => {
        const row = await tx.coupon.create({ data: { code, tenantId: input.tenantId ?? null, discountType: input.discountType, discountValue: BigInt(input.discountValue), startsAt, endsAt, maxRedemptions: input.maxRedemptions ?? null, perUserLimit: input.perUserLimit ?? 1, active: input.active ?? true, createdBy: actorId, eligibleCourses: { create: courseIds.map((courseId) => ({ courseId })) } } });
        await tx.auditEvent.create({ data: { actorId, action: "coupon.created", resourceType: "coupon", resourceId: row.id, requestId: `coupon:${row.id}`, metadata: { code, discountType: input.discountType, discountValue: input.discountValue } } });
        return row;
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
      return { id: coupon.id, code: coupon.code, discountType: coupon.discountType, discountValue: Number(coupon.discountValue), startsAt: coupon.startsAt, endsAt: coupon.endsAt, active: coupon.active };
    } catch (error) { if (isUniqueConstraintError(error)) throw new PrismaCommerceError(409, "COUPON_CODE_TAKEN"); throw error; }
  }

  async rejectRefund(actorId: string, refundId: string, reason: string) {
    if (!/^[a-f\d]{24}$/i.test(refundId)) throw new PrismaCommerceError(404, "NOT_FOUND");
    return this.prisma.$transaction(async (tx) => {
      const refund = await tx.refund.findFirst({ where: { id: refundId, status: "REQUESTED" } });
      if (!refund) throw new PrismaCommerceError(404, "NOT_FOUND");
      const updated = await tx.refund.updateMany({ where: { id: refundId, status: "REQUESTED" }, data: { status: "REJECTED", reviewedBy: actorId, reviewedAt: new Date(), failureCode: reason } });
      if (updated.count !== 1) throw new PrismaCommerceError(409, "REFUND_CHANGED");
      const payment = await tx.payment.findUnique({ where: { id: refund.paymentId } });
      const order = await tx.order.findUnique({ where: { id: refund.orderId } });
      if (order?.status === "REFUND_PENDING") await tx.order.update({ where: { id: order.id }, data: { status: payment?.refundedPaise ? "PARTIALLY_REFUNDED" : "PAID" } });
      if (payment?.status === "REFUND_PENDING") await tx.payment.update({ where: { id: payment.id }, data: { status: payment.refundedPaise ? "PARTIALLY_REFUNDED" : "CAPTURED" } });
      await tx.auditEvent.create({ data: { actorId, action: "refund.rejected", resourceType: "refund", resourceId: refundId, requestId: `refund:${refundId}`, metadata: { reason } } });
      return { id: refundId, status: "REJECTED" };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  }

  async processRefund(config: AppConfig, actorId: string, refundId: string) {
    const provider = getPaymentProvider(config);
    if (!provider) throw new PrismaCommerceError(503, "PAYMENTS_DISABLED");
    const refund = await this.prisma.$transaction(async (tx) => {
      const current = await tx.refund.findFirst({ where: { id: refundId, status: "REQUESTED" } });
      if (!current) throw new PrismaCommerceError(404, "NOT_FOUND");
      const claimed = await tx.refund.updateMany({ where: { id: refundId, status: "REQUESTED" }, data: { status: "PROCESSING", reviewedBy: actorId, reviewedAt: new Date() } });
      if (claimed.count !== 1) throw new PrismaCommerceError(409, "REFUND_CHANGED");
      return current;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    const payment = await this.prisma.payment.findUnique({ where: { id: refund.paymentId } });
    if (!payment?.providerPaymentId) {
      await this.prisma.refund.updateMany({ where: { id: refundId, status: "PROCESSING" }, data: { status: "REQUESTED" } });
      throw new PrismaCommerceError(409, "PAYMENT_NOT_CAPTURED");
    }
    try {
      const remote = await provider.refund(payment.providerPaymentId, Number(refund.amountPaise), `refund-${refund.id}`);
      if (remote.amount !== Number(refund.amountPaise) || !remote.id) throw new PrismaCommerceError(502, "REFUND_PROVIDER_MISMATCH");
      const saved = await this.prisma.refund.updateMany({ where: { id: refundId, status: "PROCESSING" }, data: { status: "PENDING_PROVIDER", providerRefundId: remote.id } });
      if (saved.count !== 1) throw new PrismaCommerceError(409, "REFUND_CHANGED");
      return { id: refundId, status: "PENDING_PROVIDER", amountPaise: Number(refund.amountPaise) };
    } catch (error) {
      await this.prisma.refund.updateMany({ where: { id: refundId, status: "PROCESSING" }, data: { status: "REQUESTED" } }).catch(() => undefined);
      throw error;
    }
  }

  async releasePendingOrderReservation(
    config: AppConfig,
    actorId: string,
    sessionId: string,
    orderId: string,
    input: { terminalStatusConfirmed: true; providerConfirmationReference: string; reason: string },
    requestId: string,
  ) {
    if (
      input.terminalStatusConfirmed !== true ||
      !input.providerConfirmationReference.trim() ||
      !input.reason.trim()
    ) {
      throw new PrismaCommerceError(422, "VALIDATION_ERROR");
    }

    return this.prisma.$transaction(async (tx) => {
      const now = new Date();
      const mfaVerifiedAfter = new Date(now.getTime() - config.platformAdminSensitiveMfaMaxAgeSeconds * 1000);
      const [grant, credential, session] = await Promise.all([
        tx.platformGrant.findFirst({
          where: {
            userId: actorId,
            revokedAt: null,
            startsAt: { lte: now },
            expiresAt: { gt: now },
            permissions: { has: "payments.manage" },
          },
          select: { id: true },
        }),
        tx.userCredential.findUnique({
          where: { userId: actorId },
          select: { mfaEnabled: true, totpSecretEncrypted: true },
        }),
        tx.authSession.findFirst({
          where: {
            id: sessionId,
            userId: actorId,
            revokedAt: null,
            expiresAt: { gt: now },
            absoluteExpiresAt: { gt: now },
            mfaVerifiedAt: { gte: mfaVerifiedAfter, lte: now },
          },
          select: { id: true },
        }),
      ]);
      if (!grant) throw new PrismaCommerceError(403, "FORBIDDEN");
      if (!credential?.mfaEnabled || !credential.totpSecretEncrypted || !session) {
        throw new PrismaCommerceError(403, "MFA_REQUIRED");
      }

      const order = await tx.order.findFirst({
        where: { id: orderId, status: "PAYMENT_PENDING" },
      });
      if (!order?.couponId) throw new PrismaCommerceError(409, "ORDER_NOT_RELEASEABLE");
      const payment = await tx.payment.findFirst({
        where: { orderId: order.id, status: "PENDING" },
        select: { id: true, providerOrderId: true },
      });
      if (!payment?.providerOrderId) throw new PrismaCommerceError(409, "ORDER_NOT_RELEASEABLE");
      const redemption = await tx.couponRedemption.findUnique({
        where: { orderId: order.id },
        select: { id: true, couponId: true, status: true },
      });
      if (
        !redemption ||
        redemption.couponId !== order.couponId ||
        (redemption.status !== null && redemption.status !== "RESERVED")
      ) {
        throw new PrismaCommerceError(409, "ORDER_NOT_RELEASEABLE");
      }

      const [failedPayment, cancelledOrder, releasedReservation] = await Promise.all([
        tx.payment.updateMany({
          where: { id: payment.id, status: "PENDING", providerOrderId: payment.providerOrderId },
          data: { status: "FAILED" },
        }),
        tx.order.updateMany({
          where: { id: order.id, status: "PAYMENT_PENDING" },
          data: { status: "CANCELLED", cancelledAt: now },
        }),
        tx.couponRedemption.updateMany({
          where: {
            id: redemption.id,
            couponId: order.couponId,
            OR: [{ status: "RESERVED" }, { status: null }],
          },
          data: { status: "RELEASED", redeemedAt: null },
        }),
      ]);
      if (failedPayment.count !== 1 || cancelledOrder.count !== 1 || releasedReservation.count !== 1) {
        throw new PrismaCommerceError(409, "ORDER_NOT_RELEASEABLE");
      }

      const decremented = await tx.coupon.updateMany({
        where: { id: order.couponId, redemptionCount: { gt: 0 } },
        data: { redemptionCount: { decrement: 1 } },
      });
      if (decremented.count !== 1) throw new PrismaCommerceError(409, "COUPON_RESERVATION_INVALID");

      await tx.auditEvent.create({
        data: {
          actorId,
          action: "payment.order_reservation_released",
          resourceType: "order",
          resourceId: order.id,
          requestId,
          occurredAt: now,
          metadata: {
            orderNumber: order.orderNumber,
            providerOrderId: payment.providerOrderId,
            terminalStatusConfirmed: input.terminalStatusConfirmed,
            providerConfirmationReference: input.providerConfirmationReference.trim(),
            reason: input.reason.trim(),
          },
        },
      });
      return { orderId: order.id, orderNumber: order.orderNumber, status: "CANCELLED" as const };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  }

  async purchaseHistory(userId: string) {
    return this.prisma.order.findMany({
      where: { userId },
      include: {
        items: { orderBy: [{ position: { sort: "asc", nulls: "last" } }, { id: "asc" }] },
        payment: { select: { status: true, refundedPaise: true } },
      },
      orderBy: { createdAt: "desc" },
      take: 100,
    });
  }

  async orderDetails(userId: string, orderNumber: string) {
    const order = await this.prisma.order.findFirst({
      where: { userId, orderNumber },
      include: {
        items: { orderBy: [{ position: { sort: "asc", nulls: "last" } }, { id: "asc" }] },
        payment: { select: { status: true, amountPaise: true, currency: true, capturedAt: true, refundedPaise: true } },
        refunds: true,
      },
    });
    if (!order) throw new PrismaCommerceError(404, "NOT_FOUND");
    return {
      id: order.id,
      orderNumber: order.orderNumber,
      status: order.status,
      items: (order.items ?? []).map((item) => ({ courseId: item.courseId, title: item.titleSnapshot, unitPricePaise: Number(item.unitPricePaise), discountPaise: Number(item.discountPaise) })),
      subtotalPaise: Number(order.subtotalPaise),
      couponDiscountPaise: Number(order.couponDiscountPaise),
      totalPaise: Number(order.totalPaise),
      currency: order.currency,
      createdAt: order.createdAt,
      paidAt: order.paidAt,
      payment: order.payment ? { ...order.payment, amountPaise: Number(order.payment.amountPaise), refundedPaise: Number(order.payment.refundedPaise) } : null,
      refunds: (order.refunds ?? []).map((refund) => ({ ...refund, amountPaise: Number(refund.amountPaise), requestedAt: refund.createdAt })),
    };
  }
}
