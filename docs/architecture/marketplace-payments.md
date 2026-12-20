# Marketplace and payments

## Catalog and pricing

The public catalog returns only published organization courses from active organizations where `settings.marketplaceVisible` is not false. It exposes course descriptions, instructor display names, organization names, public curriculum outlines, effective INR pricing, and refund policy text. Tenant IDs, user email addresses, lesson content, and private media are not part of public responses. Search, category, subcategory, instructor name, language, difficulty, effective price, sort order, and page filters are applied server-side.

Course prices are integer paise. A course is `FREE` with a zero price or `PAID` with a positive price. Offer windows affect the effective price at quote and order creation; clients cannot submit a total. Published course prices and instructor snapshots are copied into order line items for later reporting. Coupon percentage discounts are limited to 99% so paid checkout never creates a zero-value provider order.

## Checkout and fulfillment

The cart is private to its user and limited to 20 courses. Checkout recomputes prices and coupons on the server, creates a unique order using the supplied idempotency key, and then creates a Razorpay test order outside the PostgreSQL transaction. It never treats the browser's payment callback as proof of payment. The server checks the checkout HMAC and fetches the provider payment to verify the order ID, capture state, amount, and currency. A verified raw-body webhook is the alternate settlement path. Order capture, payment status, coupon redemption, audit records, and enrollment fulfillment are committed transactionally, with unique event IDs preventing duplicate fulfillment.

A `payment.failed` webhook represents a failed payment attempt and does not prove that its Razorpay order is terminal. Coupon-backed pending orders remain reserved. A platform administrator with `payments.manage` permission and recent MFA can release one only after confirming terminal provider status out of band, using `POST /api/v1/admin/orders/{orderId}/release-reservation` with a confirmation reference and reason. The order and payment state change and the operator attestation are recorded transactionally.

Free cart purchases enroll without creating a payment transaction. A paid course cannot be enrolled through the legacy free-enrollment endpoint. Purchased learners receive an active organization student membership where needed so existing tenant-scoped lesson authorization remains in force.

## Refunds and reporting

Learners can request a refund within the course's snapshotted policy window if no lesson has been completed. A platform administrator reviews the request and may initiate a provider refund. The UI and API keep the request pending until a signed provider webhook confirms settlement; only confirmed full refunds revoke the associated enrollments. Instructor revenue uses server-side captured order and refund data, shows aggregate totals and a limited recent transaction list, and does not expose buyer identities. Payouts are not implemented; withdrawable balance is always zero.

Receipts are private, authenticated PDFs containing order line items, totals, dates, and payment status. They are order receipts and explicitly are not tax invoices. Tax calculation, seller billing registration, and compliant tax invoices are not implemented.

## Provider configuration and operations

Payments are disabled by default (`PAYMENTS_ENABLED=false`). Enable only with Razorpay test credentials in the API environment: `PAYMENTS_ENABLED=true`, `RAZORPAY_MODE=test`, an `rzp_test_` key ID, key secret, and webhook secret. Live mode is rejected at startup. The key secret and webhook secret are never sent to the browser. Configure the provider webhook URL as `https://<api-host>/api/v1/payments/webhooks/razorpay` and subscribe to `payment.captured`, `order.paid`, `payment.failed`, `refund.processed`, and `refund.failed`. The webhook handler requires `x-razorpay-signature` and `x-razorpay-event-id`, verifies the exact raw body, records event hashes, and retries failed event processing.

`PLATFORM_FEE_BPS` defaults to 0 and can be configured from 0 to 2500 basis points. Fees are snapshotted per order item. A future live release still needs provider live-key support, production reconciliation, fraud and dispute handling, tax treatment, and payout controls. Do not claim these capabilities based on test-mode checkout.
