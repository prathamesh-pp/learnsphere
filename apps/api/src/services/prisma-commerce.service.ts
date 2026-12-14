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
    const prior = await tx.couponRedemption.count({ where: { couponId: coupon.id, userId } });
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
      include: { items: true },
    });
    if (existing) return existing;

    return this.prisma.$transaction(async (tx) => {
      const cartRows = await tx.cartItem.findMany({ where: { userId }, include: { course: true }, orderBy: { addedAt: "asc" } });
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
            create: courses.map((c) => {
              const unit = computeCurrentPricePaise(c);
              const itemDiscount = subtotalPaise > 0 ? Math.floor((unit * discount) / subtotalPaise) : 0;
              const netAfterDiscount = Math.max(0, unit - itemDiscount);
              const platformFee = Math.floor((netAfterDiscount * config.platformFeeBps) / 10000);
              return {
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
        include: { items: true },
      });

      if (coupon) {
        const incremented = await tx.coupon.updateMany({
          where: { id: coupon.id, ...(coupon.maxRedemptions != null ? { redemptionCount: { lt: coupon.maxRedemptions } } : {}) },
          data: { redemptionCount: { increment: 1 } },
        });
        if (incremented.count !== 1) throw new PrismaCommerceError(409, "COUPON_LIMIT_REACHED");
        await tx.couponRedemption.create({ data: { couponId: coupon.id, userId, orderId: order.id } });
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
        include: { items: true },
      });
      await this.fulfillOrderItems(tx, order.items, order.userId, order.id, order.orderNumber, requestId);
      return tx.payment.findUniqueOrThrow({ where: { id: payment.id } });
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  }

  async processRazorpayWebhook(config: AppConfig, rawBody: Buffer, signature: string, eventId: string) {
    if (!config.paymentsEnabled || !config.razorpayWebhookSecret) throw new PrismaCommerceError(503, "PAYMENTS_DISABLED");
    if (!verifyWebhookSignature(rawBody, signature, config.razorpayWebhookSecret)) throw new PrismaCommerceError(400, "WEBHOOK_SIGNATURE_INVALID");
    let body: { event?: string; payload?: { payment?: { entity?: Record<string, unknown> } } };
    try { body = JSON.parse(rawBody.toString("utf8")); } catch { throw new PrismaCommerceError(400, "WEBHOOK_INVALID"); }
    if (!/^[A-Za-z0-9_-]{1,100}$/.test(eventId) || typeof body.event !== "string") throw new PrismaCommerceError(400, "WEBHOOK_INVALID");

    const payloadHash = createHash("sha256").update(rawBody).digest("hex");
    const existing = await this.prisma.webhookEvent.findUnique({ where: { provider_eventId: { provider: "razorpay", eventId } } });
    if (existing && (existing.payloadHash !== payloadHash || existing.processingResult === "processed")) {
      return { accepted: true, duplicate: true };
    }
    const event = existing
      ? await this.prisma.webhookEvent.update({ where: { id: existing.id }, data: { processingResult: "processing", processingLockUntil: new Date(Date.now() + 60_000) } })
      : await this.prisma.webhookEvent.create({ data: { provider: "razorpay", eventId, eventType: body.event, payloadHash, processingResult: "processing", processingLockUntil: new Date(Date.now() + 60_000) } });

    try {
      if (body.event === "payment.captured" || body.event === "order.paid") {
        const entity = body.payload?.payment?.entity;
        if (!entity || typeof entity.order_id !== "string" || typeof entity.id !== "string") throw new PrismaCommerceError(400, "WEBHOOK_INVALID");
        await this.capturePayment(entity.order_id, entity.id, Number(entity.amount), String(entity.currency), `webhook:${eventId}`, new Date());
      } else if (body.event === "payment.failed") {
        const orderId = body.payload?.payment?.entity?.order_id;
        if (typeof orderId === "string") {
          await this.prisma.payment.updateMany({ where: { providerOrderId: orderId, status: "PENDING" }, data: { status: "FAILED", lastProviderEventAt: new Date() } });
        }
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
        include: { items: true },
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
      return refund;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  }

  async purchaseHistory(userId: string) {
    return this.prisma.order.findMany({
      where: { userId },
      include: { items: true, payment: { select: { status: true, refundedPaise: true } } },
      orderBy: { createdAt: "desc" },
      take: 100,
    });
  }

  async orderDetails(userId: string, orderNumber: string) {
    const order = await this.prisma.order.findFirst({
      where: { userId, orderNumber },
      include: { items: true, payment: { select: { status: true, amountPaise: true, currency: true, capturedAt: true, refundedPaise: true } }, refunds: true },
    });
    if (!order) throw new PrismaCommerceError(404, "NOT_FOUND");
    return order;
  }
}
