import { Schema, model } from "mongoose";

export const ATTEMPT_STATES = ["IN_PROGRESS", "SUBMITTED", "AUTO_SUBMITTED", "GRADED", "EXPIRED"] as const;
const attemptSchema = new Schema({
  tenantId: { type: Schema.Types.ObjectId, ref: "Organization", required: true, immutable: true },
  courseId: { type: Schema.Types.ObjectId, ref: "Course", required: true, immutable: true },
  assessmentId: { type: Schema.Types.ObjectId, ref: "Assessment", required: true, immutable: true },
  studentId: { type: Schema.Types.ObjectId, ref: "User", required: true, immutable: true },
  attemptNumber: { type: Number, required: true, min: 1 },
  state: { type: String, enum: ATTEMPT_STATES, required: true, default: "IN_PROGRESS" },
  questionOrder: { type: [Schema.Types.ObjectId], required: true, default: [] },
  startedAt: { type: Date, required: true },
  expiresAt: { type: Date, default: null },
  submittedAt: { type: Date, default: null },
  autoScore: { type: Number, min: 0, required: true, default: 0 },
  marksAwarded: { type: Number, min: 0, default: null },
  percentage: { type: Number, min: 0, max: 100, default: null },
  passed: { type: Boolean, default: null },
  gradingStatus: { type: String, enum: ["not_started", "needs_review", "in_progress", "finalized"], default: "not_started" },
  feedback: { type: String, maxlength: 5000, default: "" },
  gradedBy: { type: Schema.Types.ObjectId, ref: "User", default: null },
  gradedAt: { type: Date, default: null },
  activeKey: { type: String, default: undefined, select: false },
  version: { type: Number, default: 0 },
}, { timestamps: true, versionKey: false });
attemptSchema.index({ assessmentId: 1, studentId: 1, attemptNumber: 1 }, { unique: true });
attemptSchema.index({ activeKey: 1 }, { unique: true, sparse: true });
attemptSchema.index({ tenantId: 1, courseId: 1, assessmentId: 1, studentId: 1, createdAt: -1 });
attemptSchema.index({ tenantId: 1, assessmentId: 1, state: 1, submittedAt: -1 });
export const AssessmentAttemptModel = model("AssessmentAttempt", attemptSchema, "assessment_attempts");
