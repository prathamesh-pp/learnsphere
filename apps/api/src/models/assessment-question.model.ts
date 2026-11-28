import { Schema, model } from "mongoose";

const optionSchema = new Schema({ id: { type: String, required: true }, text: { type: String, required: true, trim: true, maxlength: 500 } }, { _id: false });
const questionSchema = new Schema({
  tenantId: { type: Schema.Types.ObjectId, ref: "Organization", required: true, immutable: true },
  courseId: { type: Schema.Types.ObjectId, ref: "Course", required: true, immutable: true },
  assessmentId: { type: Schema.Types.ObjectId, ref: "Assessment", required: true, immutable: true },
  type: { type: String, enum: ["single_choice", "multiple_select", "true_false", "short_answer", "long_answer", "fill_blank"], required: true },
  text: { type: String, required: true, trim: true, maxlength: 10000 },
  explanation: { type: String, trim: true, maxlength: 4000, default: "" },
  marks: { type: Number, required: true, min: 0.01, max: 10000 },
  position: { type: Number, required: true, min: 0, max: 99 },
  required: { type: Boolean, required: true, default: true },
  options: { type: [optionSchema], default: [] },
  correctAnswers: { type: [String], default: [], select: false },
  autoGrade: { type: Boolean, required: true, default: false },
  caseSensitive: { type: Boolean, required: true, default: false },
}, { timestamps: true, versionKey: false });
questionSchema.index({ assessmentId: 1, position: 1 }, { unique: true });
questionSchema.index({ tenantId: 1, courseId: 1, assessmentId: 1 });
export const AssessmentQuestionModel = model("AssessmentQuestion", questionSchema, "assessment_questions");
