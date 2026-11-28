import { createHash, randomUUID } from "node:crypto";
import mongoose, { Types } from "mongoose";
import { AuditEventModel } from "../models/audit-event.model.js";
import { CartItemModel } from "../models/cart-item.model.js";
import { CourseModel } from "../models/course.model.js";
import { CouponModel } from "../models/coupon.model.js";
import { CouponRedemptionModel } from "../models/coupon-redemption.model.js";
import { EnrollmentModel } from "../models/enrollment.model.js";
import { LessonModel } from "../models/lesson.model.js";
import { LessonProgressModel } from "../models/lesson-progress.model.js";
import { OrderModel } from "../models/order.model.js";
import { OrganizationMembershipModel } from "../models/organization-membership.model.js";
import { OrganizationModel } from "../models/organization.model.js";
import { PaymentModel } from "../models/payment.model.js";
import { RefundModel } from "../models/refund.model.js";
import { WebhookEventModel } from "../models/webhook-event.model.js";
import type { AppConfig } from "../config/env.js";
import { getPaymentProvider, verifyCheckoutSignature, verifyWebhookSignature } from "./payment-provider.service.js";
import { sha256 } from "./session.service.js";

export class PaymentError extends Error { constructor(readonly status: number, readonly code: string) { super(code); } }
const oid = (id: string) => { if (!mongoose.isValidObjectId(id)) throw new PaymentError(404, "NOT_FOUND"); return new Types.ObjectId(id); };
const orderNo = () => `LSO-${randomUUID().replaceAll("-", "").slice(0, 20).toUpperCase()}`;
function currentPrice(course: any) {
  const p = course.pricing ?? { mode: "FREE", pricePaise: 0, available: true };
  if (p.mode !== "PAID") return 0;
  const future = p.offerStartsAt && p.offerStartsAt > new Date();
  const active = p.originalPricePaise != null && p.originalPricePaise > p.pricePaise && !future && (!p.offerEndsAt || p.offerEndsAt > new Date());
  return future ? p.originalPricePaise : active ? p.pricePaise : p.originalPricePaise ?? p.pricePaise;
}
function safeCart(courses: any[], rows: any[]) {
  const map = new Map(courses.map((course) => [String(course._id), course]));
  return rows.flatMap((row) => { const c: any = map.get(String(row.courseId)); if (!c) return []; return [{ courseId: String(c._id), title: c.title, slug: c.slug, pricing: c.pricing, currentPricePaise: currentPrice(c), currency: "INR" }]; });
}
async function cartCourses(userId: Types.ObjectId, session?: mongoose.ClientSession) {
  const rows = await CartItemModel.find({ userId }).session(session ?? null).sort({ addedAt: 1 }).lean();
  const courses = await CourseModel.find({ _id: { $in: rows.map((row) => row.courseId) }, ownerScope: "organization", status: "published", "pricing.available": { $ne: false } }).session(session ?? null).lean();
  const valid = new Set(courses.map((course) => String(course._id)));
  return { rows: rows.filter((row) => valid.has(String(row.courseId))), courses, items: safeCart(courses, rows) };
}
async function calculateCoupon(userId: Types.ObjectId, courseDocs: any[], subtotal: number, code?: string, session?: mongoose.ClientSession) {
  if (!code?.trim()) return { coupon: null as any, discount: 0 };
  if (subtotal < 1) throw new PaymentError(422, "COUPON_INVALID");
  const now = new Date(); const normalized = code.trim().toUpperCase();
  const tenants = [...new Set(courseDocs.map((course) => String(course.tenantId)))];
  const coupon = await CouponModel.findOne({ code: normalized, active: true, startsAt: { $lte: now }, endsAt: { $gt: now }, $or: [{ tenantId: null }, { tenantId: { $in: tenants } }] }).session(session ?? null);
  if (!coupon || (coupon.courseIds.length && courseDocs.some((course) => !coupon.courseIds.some((id: Types.ObjectId) => id.equals(course._id)))) || (coupon.tenantId && courseDocs.some((course) => !coupon.tenantId!.equals(course.tenantId))) || (coupon.maxRedemptions && coupon.redemptionCount >= coupon.maxRedemptions)) throw new PaymentError(422, "COUPON_INVALID");
  const previous = await CouponRedemptionModel.countDocuments({ couponId: coupon._id, userId }).session(session ?? null);
  if (previous >= coupon.perUserLimit) throw new PaymentError(409, "COUPON_LIMIT_REACHED");
  const discount = coupon.discountType === "percentage" ? Math.floor(subtotal * coupon.discountValue / 100) : Math.min(subtotal, coupon.discountValue);
  if (discount >= subtotal) throw new PaymentError(422, "COUPON_TOTAL_ZERO");
  return { coupon, discount };
}
async function createPublicEnrollment(session: mongoose.ClientSession, userId: Types.ObjectId, course: any, requestId: string) {
  const organization = await OrganizationModel.findOne({ _id: course.tenantId, status: "active", "settings.marketplaceVisible": { $ne: false } }).session(session);
  if (!organization) throw new PaymentError(409, "COURSE_UNAVAILABLE");
  const membership = await OrganizationMembershipModel.findOne({ tenantId: course.tenantId, userId }).session(session);
  if (membership?.status === "suspended") throw new PaymentError(403, "MEMBERSHIP_SUSPENDED");
  if (!membership) await OrganizationMembershipModel.create([{ tenantId: course.tenantId, userId, roles: ["STUDENT"], status: "active" }], { session });
  let enrollment: any = await EnrollmentModel.findOne({ tenantId: course.tenantId, courseId: course._id, studentId: userId }).session(session);
  if (enrollment?.status === "revoked") { enrollment.status = "active"; enrollment.startedAt = new Date(); enrollment.completedAt = undefined; enrollment.progress = { completedLessons: 0, totalLessons: await LessonModel.countDocuments({ tenantId: course.tenantId, courseId: course._id, status: "published" }).session(session), percent: 0 }; await enrollment.save({ session }); }
  else if (enrollment) return enrollment;
  if (!enrollment) {
    const totalLessons = await LessonModel.countDocuments({ tenantId: course.tenantId, courseId: course._id, status: "published" }).session(session);
    if (!totalLessons) throw new PaymentError(409, "COURSE_UNAVAILABLE");
    const [createdEnrollment] = await EnrollmentModel.create([{ tenantId: course.tenantId, courseId: course._id, studentId: userId, status: "active", progress: { completedLessons: 0, totalLessons, percent: 0 } }], { session });
    enrollment = createdEnrollment;
  }
  await AuditEventModel.create([{ tenantId: course.tenantId, actorId: userId, action: "course.enrolled", resourceType: "enrollment", resourceId: String(enrollment!._id), requestId, metadata: { courseId: String(course._id), source: "marketplace" } }], { session });
  return enrollment;
}
async function fulfillOrder(session: mongoose.ClientSession, order: any, actorId: Types.ObjectId, requestId: string) {
  for (const item of order.items) {
    const course = await CourseModel.findOne({ _id: item.courseId, tenantId: item.tenantId, status: "published", "pricing.available": { $ne: false } }).session(session);
    if (!course) throw new PaymentError(409, "COURSE_UNAVAILABLE");
    await createPublicEnrollment(session, actorId, course, requestId);
    await AuditEventModel.create([{ tenantId: item.tenantId, actorId, action: "order.course.purchased", resourceType: "order", resourceId: String(order._id), requestId, metadata: { courseId: String(item.courseId), orderNumber: order.orderNumber } }], { session });
    await CartItemModel.deleteOne({ userId: actorId, courseId: item.courseId }).session(session);
  }
}

export async function addCartItem(userId: string, courseId: string) {
  const user = oid(userId); const course = await CourseModel.findOne({ _id: oid(courseId), ownerScope: "organization", status: "published", "pricing.available": { $ne: false } }).lean();
  if (!course || !course.tenantId) throw new PaymentError(404, "NOT_FOUND");
  if (await EnrollmentModel.exists({ studentId: user, courseId: course._id, status: { $in: ["active", "completed"] } })) throw new PaymentError(409, "ALREADY_ENROLLED");
  if (!await CartItemModel.exists({ userId: user, courseId: course._id }) && await CartItemModel.countDocuments({ userId: user }) >= 20) throw new PaymentError(422, "CART_LIMIT_REACHED");
  await CartItemModel.updateOne({ userId: user, courseId: course._id }, { $setOnInsert: { userId: user, courseId: course._id, addedAt: new Date() } }, { upsert: true });
  return getCart(userId);
}
export async function removeCartItem(userId: string, courseId: string) { await CartItemModel.deleteOne({ userId: oid(userId), courseId: oid(courseId) }); return getCart(userId); }
export async function getCart(userId: string) {
  const { rows, courses, items } = await cartCourses(oid(userId));
  if (rows.length !== items.length) await CartItemModel.deleteMany({ userId: oid(userId), courseId: { $nin: courses.map((course) => course._id) } });
  return { items, subtotalPaise: items.reduce((sum, item) => sum + item.currentPricePaise, 0), currency: "INR" };
}
export async function quoteCart(userId: string, couponCode?: string) {
  const user = oid(userId); const { courses, items } = await cartCourses(user); const subtotalPaise = items.reduce((sum, item) => sum + item.currentPricePaise, 0);
  const quote = await calculateCoupon(user, courses, subtotalPaise, couponCode);
  return { items, subtotalPaise, discountPaise: quote.discount, totalPaise: subtotalPaise - quote.discount, currency: "INR" };
}
export async function createCheckoutOrder(config: AppConfig, userId: string, idempotencyKey: string, couponCode?: string, requestId = "checkout") {
  const actor = oid(userId); const provider = getPaymentProvider(config);
  const result = await mongoose.connection.transaction(async (session) => {
    let existing = await OrderModel.findOne({ userId: actor, idempotencyKey }).session(session);
    if (existing) return { order: existing, payment: existing.paymentId ? await PaymentModel.findById(existing.paymentId).session(session) : null, isNew: false, freeEnrollments: [] as string[] };
    const cart = await cartCourses(actor, session); if (!cart.rows.length) throw new PaymentError(422, "CART_EMPTY");
    const enrolled = await EnrollmentModel.find({ studentId: actor, courseId: { $in: cart.courses.map((course) => course._id) }, status: { $in: ["active", "completed"] } }).session(session).select("courseId").lean();
    if (enrolled.length) throw new PaymentError(409, "ALREADY_ENROLLED");
    const free = cart.courses.filter((course) => currentPrice(course) === 0);
    const paid = cart.courses.filter((course) => currentPrice(course) > 0);
    const freeEnrollments: string[] = [];
    for (const course of free) { const enrollment = await createPublicEnrollment(session, actor, course, requestId); freeEnrollments.push(String(enrollment._id)); await CartItemModel.deleteOne({ userId: actor, courseId: course._id }).session(session); }
    if (!paid.length) return { order: null, payment: null, isNew: true, freeEnrollments };
    if (!provider) throw new PaymentError(503, "PAYMENTS_DISABLED");
    const prices = paid.map((course) => currentPrice(course)); const subtotalPaise = prices.reduce((sum, price) => sum + price, 0);
    const couponQuote = await calculateCoupon(actor, paid, subtotalPaise, couponCode, session);
    let remainingDiscount = couponQuote.discount;
    const items = paid.map((course, index) => { const price = prices[index]!; const share = index === paid.length - 1 ? remainingDiscount : Math.floor(couponQuote.discount * price / subtotalPaise); remainingDiscount -= share; const netBase = price - share; const fee = Math.floor(netBase * config.platformFeeBps / 10000); return { courseId: course._id, tenantId: course.tenantId, instructorId: course.ownerId, title: course.title, slug: course.slug, unitPricePaise: price, discountPaise: share, platformFeePaise: fee, instructorNetPaise: netBase - fee, refundWindowDays: course.pricing?.refundWindowDays ?? 0 }; });
    const [order] = await OrderModel.create([{ orderNumber: orderNo(), idempotencyKey, userId: actor, items, currency: "INR", subtotalPaise, couponDiscountPaise: couponQuote.discount, totalPaise: subtotalPaise - couponQuote.discount, couponId: couponQuote.coupon?._id ?? null, couponCode: couponQuote.coupon?.code ?? null, status: "CREATED" }], { session });
    if (!order || order.totalPaise < 1) throw new PaymentError(422, "INVALID_ORDER_TOTAL");
    const [payment] = await PaymentModel.create([{ orderId: order._id, userId: actor, provider: "razorpay", amountPaise: order.totalPaise, currency: "INR", status: "PENDING" }], { session });
    order.paymentId = payment!._id; order.status = "PAYMENT_PENDING"; await order.save({ session });
    await AuditEventModel.create([{ tenantId: paid[0]!.tenantId, actorId: actor, action: "order.created", resourceType: "order", resourceId: String(order._id), requestId, metadata: { orderNumber: order.orderNumber, amountPaise: order.totalPaise, currency: "INR" } }], { session });
    return { order, payment, isNew: true, freeEnrollments };
  }).catch((error: any) => { if (error?.code === 11000) throw new PaymentError(409, "ORDER_CONFLICT"); throw error; });
  if (!result.order) return { order: null, freeEnrollmentIds: result.freeEnrollments, checkout: null };
  const payment = result.payment ?? await PaymentModel.findById(result.order.paymentId);
  if (!payment) throw new PaymentError(503, "PAYMENT_UNAVAILABLE");
  if (payment.status !== "PENDING") return { order: orderDto(result.order), freeEnrollmentIds: result.freeEnrollments, checkout: null };
  if (payment.providerOrderId) return { order: orderDto(result.order), freeEnrollmentIds: result.freeEnrollments, checkout: { provider: "razorpay", keyId: config.razorpayKeyId, orderId: payment.providerOrderId, amountPaise: payment.amountPaise, currency: "INR" } };
  if (!provider) throw new PaymentError(503, "PAYMENTS_DISABLED");
  const locked = await PaymentModel.findOneAndUpdate({ _id: payment._id, providerOrderId: { $exists: false }, $or: [{ providerOrderLockUntil: null }, { providerOrderLockUntil: { $lt: new Date() } }] }, { $set: { providerOrderLockUntil: new Date(Date.now() + 30000) } }, { new: true });
  if (!locked) throw new PaymentError(409, "CHECKOUT_INITIALIZING");
  try {
    const remote = await provider.createOrder({ amountPaise: payment.amountPaise, currency: "INR", receipt: result.order.orderNumber });
    if (remote.amount !== payment.amountPaise || remote.currency !== "INR" || !remote.id) throw new PaymentError(502, "PAYMENT_PROVIDER_MISMATCH");
    await PaymentModel.updateOne({ _id: payment._id, providerOrderId: { $exists: false } }, { $set: { providerOrderId: remote.id, providerOrderLockUntil: null } });
    return { order: orderDto(result.order), freeEnrollmentIds: result.freeEnrollments, checkout: { provider: "razorpay", keyId: config.razorpayKeyId, orderId: remote.id, amountPaise: payment.amountPaise, currency: "INR" } };
  } catch (error) { await PaymentModel.updateOne({ _id: payment._id }, { $set: { providerOrderLockUntil: null } }); throw error; }
}
function orderDto(order: any) { return { id: String(order._id), orderNumber: order.orderNumber, status: order.status, items: order.items.map((item: any) => ({ courseId: String(item.courseId), title: item.title, unitPricePaise: item.unitPricePaise })), subtotalPaise: order.subtotalPaise, couponDiscountPaise: order.couponDiscountPaise, totalPaise: order.totalPaise, currency: order.currency, createdAt: order.createdAt, paidAt: order.paidAt ?? null }; }

async function capturePayment(providerOrderId: string, providerPaymentId: string, amount: number, currency: string, requestId: string, eventAt = new Date()) {
  return mongoose.connection.transaction(async (session) => {
    const payment = await PaymentModel.findOne({ providerOrderId }).session(session);
    if (!payment) throw new PaymentError(404, "PAYMENT_NOT_FOUND");
    if (payment.amountPaise !== amount || currency !== "INR" || payment.currency !== currency) throw new PaymentError(409, "PAYMENT_AMOUNT_MISMATCH");
    if (payment.status === "CAPTURED") { if (payment.providerPaymentId !== providerPaymentId) throw new PaymentError(409, "PAYMENT_ALREADY_SETTLED"); return OrderModel.findById(payment.orderId).session(session).then(order => orderDto(order)); }
    const duplicate = await PaymentModel.findOne({ providerPaymentId }).session(session); if (duplicate && !duplicate._id.equals(payment._id)) throw new PaymentError(409, "PAYMENT_ALREADY_ATTACHED");
    const order = await OrderModel.findById(payment.orderId).session(session); if (!order || !["PAYMENT_PENDING", "CREATED"].includes(order.status)) throw new PaymentError(409, "ORDER_NOT_PAYABLE");
    payment.status = "CAPTURED"; payment.providerPaymentId = providerPaymentId; payment.capturedAt = eventAt; payment.lastProviderEventAt = eventAt; await payment.save({ session });
    order.status = "PAID"; order.paidAt = eventAt; await order.save({ session });
    await fulfillOrder(session, order, payment.userId, requestId);
    if (order.couponId) {
      // The discount was validated when the payable order was created. Honor already-paid orders even if a coupon is disabled or reaches its cap before webhook delivery.
      await CouponModel.updateOne({ _id: order.couponId }, { $inc: { redemptionCount: 1 } }, { session });
      await CouponRedemptionModel.create([{ couponId: order.couponId, userId: payment.userId, orderId: order._id, redeemedAt: eventAt }], { session });
    }
    await AuditEventModel.create([{ tenantId: order.items[0]!.tenantId, actorId: payment.userId, action: "payment.captured", resourceType: "payment", resourceId: String(payment._id), requestId, occurredAt: eventAt, metadata: { orderNumber: order.orderNumber, amountPaise: amount, currency } }], { session });
    return orderDto(order);
  });
}
export async function verifyCheckout(config: AppConfig, userId: string, input: { providerOrderId: string; providerPaymentId: string; signature: string }) {
  const provider = getPaymentProvider(config); if (!provider || !config.razorpayKeySecret) throw new PaymentError(503, "PAYMENTS_DISABLED");
  const payment = await PaymentModel.findOne({ providerOrderId: input.providerOrderId, userId: oid(userId) }); if (!payment) throw new PaymentError(404, "NOT_FOUND");
  if (!verifyCheckoutSignature(input.providerOrderId, input.providerPaymentId, input.signature, config.razorpayKeySecret)) throw new PaymentError(400, "SIGNATURE_INVALID");
  const remote = await provider.fetchPayment(input.providerPaymentId);
  if (remote.id !== input.providerPaymentId || remote.order_id !== input.providerOrderId || remote.amount !== payment.amountPaise || remote.currency !== "INR" || remote.status !== "captured" || !remote.captured) throw new PaymentError(409, "PAYMENT_NOT_CAPTURED");
  return capturePayment(input.providerOrderId, input.providerPaymentId, remote.amount, remote.currency, `checkout:${payment.orderId}`, new Date());
}

export async function processRazorpayWebhook(config: AppConfig, rawBody: Buffer, signature: string, eventId: string) {
  if (!config.paymentsEnabled || !config.razorpayWebhookSecret) throw new PaymentError(503, "PAYMENTS_DISABLED");
  if (!verifyWebhookSignature(rawBody, signature, config.razorpayWebhookSecret)) throw new PaymentError(400, "WEBHOOK_SIGNATURE_INVALID");
  let body: any; try { body = JSON.parse(rawBody.toString("utf8")); } catch { throw new PaymentError(400, "WEBHOOK_INVALID"); }
  if (!/^[A-Za-z0-9_-]{1,100}$/.test(eventId) || typeof body.event !== "string") throw new PaymentError(400, "WEBHOOK_INVALID");
  const hash = createHash("sha256").update(rawBody).digest("hex");
  let event: any;
  try {
    event = await WebhookEventModel.create({ provider: "razorpay", eventId, eventType: body.event, payloadHash: hash, processingResult: "processing", processingLockUntil: new Date(Date.now() + 60000) });
  } catch (error: any) {
    if (error?.code !== 11000) throw error;
    event = await WebhookEventModel.findOne({ provider: "razorpay", eventId });
    if (!event || event.payloadHash !== hash || event.processingResult === "processed") return { accepted: true, duplicate: true };
    const claimed = await WebhookEventModel.findOneAndUpdate({ _id: event._id, $or: [{ processingResult: { $in: ["failed", "received"] } }, { processingResult: "processing", processingLockUntil: { $lt: new Date() } }] }, { $set: { processingResult: "processing", processingLockUntil: new Date(Date.now() + 60000), processedAt: null } }, { new: true });
    if (!claimed) return { accepted: true, duplicate: true };
    event = claimed;
  }
  try {
    if (body.event === "payment.captured" || body.event === "order.paid") {
      const entity = body.payload?.payment?.entity;
      if (!entity || typeof entity.order_id !== "string" || typeof entity.id !== "string") throw new PaymentError(400, "WEBHOOK_INVALID");
      await capturePayment(entity.order_id, entity.id, Number(entity.amount), String(entity.currency), `webhook:${eventId}`, entity.created_at ? new Date(Number(entity.created_at) * 1000) : new Date());
    } else if (body.event === "payment.failed") {
      const entity = body.payload?.payment?.entity;
      if (entity?.order_id) await PaymentModel.updateOne({ providerOrderId: entity.order_id, status: "PENDING" }, { $set: { status: "FAILED", lastProviderEventAt: new Date() } });
      const failed = entity?.order_id ? await PaymentModel.findOne({ providerOrderId: entity.order_id }) : null;
      if (failed) await OrderModel.updateOne({ _id: failed.orderId, status: "PAYMENT_PENDING" }, { $set: { status: "FAILED" } });
    } else if (body.event === "refund.processed" || body.event === "refund.failed") {
      const refund = body.payload?.refund?.entity; const paymentEntity = body.payload?.payment?.entity;
      if (refund?.id) await settleRefund(refund.id, body.event === "refund.processed" ? "SUCCEEDED" : "FAILED", refund.amount, paymentEntity?.id ?? refund.payment_id, `webhook:${eventId}`);
    }
    await WebhookEventModel.updateOne({ _id: event._id }, { $set: { processedAt: new Date(), processingResult: "processed", processingLockUntil: null } });
    return { accepted: true, duplicate: false };
  } catch (error: any) {
    await WebhookEventModel.updateOne({ _id: event._id }, { $set: { processedAt: new Date(), processingResult: "failed", processingLockUntil: null } }).catch(() => undefined);
    throw error;
  }
}
async function settleRefund(providerRefundId: string, state: "SUCCEEDED" | "FAILED", amountPaise: number, providerPaymentId: string | undefined, requestId: string) {
  return mongoose.connection.transaction(async (session) => {
    const refund = await RefundModel.findOne({ providerRefundId }).session(session);
    if (!refund || refund.status === "SUCCEEDED" || refund.status === "FAILED") return;
    const payment = await PaymentModel.findById(refund.paymentId).session(session); const order = await OrderModel.findById(refund.orderId).session(session);
    if (!payment || !order || payment.providerPaymentId !== providerPaymentId || refund.amountPaise !== amountPaise) throw new PaymentError(409, "REFUND_MISMATCH");
    refund.status = state; refund.settledAt = new Date(); await refund.save({ session });
    if (state === "SUCCEEDED") {
      payment.refundedPaise += amountPaise; if (payment.refundedPaise > payment.amountPaise) throw new PaymentError(409, "REFUND_OVER_CAPTURED");
      payment.status = payment.refundedPaise === payment.amountPaise ? "REFUNDED" : "PARTIALLY_REFUNDED"; await payment.save({ session });
      order.status = payment.refundedPaise === payment.amountPaise ? "REFUNDED" : "PARTIALLY_REFUNDED"; await order.save({ session });
      if (payment.refundedPaise === payment.amountPaise) for (const item of order.items) await EnrollmentModel.updateOne({ studentId: payment.userId, courseId: item.courseId, tenantId: item.tenantId, status: { $in: ["active", "completed"] } }, { $set: { status: "revoked" } }, { session });
    } else { payment.status = "CAPTURED"; await payment.save({ session }); order.status = "PAID"; await order.save({ session }); }
    await AuditEventModel.create([{ tenantId: order.items[0]!.tenantId, actorId: refund.userId, action: `refund.${state.toLowerCase()}`, resourceType: "refund", resourceId: String(refund._id), requestId, metadata: { orderNumber: order.orderNumber, amountPaise } }], { session });
  });
}
export async function requestRefund(userId: string, orderId: string, reason: string) {
  const actor = oid(userId); const id = oid(orderId);
  return mongoose.connection.transaction(async (session) => {
    const order = await OrderModel.findOne({ _id: id, userId: actor, status: { $in: ["PAID", "PARTIALLY_REFUNDED"] } }).session(session);
    if (!order?.paymentId || !order.paidAt) throw new PaymentError(404, "NOT_FOUND");
    if (order.items.some((item: any) => !item.refundWindowDays || new Date() > new Date(order.paidAt!.getTime() + item.refundWindowDays * 86400000))) throw new PaymentError(409, "REFUND_WINDOW_CLOSED");
    const payment = await PaymentModel.findById(order.paymentId).session(session); if (!payment || payment.status === "REFUNDED") throw new PaymentError(409, "REFUND_UNAVAILABLE");
    const progress = await LessonProgressModel.countDocuments({ studentId: actor, courseId: { $in: order.items.map((item: any) => item.courseId) }, isComplete: true }).session(session);
    if (progress) throw new PaymentError(409, "COURSE_ALREADY_USED");
    const amountPaise = payment.amountPaise - payment.refundedPaise;
    if (amountPaise <= 0) throw new PaymentError(409, "REFUND_UNAVAILABLE");
    if (await RefundModel.exists({ orderId: order._id, status: { $in: ["REQUESTED", "PROCESSING", "PENDING_PROVIDER"] } }).session(session)) throw new PaymentError(409, "REFUND_ALREADY_REQUESTED");
    const [refund] = await RefundModel.create([{ orderId: order._id, paymentId: payment._id, userId: actor, amountPaise, reason, status: "REQUESTED" }], { session });
    order.status = "REFUND_PENDING"; await order.save({ session }); payment.status = "REFUND_PENDING"; await payment.save({ session });
    await AuditEventModel.create([{ tenantId: order.items[0]!.tenantId, actorId: actor, action: "refund.requested", resourceType: "refund", resourceId: String(refund!._id), requestId: `refund:${refund!._id}`, metadata: { amountPaise } }], { session });
    return refund!.toObject();
  });
}
export async function processRefund(config: AppConfig, actorId: string, refundId: string) {
  const provider = getPaymentProvider(config); if (!provider) throw new PaymentError(503, "PAYMENTS_DISABLED");
  const refund = await RefundModel.findOneAndUpdate({ _id: oid(refundId), status: "REQUESTED" }, { $set: { status: "PROCESSING", reviewedBy: oid(actorId), reviewedAt: new Date() } }, { new: true });
  if (!refund) throw new PaymentError(404, "NOT_FOUND");
  const payment = await PaymentModel.findById(refund.paymentId); if (!payment?.providerPaymentId) throw new PaymentError(409, "PAYMENT_NOT_CAPTURED");
  try {
    const remote = await provider.refund(payment.providerPaymentId, refund.amountPaise, `refund-${refund._id}`);
    if (remote.amount !== refund.amountPaise || !remote.id) throw new PaymentError(502, "REFUND_PROVIDER_MISMATCH");
    refund.status = "PENDING_PROVIDER"; refund.providerRefundId = remote.id; await refund.save();
    return { id: String(refund._id), status: refund.status, amountPaise: refund.amountPaise };
  } catch (error) { refund.status = "REQUESTED"; await refund.save(); throw error; }
}
export async function rejectRefund(actorId: string, refundId: string, reason: string) {
  return mongoose.connection.transaction(async (session) => {
    const refund = await RefundModel.findOneAndUpdate({ _id: oid(refundId), status: "REQUESTED" }, { $set: { status: "REJECTED", reviewedBy: oid(actorId), reviewedAt: new Date(), failureCode: reason } }, { new: true, session });
    if (!refund) throw new PaymentError(404, "NOT_FOUND");
    const order = await OrderModel.findById(refund.orderId).session(session); const payment = await PaymentModel.findById(refund.paymentId).session(session);
    if (order?.status === "REFUND_PENDING") { order.status = payment?.refundedPaise ? "PARTIALLY_REFUNDED" : "PAID"; await order.save({ session }); }
    if (payment?.status === "REFUND_PENDING") { payment.status = payment.refundedPaise ? "PARTIALLY_REFUNDED" : "CAPTURED"; await payment.save({ session }); }
    await AuditEventModel.create([{ actorId: oid(actorId), action: "refund.rejected", resourceType: "refund", resourceId: String(refund._id), requestId: `refund:${refund._id}`, metadata: { reason } }], { session });
    return { id: String(refund._id), status: refund.status };
  });
}
export async function purchaseHistory(userId: string) {
  const rows = await OrderModel.find({ userId: oid(userId) }).sort({ createdAt: -1 }).limit(100).lean();
  const payments = await PaymentModel.find({ orderId: { $in: rows.map((row) => row._id) } }).select("orderId status refundedPaise capturedAt").lean(); const byOrder = new Map(payments.map((payment) => [String(payment.orderId), payment]));
  return rows.map((order) => ({ ...orderDto(order), payment: byOrder.get(String(order._id)) ? { status: byOrder.get(String(order._id))!.status, refundedPaise: byOrder.get(String(order._id))!.refundedPaise } : null }));
}
export async function orderDetails(userId: string, orderNumber: string) {
  const order = await OrderModel.findOne({ userId: oid(userId), orderNumber }).lean(); if (!order) throw new PaymentError(404, "NOT_FOUND");
  const [payment, refunds] = await Promise.all([PaymentModel.findOne({ orderId: order._id, userId: oid(userId) }).select("status amountPaise currency capturedAt refundedPaise").lean(), RefundModel.find({ orderId: order._id, userId: oid(userId) }).select("amountPaise reason status requestedAt reviewedAt settledAt").sort({ createdAt: -1 }).lean()]);
  return { ...orderDto(order), payment, refunds };
}
export async function instructorRevenue(actorId: string, courseId: string) {
  const course = await CourseModel.findOne({ _id: oid(courseId), ownerScope: "organization", ownerId: oid(actorId) }).select("_id ownerId").lean(); if (!course) throw new PaymentError(404, "NOT_FOUND");
  const orders = await OrderModel.find({ "items.courseId": course._id, status: { $in: ["PAID", "PARTIALLY_REFUNDED", "REFUNDED"] } }).sort({ paidAt: -1 }).limit(200).select("orderNumber items paymentId paidAt status").lean();
  const payments = await PaymentModel.find({ _id: { $in: orders.map((order) => order.paymentId).filter(Boolean) } }).select("_id amountPaise refundedPaise status").lean(); const paymentMap = new Map(payments.map((payment) => [String(payment._id), payment]));
  const transactions = orders.flatMap((order: any) => { const item = order.items.find((row: any) => String(row.courseId) === String(course._id)); const payment: any = paymentMap.get(String(order.paymentId)); if (!item || !payment) return []; const refundShare = payment.amountPaise ? Math.floor(payment.refundedPaise * item.instructorNetPaise / payment.amountPaise) : 0; return [{ orderNumber: order.orderNumber, paidAt: order.paidAt, grossPaise: item.unitPricePaise - item.discountPaise, platformFeePaise: item.platformFeePaise, capturedNetPaise: item.instructorNetPaise, refundedNetPaise: refundShare, netPaise: item.instructorNetPaise - refundShare, status: payment.status }]; });
  const [totals] = await OrderModel.aggregate([{ $match: { "items.courseId": course._id, status: { $in: ["PAID", "PARTIALLY_REFUNDED", "REFUNDED"] } } }, { $unwind: "$items" }, { $match: { "items.courseId": course._id } }, { $lookup: { from: "payments", localField: "paymentId", foreignField: "_id", as: "payment" } }, { $unwind: "$payment" }, { $addFields: { refundShare: { $cond: [{ $gt: ["$payment.amountPaise", 0] }, { $floor: { $divide: [{ $multiply: ["$payment.refundedPaise", "$items.instructorNetPaise"] }, "$payment.amountPaise"] } }, 0] } } }, { $group: { _id: null, capturedSales: { $sum: 1 }, grossPaise: { $sum: { $subtract: ["$items.unitPricePaise", "$items.discountPaise"] } }, refundsPaise: { $sum: "$refundShare" }, netRevenuePaise: { $sum: { $subtract: ["$items.instructorNetPaise", "$refundShare"] } } } }]);
  return { courseId, currency: "INR", capturedSales: totals?.capturedSales ?? 0, grossPaise: totals?.grossPaise ?? 0, refundsPaise: totals?.refundsPaise ?? 0, netRevenuePaise: totals?.netRevenuePaise ?? 0, withdrawablePaise: 0, payoutAvailable: false, recentTransactions: transactions };
}
export async function adminPayments() { return PaymentModel.find().sort({ createdAt: -1 }).limit(200).select("orderId provider providerOrderId providerPaymentId amountPaise currency status capturedAt refundedPaise createdAt").lean(); }
export async function adminRefunds() {
  const refunds = await RefundModel.find().sort({ createdAt: -1 }).limit(200).select("orderId amountPaise reason status requestedAt reviewedAt settledAt failureCode").lean();
  const orders = await OrderModel.find({ _id: { $in: refunds.map((refund) => refund.orderId) } }).select("orderNumber").lean(); const numbers = new Map(orders.map((order) => [String(order._id), order.orderNumber]));
  return refunds.map((refund) => ({ id: String(refund._id), orderNumber: numbers.get(String(refund.orderId)) ?? null, amountPaise: refund.amountPaise, reason: refund.reason, status: refund.status, requestedAt: refund.requestedAt, reviewedAt: refund.reviewedAt, settledAt: refund.settledAt, failureCode: refund.failureCode }));
}
export async function adminCoupons() { return CouponModel.find().sort({ createdAt: -1 }).limit(200).select("code tenantId courseIds discountType discountValue startsAt endsAt maxRedemptions redemptionCount perUserLimit active").lean(); }
export async function updateCouponStatus(actorId: string, couponId: string, active: boolean) {
  const coupon = await CouponModel.findByIdAndUpdate(oid(couponId), { $set: { active } }, { new: true }).select("code active").lean();
  if (!coupon) throw new PaymentError(404, "NOT_FOUND");
  await AuditEventModel.create({ actorId: oid(actorId), action: active ? "coupon.activated" : "coupon.deactivated", resourceType: "coupon", resourceId: couponId, requestId: `coupon:${couponId}:${active ? "active" : "inactive"}:${Date.now()}`, metadata: { code: coupon.code } });
  return { id: couponId, code: coupon.code, active: coupon.active };
}
export async function createCoupon(actorId: string, input: Record<string, any>) {
  const startsAt = new Date(input.startsAt); const endsAt = new Date(input.endsAt); if (endsAt <= startsAt) throw new PaymentError(422, "INVALID_COUPON_WINDOW");
  const coupon = await CouponModel.create({ ...input, code: String(input.code).trim().toUpperCase(), courseIds: (input.courseIds ?? []).map(oid), createdBy: oid(actorId), startsAt, endsAt });
  await AuditEventModel.create({ actorId: oid(actorId), action: "coupon.created", resourceType: "coupon", resourceId: String(coupon._id), requestId: `coupon:${coupon._id}`, metadata: { code: coupon.code, discountType: coupon.discountType, discountValue: coupon.discountValue } });
  return { id: String(coupon._id), code: coupon.code, discountType: coupon.discountType, discountValue: coupon.discountValue, startsAt, endsAt, active: coupon.active };
}
export async function couponQuote(userId: string, code: string) { return quoteCart(userId, code); }
