import assert from "node:assert/strict";
import test from "node:test";
import { computeCurrentPricePaise } from "../src/services/prisma-commerce.service.js";
import { couponCreateSchema, pendingOrderReservationReleaseSchema } from "../src/validators/payment.validators.js";

test("coupon creation enforces bounded discounts and a payable percentage", () => {
  const base = {
    code: "SAVE10", discountType: "percentage", discountValue: 10,
    startsAt: "2026-01-01T00:00:00.000Z", endsAt: "2027-01-01T00:00:00.000Z",
  };
  assert.equal(couponCreateSchema.safeParse(base).success, true);
  assert.equal(couponCreateSchema.safeParse({ ...base, discountValue: 100 }).success, false);
  assert.equal(couponCreateSchema.safeParse({ ...base, discountValue: 10, unexpected: true }).success, false);
});

test("reservation release requires terminal confirmation and a useful provider reference", () => {
  const confirmation = {
    terminalStatusConfirmed: true,
    providerConfirmationReference: "case-12345",
    reason: "Provider dashboard confirms order cancellation.",
  };
  assert.deepEqual(pendingOrderReservationReleaseSchema.parse(confirmation), confirmation);
  assert.equal(pendingOrderReservationReleaseSchema.safeParse({ ...confirmation, terminalStatusConfirmed: false }).success, false);
  assert.equal(pendingOrderReservationReleaseSchema.safeParse({ ...confirmation, providerConfirmationReference: " \n " }).success, false);
  assert.equal(pendingOrderReservationReleaseSchema.safeParse({ ...confirmation, extra: "unexpected" }).success, false);
});

test("current price uses an active offer and restores the original price after expiry", () => {
  assert.equal(computeCurrentPricePaise({ pricingMode: "PAID", pricePaise: 3000n, originalPricePaise: 5000n, offerStartsAt: new Date(Date.now() - 60_000), offerEndsAt: new Date(Date.now() + 60_000) }), 3000);
  assert.equal(computeCurrentPricePaise({ pricingMode: "PAID", pricePaise: 3000n, originalPricePaise: 5000n, offerStartsAt: new Date(Date.now() - 120_000), offerEndsAt: new Date(Date.now() - 60_000) }), 5000);
});
