import assert from "node:assert/strict";
import test from "node:test";
import type { PrismaClient } from "@prisma/client";
import { PrismaAssessmentError, PrismaAssessmentService } from "../src/services/prisma-assessment.service.js";
import { answerInputSchema, assessmentInputSchema, questionInputSchema, updateAssessmentSchema, updateQuestionSchema } from "../src/validators/assessment.validators.js";
import { assignmentUploadGrantSchema } from "../src/validators/media.validators.js";

const validAssessment = { title: "Final exam", description: "", instructions: "Read each question", type: "timed_exam", passingPercentage: 70, durationMinutes: 60, attemptLimit: 2, availableFrom: null, availableUntil: null, randomizeQuestions: true, allowAnswerReview: true, resultVisibility: "after_grading" } as const;

test("assessment settings enforce timed duration, availability order and bounded attempts", () => {
  assert.equal(assessmentInputSchema.safeParse(validAssessment).success, true);
  assert.equal(assessmentInputSchema.safeParse({ ...validAssessment, durationMinutes: null }).success, false);
  assert.equal(assessmentInputSchema.safeParse({ ...validAssessment, attemptLimit: 21 }).success, false);
  assert.equal(assessmentInputSchema.safeParse({ ...validAssessment, availableFrom: "2026-01-02T00:00:00.000Z", availableUntil: "2026-01-01T00:00:00.000Z" }).success, false);
  assert.equal(updateAssessmentSchema.safeParse({ title: "Updated" }).success, true);
});

test("question schemas reject invalid answer keys and enforce manual grading for long answers", () => {
  const base = { text: "Choose one", explanation: "", marks: 2, required: true, options: [{ id: "a", text: "A" }, { id: "b", text: "B" }], correctAnswers: ["a"], autoGrade: true, caseSensitive: false };
  assert.equal(questionInputSchema.safeParse({ ...base, type: "single_choice" }).success, true);
  assert.equal(questionInputSchema.safeParse({ ...base, type: "single_choice", correctAnswers: ["missing"] }).success, false);
  assert.equal(questionInputSchema.safeParse({ ...base, type: "multiple_select", correctAnswers: ["a", "a"] }).success, true);
  assert.equal(questionInputSchema.safeParse({ ...base, type: "long_answer" }).success, false);
  assert.equal(questionInputSchema.safeParse({ ...base, type: "fill_blank", correctAnswers: [], autoGrade: false }).success, false);
  assert.equal(updateQuestionSchema.safeParse({ text: "Reworded" }).success, true);
});

test("answer and grading inputs do not accept client-supplied score or state", () => {
  assert.equal(answerInputSchema.safeParse({ answer: "a", markedForReview: false }).success, true);
  assert.equal(answerInputSchema.safeParse({ answer: "a", marksAwarded: 100, state: "GRADED" }).success, false);
});

test("all six question types validate according to grading rules", () => {
  const base = { text: "Question?", explanation: "", marks: 5, required: true, caseSensitive: false };
  assert.equal(questionInputSchema.safeParse({ ...base, type: "true_false", options: [], correctAnswers: ["true"], autoGrade: true }).success, true);
  assert.equal(questionInputSchema.safeParse({ ...base, type: "short_answer", options: [], correctAnswers: [], autoGrade: false }).success, true);
  assert.equal(questionInputSchema.safeParse({ ...base, type: "short_answer", options: [], correctAnswers: [], autoGrade: true }).success, false);
  assert.equal(questionInputSchema.safeParse({ ...base, type: "long_answer", options: [], correctAnswers: [], autoGrade: false }).success, true);
  assert.equal(questionInputSchema.safeParse({ ...base, type: "fill_blank", options: [], correctAnswers: ["42"], autoGrade: true }).success, true);
  assert.equal(assessmentInputSchema.safeParse({ ...validAssessment, requiredForCompletion: true }).success, true);
});

test("assignment attachment grants enforce safe names, MIME-extension pairing, size, and file count policy input", () => {
  const valid = { fileName: "submission.pdf", contentType: "application/pdf", sizeBytes: 1024 };
  assert.equal(assignmentUploadGrantSchema.safeParse(valid).success, true);
  assert.equal(assignmentUploadGrantSchema.safeParse({ ...valid, fileName: "../submission.pdf" }).success, false);
  assert.equal(assignmentUploadGrantSchema.safeParse({ ...valid, contentType: "text/html" }).success, false);
  assert.equal(assignmentUploadGrantSchema.safeParse({ ...valid, sizeBytes: 10 * 1024 * 1024 + 1 }).success, false);
});

test("assessment access requires current course-read membership even when enrolled", async () => {
  let enrollmentLookups = 0;
  const prisma = {
    course: { findFirst: async () => ({ id: "course-1", tenantId: "tenant-1" }) },
    enrollment: { findFirst: async () => { enrollmentLookups += 1; return { id: "enrollment-1" }; } },
    organizationMembership: { findFirst: async () => ({ roleBindings: [{ role: "MENTOR" }] }) },
  } as unknown as PrismaClient;
  const service = new PrismaAssessmentService(prisma);
  await assert.rejects(
    service.listStudentAssessments("student-1", "course-1"),
    (error: unknown) => error instanceof PrismaAssessmentError && error.status === 404 && error.code === "NOT_FOUND",
  );
  assert.equal(enrollmentLookups, 1);
});
