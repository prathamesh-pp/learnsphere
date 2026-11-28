import { Schema, model } from "mongoose";
const schema = new Schema({ couponId: { type: Schema.Types.ObjectId, ref: "Coupon", required: true, immutable: true }, userId: { type: Schema.Types.ObjectId, ref: "User", required: true, immutable: true }, orderId: { type: Schema.Types.ObjectId, ref: "Order", required: true, unique: true, immutable: true }, redeemedAt: { type: Date, required: true, default: Date.now, immutable: true } }, { versionKey: false });
schema.index({ couponId: 1, userId: 1 });
export const CouponRedemptionModel = model("CouponRedemption", schema, "coupon_redemptions");
