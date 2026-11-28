import { Schema, model } from "mongoose";
const schema = new Schema({ provider: { type: String, enum: ["razorpay"], required: true, immutable: true }, eventId: { type: String, required: true, immutable: true }, eventType: { type: String, required: true, immutable: true }, receivedAt: { type: Date, required: true, default: Date.now, immutable: true }, processedAt: { type: Date, default: null }, processingResult: { type: String, default: "received" }, processingLockUntil: { type: Date, default: null }, payloadHash: { type: String, required: true, immutable: true } }, { timestamps: false, versionKey: false });
schema.index({ provider: 1, eventId: 1 }, { unique: true }); schema.index({ receivedAt: -1 });
export const WebhookEventModel = model("WebhookEvent", schema, "payment_webhook_events");
