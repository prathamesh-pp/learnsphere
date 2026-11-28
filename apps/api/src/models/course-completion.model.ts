import { Schema, model } from "mongoose";

const completionSchema = new Schema({
  tenantId: { type: Schema.Types.ObjectId, ref: "Organization", required: true, immutable: true },
  courseId: { type: Schema.Types.ObjectId, ref: "Course", required: true, immutable: true },
  enrollmentId: { type: Schema.Types.ObjectId, ref: "Enrollment", required: true, immutable: true },
  studentId: { type: Schema.Types.ObjectId, ref: "User", required: true, immutable: true },
  status: { type: String, enum: ["pending_approval", "completed"], required: true },
  eligibleAt: { type: Date, required: true, immutable: true },
  completedAt: { type: Date, default: null },
  approvedBy: { type: Schema.Types.ObjectId, ref: "User", default: null },
  policySnapshot: { type: Schema.Types.Mixed, required: true, immutable: true },
  detailsSnapshot: { type: Schema.Types.Mixed, required: true, immutable: true },
  certificateId: { type: Schema.Types.ObjectId, ref: "Certificate", default: null },
}, { timestamps: true, versionKey: false });
completionSchema.index({ enrollmentId: 1 }, { unique: true });
completionSchema.index({ tenantId: 1, courseId: 1, status: 1, eligibleAt: -1 });
completionSchema.index({ studentId: 1, completedAt: -1 });
export const CourseCompletionModel = model("CourseCompletion", completionSchema, "course_completions");
