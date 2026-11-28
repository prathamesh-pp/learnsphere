import { createHmac, timingSafeEqual } from "node:crypto";
import type { AppConfig } from "../config/env.js";

export type ProviderPayment = { id: string; order_id: string; amount: number; currency: string; status: string; captured: boolean };
export interface PaymentProvider {
  createOrder(input: { amountPaise: number; currency: "INR"; receipt: string }): Promise<{ id: string; amount: number; currency: string; status: string }>;
  fetchPayment(paymentId: string): Promise<ProviderPayment>;
  refund(paymentId: string, amountPaise: number, receipt: string): Promise<{ id: string; status: string; amount: number }>;
}
function equalHex(expected: string, supplied: string) {
  if (!/^[a-f\d]{64}$/i.test(supplied) || !/^[a-f\d]{64}$/i.test(expected)) return false;
  const a = Buffer.from(expected, "hex"); const b = Buffer.from(supplied, "hex"); return a.length === b.length && timingSafeEqual(a, b);
}
export function verifyCheckoutSignature(orderId: string, paymentId: string, signature: string, secret: string) {
  return equalHex(createHmac("sha256", secret).update(`${orderId}|${paymentId}`).digest("hex"), signature);
}
export function verifyWebhookSignature(rawBody: Buffer, signature: string, secret: string) {
  return equalHex(createHmac("sha256", secret).update(rawBody).digest("hex"), signature);
}
export class RazorpayTestProvider implements PaymentProvider {
  constructor(private readonly keyId: string, private readonly keySecret: string) {
    if (!keyId.startsWith("rzp_test_")) throw new Error("Razorpay live keys are disabled.");
  }
  private async request<T>(path: string, init: RequestInit): Promise<T> {
    const authorization = Buffer.from(`${this.keyId}:${this.keySecret}`).toString("base64");
    const response = await fetch(`https://api.razorpay.com/v1${path}`, { ...init, signal: AbortSignal.timeout(8000), headers: { authorization: `Basic ${authorization}`, "content-type": "application/json", ...init.headers } });
    if (!response.ok) throw new Error("PAYMENT_PROVIDER_UNAVAILABLE");
    return response.json() as Promise<T>;
  }
  createOrder(input: { amountPaise: number; currency: "INR"; receipt: string }) {
    return this.request<{ id: string; amount: number; currency: string; status: string }>("/orders", { method: "POST", body: JSON.stringify({ amount: input.amountPaise, currency: input.currency, receipt: input.receipt, payment_capture: 1 }) });
  }
  fetchPayment(paymentId: string) { return this.request<ProviderPayment>(`/payments/${encodeURIComponent(paymentId)}`, { method: "GET" }); }
  refund(paymentId: string, amountPaise: number, receipt: string) { return this.request<{ id: string; status: string; amount: number }>(`/payments/${encodeURIComponent(paymentId)}/refund`, { method: "POST", body: JSON.stringify({ amount: amountPaise, receipt }) }); }
}
export function getPaymentProvider(config: AppConfig): PaymentProvider | null {
  if (!config.paymentsEnabled || !config.razorpayKeyId || !config.razorpayKeySecret) return null;
  return new RazorpayTestProvider(config.razorpayKeyId, config.razorpayKeySecret);
}
