import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import test from "node:test";
import { verifyCheckoutSignature, verifyWebhookSignature } from "../src/services/payment-provider.service.js";
import { checkoutOrderSchema, checkoutVerifySchema, couponCreateSchema } from "../src/validators/payment.validators.js";

test("checkout signatures bind the provider order and payment IDs", () => {
  const secret = "test-only-secret"; const orderId = "order_test_123"; const paymentId = "pay_test_456";
  const signature = createHmac("sha256", secret).update(`${orderId}|${paymentId}`).digest("hex");
  assert.equal(verifyCheckoutSignature(orderId, paymentId, signature, secret), true);
  assert.equal(verifyCheckoutSignature(orderId, "pay_other", signature, secret), false);
  assert.equal(verifyCheckoutSignature(orderId, paymentId, "bad", secret), false);
});

test("webhook signatures cover the exact raw body bytes", () => {
  const secret = "test-webhook-secret"; const body = Buffer.from('{"event":"payment.captured"}');
  const signature = createHmac("sha256", secret).update(body).digest("hex");
  assert.equal(verifyWebhookSignature(body, signature, secret), true);
  assert.equal(verifyWebhookSignature(Buffer.from('{ "event":"payment.captured"}'), signature, secret), false);
});

test("checkout and coupons reject client-priced totals and free 100 percent orders", () => {
  assert.deepEqual(checkoutOrderSchema.parse({ couponCode: "SAVE10" }), { couponCode: "SAVE10" });
  assert.equal(checkoutOrderSchema.safeParse({ couponCode: "SAVE10", amountPaise: 1 }).success, false);
  assert.equal(checkoutVerifySchema.safeParse({ providerOrderId: "o", providerPaymentId: "p", signature: "a".repeat(64) }).success, true);
  const coupon = { code: "FREE", discountType: "percentage", discountValue: 100, startsAt: new Date().toISOString(), endsAt: new Date(Date.now() + 86400000).toISOString() };
  assert.equal(couponCreateSchema.safeParse(coupon).success, false);
});
