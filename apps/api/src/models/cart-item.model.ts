import { Schema, model } from "mongoose";
const schema = new Schema({ userId: { type: Schema.Types.ObjectId, ref: "User", required: true, immutable: true }, courseId: { type: Schema.Types.ObjectId, ref: "Course", required: true, immutable: true }, addedAt: { type: Date, required: true, default: Date.now, immutable: true } }, { timestamps: true, versionKey: false });
schema.index({ userId: 1, courseId: 1 }, { unique: true }); schema.index({ userId: 1, addedAt: -1 });
export const CartItemModel = model("CartItem", schema, "cart_items");
