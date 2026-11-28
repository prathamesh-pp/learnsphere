import { Schema, model } from "mongoose";

const answerSchema = new Schema({
  tenantId: { type: Schema.Types.ObjectId, ref: "Organization", required: true, immutable: true },
  courseId: { type: Schema.Types.ObjectId, ref: "Course", required: true, immutable: true },
  assessmentId: { type: Schema.Types.ObjectId, ref: "Assessment", required: true, immutable: true },
  attemptId: { type: Schema.Types.ObjectId, ref: "AssessmentAttempt", required: true, immutable: true },
  studentId: { type: Schema.Types.ObjectId, ref: "User", required: true, immutable: true },
  questionId: { type: Schema.Types.ObjectId, ref: "AssessmentQuestion", required: true, immutable: true },
  answer: { type: Schema.Types.Mixed, default: null },
  markedForReview: { type: Boolean, required: true, default: false },
  marksAwarded: { type: Number, min: 0, default: null },
  feedback: { type: String, maxlength: 2000, default: "" },
  gradedBy: { type: Schema.Types.ObjectId, ref: "User", default: null },
  gradedAt: { type: Date, default: null },
  version: { type: Number, default: 0 },
}, { timestamps: true, versionKey: false });
answerSchema.index({ attemptId: 1, questionId: 1 }, { unique: true });
answerSchema.index({ tenantId: 1, courseId: 1, assessmentId: 1, studentId: 1, attemptId: 1 });
export const AssessmentAnswerModel = model("AssessmentAnswer", answerSchema, "assessment_answers");
