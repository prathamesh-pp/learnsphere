import assert from "node:assert/strict";
import test from "node:test";
import { generatePurchaseReceiptPdf } from "../src/services/receipt-pdf.service.js";

test("purchase receipt PDF records order totals without producing a tax invoice", () => {
  const pdf = generatePurchaseReceiptPdf({ orderNumber: "LSO-123", createdAt: new Date("2026-01-01T00:00:00Z"), paidAt: new Date("2026-01-01T00:01:00Z"), status: "PAID", currency: "INR", items: [{ title: "Course (Intro)", unitPricePaise: 10000, discountPaise: 1000 }], subtotalPaise: 10000, couponDiscountPaise: 1000, totalPaise: 9000, payment: { status: "CAPTURED" } });
  const source = pdf.toString("ascii");
  assert.ok(source.startsWith("%PDF-1.4"));
  assert.match(source, /LSO-123/);
  assert.match(source, /INR 90\.00/);
  assert.match(source, /not a tax invoice/);
});
