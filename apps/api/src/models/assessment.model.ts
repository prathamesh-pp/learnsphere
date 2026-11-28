import { Schema, model } from "mongoose";

export const ASSESSMENT_TYPES = ["practice_quiz", "graded_quiz", "timed_exam", "assignment"] as const;
export const ASSESSMENT_STATUSES = ["draft", "published", "archived"] as const;
const assessmentSchema = new Schema({
  tenantId: { type: Schema.Types.ObjectId, ref: "Organization", required: true, immutable: true },
  courseId: { type: Schema.Types.ObjectId, ref: "Course", required: true, immutable: true },
  createdBy: { type: Schema.Types.ObjectId, ref: "User", required: true, immutable: true },
  title: { type: String, required: true, trim: true, minlength: 1, maxlength: 160 },
  description: { type: String, trim: true, maxlength: 4000, default: "" },
  instructions: { type: String, trim: true, maxlength: 10000, default: "" },
  type: { type: String, enum: ASSESSMENT_TYPES, required: true },
  status: { type: String, enum: ASSESSMENT_STATUSES, required: true, default: "draft" },
  sectionId: { type: Schema.Types.ObjectId, default: null },
  lessonId: { type: Schema.Types.ObjectId, ref: "Lesson", default: null },
  totalMarks: { type: Number, min: 0, required: true, default: 0 },
  passingPercentage: { type: Number, min: 0, max: 100, required: true, default: 0 },
  durationMinutes: { type: Number, min: 1, max: 600, default: null },
  attemptLimit: { type: Number, min: 1, max: 20, required: true, default: 1 },
  availableFrom: { type: Date, default: null },
  availableUntil: { type: Date, default: null },
  randomizeQuestions: { type: Boolean, required: true, default: false },
  allowAnswerReview: { type: Boolean, required: true, default: false },
  resultVisibility: { type: String, enum: ["immediate", "after_grading", "instructor_only"], required: true, default: "after_grading" },
  requiredForCompletion: { type: Boolean, required: true, default: false },
  publishedAt: { type: Date, default: null },
  mutationVersion: { type: Number, default: 0, select: false },
}, { timestamps: true, versionKey: false });
assessmentSchema.index({ tenantId: 1, courseId: 1, status: 1, availableFrom: 1, availableUntil: 1 });
assessmentSchema.index({ courseId: 1, status: 1, createdAt: -1 });
export const AssessmentModel = model("Assessment", assessmentSchema, "assessments");
