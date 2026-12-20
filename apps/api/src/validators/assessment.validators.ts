import { z } from "zod";
const ASSESSMENT_TYPES = ["practice_quiz", "graded_quiz", "timed_exam", "assignment"] as const;

const objectId = z.string().regex(/^[a-f\d]{24}$/i);
const assessmentFields = z.object({
  title: z.string().trim().min(1).max(160), description: z.string().trim().max(4000).default(""), instructions: z.string().trim().max(10000).default(""),
  type: z.enum(ASSESSMENT_TYPES), sectionId: objectId.nullable().optional(), lessonId: objectId.nullable().optional(),
  passingPercentage: z.number().min(0).max(100).default(0), durationMinutes: z.number().int().min(1).max(600).nullable().default(null),
  attemptLimit: z.number().int().min(1).max(20).default(1), availableFrom: z.iso.datetime().nullable().default(null), availableUntil: z.iso.datetime().nullable().default(null),
  randomizeQuestions: z.boolean().default(false), allowAnswerReview: z.boolean().default(false), resultVisibility: z.enum(["immediate", "after_grading", "instructor_only"]).default("after_grading"),
  requiredForCompletion: z.boolean().default(false),
}).strict();
function assessmentRules(value: z.infer<typeof assessmentFields>, context: z.RefinementCtx) {
  if (value.type === "timed_exam" && value.durationMinutes === null) context.addIssue({ code: "custom", path: ["durationMinutes"], message: "Timed examinations require a duration." });
  if (value.availableFrom && value.availableUntil && Date.parse(value.availableUntil) <= Date.parse(value.availableFrom)) context.addIssue({ code: "custom", path: ["availableUntil"], message: "Availability end must be after its start." });
}
export const assessmentInputSchema = assessmentFields.superRefine(assessmentRules);
export const updateAssessmentSchema = assessmentFields.partial().strict().superRefine((value, context) => {
  if (value.type === "timed_exam" && value.durationMinutes === null) context.addIssue({ code: "custom", path: ["durationMinutes"], message: "Timed examinations require a duration." });
  if (value.availableFrom && value.availableUntil && Date.parse(value.availableUntil) <= Date.parse(value.availableFrom)) context.addIssue({ code: "custom", path: ["availableUntil"], message: "Availability end must be after its start." });
}).refine((value) => Object.keys(value).length > 0);

const questionFields = z.object({
  type: z.enum(["single_choice", "multiple_select", "true_false", "short_answer", "long_answer", "fill_blank"]),
  text: z.string().trim().min(1).max(10000), explanation: z.string().trim().max(4000).default(""), marks: z.number().positive().max(10000),
  position: z.number().int().min(0).max(99).optional(), required: z.boolean().default(true),
  options: z.array(z.object({ id: z.string().regex(/^[a-zA-Z0-9_-]{1,40}$/), text: z.string().trim().min(1).max(500) }).strict()).max(20).default([]),
  correctAnswers: z.array(z.string().trim().min(1).max(1000)).max(20).default([]), autoGrade: z.boolean().default(false), caseSensitive: z.boolean().default(false),
}).strict();
function questionRules(value: z.infer<typeof questionFields>, context: z.RefinementCtx) {
  const optionIds = value.options.map((option) => option.id);
  if (new Set(optionIds).size !== optionIds.length) context.addIssue({ code: "custom", path: ["options"], message: "Option IDs must be unique." });
  if (["single_choice", "multiple_select"].includes(value.type)) {
    if (value.options.length < 2) context.addIssue({ code: "custom", path: ["options"], message: "Choice questions require at least two options." });
    if (!value.correctAnswers.length || value.correctAnswers.some((answer) => !optionIds.includes(answer))) context.addIssue({ code: "custom", path: ["correctAnswers"], message: "Correct answers must reference available options." });
    if (value.type === "single_choice" && value.correctAnswers.length !== 1) context.addIssue({ code: "custom", path: ["correctAnswers"], message: "Single-choice questions require one correct option." });
  } else if (value.type === "true_false") {
    if (value.correctAnswers.length !== 1 || !["true", "false"].includes(value.correctAnswers[0]!)) context.addIssue({ code: "custom", path: ["correctAnswers"], message: "True/false questions require one boolean answer." });
  } else if (value.type === "long_answer") {
    if (value.autoGrade) context.addIssue({ code: "custom", path: ["autoGrade"], message: "Long-answer questions require manual grading." });
  } else if (value.type === "short_answer" && value.autoGrade && value.correctAnswers.length === 0) {
    context.addIssue({ code: "custom", path: ["correctAnswers"], message: "Exact-match grading needs at least one accepted answer." });
  } else if (value.type === "fill_blank" && (!value.autoGrade || value.correctAnswers.length === 0)) {
    context.addIssue({ code: "custom", path: ["correctAnswers"], message: "Fill-in-the-blank questions need exact-match answer keys." });
  }
}
export const questionInputSchema = questionFields.superRefine(questionRules);
export const updateQuestionSchema = questionFields.partial().strict().refine((value) => Object.keys(value).length > 0);
export const answerInputSchema = z.object({ answer: z.union([z.string().max(10000), z.array(z.string().max(1000)).max(20)]).nullable(), markedForReview: z.boolean().default(false) }).strict();
export const gradeAnswerSchema = z.object({ marksAwarded: z.number().min(0).max(10000), feedback: z.string().trim().max(2000).default("") }).strict();
export const finalizeGradeSchema = z.object({ feedback: z.string().trim().max(5000).default("") }).strict();
