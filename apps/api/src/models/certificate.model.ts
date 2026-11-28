import { Schema, model } from "mongoose";

const certificateSchema = new Schema({
  certificateId: { type: String, required: true, unique: true, immutable: true },
  tenantId: { type: Schema.Types.ObjectId, ref: "Organization", required: true, immutable: true },
  courseId: { type: Schema.Types.ObjectId, ref: "Course", required: true, immutable: true },
  enrollmentId: { type: Schema.Types.ObjectId, ref: "Enrollment", required: true, immutable: true },
  completionId: { type: Schema.Types.ObjectId, ref: "CourseCompletion", required: true, immutable: true },
  studentId: { type: Schema.Types.ObjectId, ref: "User", required: true, immutable: true },
  verificationCodeHash: { type: String, required: true, unique: true, immutable: true },
  verificationCode: { type: String, required: true, select: false, immutable: true },
  status: { type: String, enum: ["ISSUED", "REVOKED", "EXPIRED"], required: true, default: "ISSUED" },
  issuedAt: { type: Date, required: true, immutable: true },
  completedAt: { type: Date, required: true, immutable: true },
  expiresAt: { type: Date, default: null, immutable: true },
  revokedAt: { type: Date, default: null },
  revokedBy: { type: Schema.Types.ObjectId, ref: "User", default: null },
  revocationReason: { type: String, maxlength: 1000, default: "" },
  snapshot: {
    studentDisplayName: { type: String, required: true, maxlength: 100, immutable: true },
    courseTitle: { type: String, required: true, maxlength: 160, immutable: true },
    organizationName: { type: String, required: true, maxlength: 120, immutable: true },
    issuerDisplayName: { type: String, required: true, maxlength: 120, immutable: true },
    completionDetails: { type: Schema.Types.Mixed, required: true, immutable: true },
  },
}, { timestamps: true, versionKey: false });
certificateSchema.index({ enrollmentId: 1 }, { unique: true });
certificateSchema.index({ tenantId: 1, courseId: 1, issuedAt: -1 });
certificateSchema.index({ studentId: 1, issuedAt: -1 });
certificateSchema.index({ tenantId: 1, status: 1, issuedAt: -1 });
export const CertificateModel = model("Certificate", certificateSchema, "certificates");
