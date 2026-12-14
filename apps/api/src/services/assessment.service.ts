import mongoose, { Types } from "mongoose";
import { randomInt } from "node:crypto";
import { AssessmentModel } from "../models/assessment.model.js";
import { AssessmentQuestionModel } from "../models/assessment-question.model.js";
import { AssessmentAttemptModel } from "../models/assessment-attempt.model.js";
import { AssessmentAnswerModel } from "../models/assessment-answer.model.js";
import { CourseModel } from "../models/course.model.js";
import { EnrollmentModel } from "../models/enrollment.model.js";
import { LessonModel } from "../models/lesson.model.js";
import { OrganizationMembershipModel } from "../models/organization-membership.model.js";
import { OrganizationModel } from "../models/organization.model.js";
import { rolesAllow } from "./organization.service.js";
import { assessmentInputSchema, questionInputSchema } from "../validators/assessment.validators.js";
import { recalculateCourseCompletion } from "./certificate.service.js";

export class AssessmentError extends Error {
  constructor(readonly status: 400 | 403 | 404 | 409 | 422, readonly code: string) { super(code); }
}
const oid = (value: string) => { if (!/^[a-f\d]{24}$/i.test(value)) throw new AssessmentError(404, "NOT_FOUND"); return new Types.ObjectId(value); };
const isDuplicate = (error: unknown) => typeof error === "object" && error !== null && "code" in error && error.code === 11000;
const idString = (value: unknown) => String(value);

async function managedCourse(courseId: string, actorId: string) {
  const course = await CourseModel.findOne({ _id: oid(courseId), ownerScope: "organization" }).select("tenantId ownerId status sections").lean();
  if (!course?.tenantId) throw new AssessmentError(404, "NOT_FOUND");
  const [org, member] = await Promise.all([
    OrganizationModel.exists({ _id: course.tenantId, status: "active" }),
    OrganizationMembershipModel.findOne({ tenantId: course.tenantId, userId: oid(actorId), status: "active" }).select("roles").lean(),
  ]);
  if (!org || !member) throw new AssessmentError(404, "NOT_FOUND");
  if (!rolesAllow(member.roles, "course.manage") && !(course.ownerId.equals(oid(actorId)) && rolesAllow(member.roles, "course.manage.own"))) throw new AssessmentError(404, "NOT_FOUND");
  return course;
}
async function instructorAssessment(courseId: string, assessmentId: string, actorId: string) {
  const course = await managedCourse(courseId, actorId);
  const assessment = await AssessmentModel.findOne({ _id: oid(assessmentId), courseId: course._id, tenantId: course.tenantId });
  if (!assessment) throw new AssessmentError(404, "NOT_FOUND");
  return { course, assessment };
}
function assessmentDto(item: Record<string, any>) {
  const value = typeof item.toObject === "function" ? item.toObject() : { ...item };
  for (const key of ["__v", "mutationVersion"]) delete value[key];
  return { ...value, id: idString(value._id), _id: undefined };
}
function questionDto(question: Record<string, any>, reveal = false) {
  const item = typeof question.toObject === "function" ? question.toObject() : { ...question };
  const answers = item.correctAnswers ?? [];
  delete item.correctAnswers; delete item.__v;
  return { ...item, id: idString(item._id), _id: undefined, ...(reveal ? { correctAnswers: answers } : {}) };
}
function answerDto(answer: Record<string, any>) {
  const value = typeof answer.toObject === "function" ? answer.toObject() : { ...answer };
  delete value.__v; delete value.version;
  return { ...value, id: idString(value._id), questionId: idString(value.questionId), _id: undefined };
}
function attemptDto(attempt: Record<string, any>) {
  const value = typeof attempt.toObject === "function" ? attempt.toObject() : { ...attempt };
  for (const key of ["__v", "activeKey", "version"]) delete value[key];
  return { ...value, id: idString(value._id), _id: undefined, assessmentId: idString(value.assessmentId) };
}
function studentAttemptDto(attempt: Record<string, any>, assessment: { resultVisibility: string }) {
  const result = attemptDto(attempt) as Record<string, unknown>;
  const visible = assessment.resultVisibility === "immediate" || (assessment.resultVisibility === "after_grading" && attempt.gradingStatus === "finalized");
  if (!visible || assessment.resultVisibility === "instructor_only") {
    for (const key of ["autoScore", "marksAwarded", "percentage", "passed", "feedback"]) delete result[key];
  }
  return result;
}
async function requireEnrollment(courseId: Types.ObjectId, tenantId: Types.ObjectId, studentId: string, session?: mongoose.ClientSession) {
  const enrollment = await EnrollmentModel.findOne({ courseId, tenantId, studentId: oid(studentId), status: { $in: ["active", "completed"] } }).session(session ?? null);
  if (!enrollment) throw new AssessmentError(404, "NOT_FOUND");
  return enrollment;
}
function isAvailable(assessment: { status: string; availableFrom?: Date | null; availableUntil?: Date | null }, now = new Date()) {
  return assessment.status === "published" && (!assessment.availableFrom || assessment.availableFrom <= now) && (!assessment.availableUntil || assessment.availableUntil > now);
}

export async function createAssessment(actorId: string, courseId: string, input: Record<string, any>) {
  const course = await managedCourse(courseId, actorId);
  if (input.sectionId && !course.sections.some((section: any) => String(section._id) === input.sectionId)) throw new AssessmentError(404, "NOT_FOUND");
  if (input.lessonId && !await LessonModel.exists({ _id: oid(input.lessonId), courseId: course._id, tenantId: course.tenantId })) throw new AssessmentError(404, "NOT_FOUND");
  const assessment = await AssessmentModel.create({ ...input, tenantId: course.tenantId, courseId: course._id, createdBy: oid(actorId) });
  return assessmentDto(assessment);
}
export async function listInstructorAssessments(actorId: string, courseId: string) {
  const course = await managedCourse(courseId, actorId);
  const assessments = await AssessmentModel.find({ courseId: course._id, tenantId: course.tenantId }).sort({ updatedAt: -1 }).lean();
  return assessments.map(assessmentDto);
}
export async function updateAssessment(actorId: string, courseId: string, assessmentId: string, input: Record<string, any>) {
  const { course, assessment } = await instructorAssessment(courseId, assessmentId, actorId);
  if (assessment.status === "archived") throw new AssessmentError(409, "ASSESSMENT_ARCHIVED");
  if (await AssessmentAttemptModel.exists({ assessmentId: assessment._id })) throw new AssessmentError(409, "ASSESSMENT_HAS_ATTEMPTS");
  if (input.sectionId && !course.sections.some((section: any) => String(section._id) === input.sectionId)) throw new AssessmentError(404, "NOT_FOUND");
  if (input.lessonId && !await LessonModel.exists({ _id: oid(input.lessonId), courseId: course._id, tenantId: course.tenantId })) throw new AssessmentError(404, "NOT_FOUND");
  const current = assessment.toObject();
  const merged: Record<string, any> = { ...current, ...input, sectionId: Object.hasOwn(input, "sectionId") ? input.sectionId : current.sectionId ? String(current.sectionId) : null, lessonId: Object.hasOwn(input, "lessonId") ? input.lessonId : current.lessonId ? String(current.lessonId) : null, availableFrom: input.availableFrom === undefined ? current.availableFrom?.toISOString() ?? null : input.availableFrom, availableUntil: input.availableUntil === undefined ? current.availableUntil?.toISOString() ?? null : input.availableUntil };
  const parsed = assessmentInputSchema.safeParse(Object.fromEntries(["title", "description", "instructions", "type", "sectionId", "lessonId", "passingPercentage", "durationMinutes", "attemptLimit", "availableFrom", "availableUntil", "randomizeQuestions", "allowAnswerReview", "resultVisibility", "requiredForCompletion"].map((key) => [key, merged[key]])));
  if (!parsed.success) throw new AssessmentError(422, "INVALID_ASSESSMENT");
  Object.assign(assessment, parsed.data);
  await assessment.save();
  return assessmentDto(assessment);
}
export async function publishAssessment(actorId: string, courseId: string, assessmentId: string, status: "published" | "draft" | "archived") {
  const { assessment } = await instructorAssessment(courseId, assessmentId, actorId);
  if (assessment.status === "archived" && status !== "archived") throw new AssessmentError(409, "ASSESSMENT_ARCHIVED");
  if (status === "published") {
    const questions = await AssessmentQuestionModel.find({ assessmentId: assessment._id }).select("marks").lean();
    if (!questions.length) throw new AssessmentError(422, "ASSESSMENT_NEEDS_QUESTIONS");
    assessment.totalMarks = questions.reduce((sum, question) => sum + question.marks, 0);
    assessment.publishedAt = new Date();
  }
  assessment.status = status;
  await assessment.save();
  return assessmentDto(assessment);
}
export async function listInstructorQuestions(actorId: string, courseId: string, assessmentId: string) {
  const { assessment } = await instructorAssessment(courseId, assessmentId, actorId);
  const questions = await AssessmentQuestionModel.find({ assessmentId: assessment._id }).select("+correctAnswers").sort({ position: 1 }).lean();
  return questions.map((question) => questionDto(question, true));
}
export async function saveQuestion(actorId: string, courseId: string, assessmentId: string, input: Record<string, any>, questionId?: string) {
  const { assessment, course } = await instructorAssessment(courseId, assessmentId, actorId);
  if (assessment.status !== "draft") throw new AssessmentError(409, "ASSESSMENT_LOCKED");
  if (await AssessmentAttemptModel.exists({ assessmentId: assessment._id })) throw new AssessmentError(409, "ASSESSMENT_HAS_ATTEMPTS");
  if (assessment.type === "assignment" && input.autoGrade) throw new AssessmentError(422, "ASSIGNMENTS_REQUIRE_MANUAL_GRADING");
  const data = { ...input, tenantId: course.tenantId, courseId: course._id, assessmentId: assessment._id };
  if (questionId) {
    const question = await AssessmentQuestionModel.findOne({ _id: oid(questionId), assessmentId: assessment._id }).select("+correctAnswers");
    if (!question) throw new AssessmentError(404, "NOT_FOUND");
    const current = question.toObject();
    const merged: Record<string, any> = { ...current, ...input };
    const parsed = questionInputSchema.safeParse(Object.fromEntries(["type", "text", "explanation", "marks", "position", "required", "options", "correctAnswers", "autoGrade", "caseSensitive"].map((key) => [key, merged[key]])));
    if (!parsed.success) throw new AssessmentError(422, "INVALID_QUESTION");
    if (assessment.type === "assignment" && parsed.data.autoGrade) throw new AssessmentError(422, "ASSIGNMENTS_REQUIRE_MANUAL_GRADING");
    Object.assign(question, { ...parsed.data, ...data });
    try { await question.save(); } catch (error) { if (isDuplicate(error)) throw new AssessmentError(409, "QUESTION_POSITION_CONFLICT"); throw error; }
    return questionDto(question, true);
  }
  const count = await AssessmentQuestionModel.countDocuments({ assessmentId: assessment._id });
  if (count >= 100) throw new AssessmentError(422, "QUESTION_LIMIT_REACHED");
  let question;
  try { question = await AssessmentQuestionModel.create({ ...data, position: input.position ?? count }); }
  catch (error) { if (isDuplicate(error)) throw new AssessmentError(409, "QUESTION_POSITION_CONFLICT"); throw error; }
  return questionDto(question, true);
}
export async function deleteQuestion(actorId: string, courseId: string, assessmentId: string, questionId: string) {
  const { assessment } = await instructorAssessment(courseId, assessmentId, actorId);
  if (assessment.status !== "draft") throw new AssessmentError(409, "ASSESSMENT_LOCKED");
  if (await AssessmentAttemptModel.exists({ assessmentId: assessment._id })) throw new AssessmentError(409, "ASSESSMENT_HAS_ATTEMPTS");
  const deleted = await AssessmentQuestionModel.deleteOne({ _id: oid(questionId), assessmentId: assessment._id });
  if (!deleted.deletedCount) throw new AssessmentError(404, "NOT_FOUND");
  return { deleted: true };
}

export async function listStudentAssessments(studentId: string, courseId: string) {
  const course = await CourseModel.findOne({ _id: oid(courseId), status: "published", ownerScope: "organization" }).select("_id tenantId").lean();
  if (!course?.tenantId) throw new AssessmentError(404, "NOT_FOUND");
  await requireEnrollment(course._id, course.tenantId, studentId);
  const now = new Date();
  const assessments = await AssessmentModel.find({ courseId: course._id, tenantId: course.tenantId, status: "published", $or: [{ availableFrom: null }, { availableFrom: { $lte: now } }] }).sort({ createdAt: -1 }).lean();
  const output = [];
  for (const assessment of assessments) {
    const [count, active] = await Promise.all([
      AssessmentAttemptModel.countDocuments({ assessmentId: assessment._id, studentId: oid(studentId) }),
      AssessmentAttemptModel.findOne({ assessmentId: assessment._id, studentId: oid(studentId), state: "IN_PROGRESS", $or: [{ expiresAt: null }, { expiresAt: { $gt: now } }] }).select("_id state expiresAt").lean(),
    ]);
    output.push({ ...assessmentDto(assessment), attemptCount: count, attemptsRemaining: Math.max(0, assessment.attemptLimit - count), activeAttemptId: active ? idString(active._id) : null, currentlyAvailable: isAvailable(assessment) });
  }
  return output;
}
async function studentAssessment(studentId: string, courseId: string, assessmentId: string) {
  const course = await CourseModel.findOne({ _id: oid(courseId), status: "published", ownerScope: "organization" }).select("_id tenantId").lean();
  if (!course?.tenantId) throw new AssessmentError(404, "NOT_FOUND");
  await requireEnrollment(course._id, course.tenantId, studentId);
  const assessment = await AssessmentModel.findOne({ _id: oid(assessmentId), courseId: course._id, tenantId: course.tenantId });
  if (!assessment || assessment.status !== "published") throw new AssessmentError(404, "NOT_FOUND");
  return { course, assessment };
}
async function studentAttempt(studentId: string, courseId: string, assessmentId: string, attemptId: string) {
  const { course, assessment } = await studentAssessment(studentId, courseId, assessmentId);
  const attempt = await AssessmentAttemptModel.findOne({ _id: oid(attemptId), assessmentId: assessment._id, courseId: course._id, tenantId: course.tenantId, studentId: oid(studentId) });
  if (!attempt) throw new AssessmentError(404, "NOT_FOUND");
  return { course, assessment, attempt };
}
function normalized(value: string, caseSensitive: boolean) { const trimmed = value.trim().normalize("NFKC"); return caseSensitive ? trimmed : trimmed.toLocaleLowerCase("en-US"); }
function equalAnswer(actual: unknown, expected: string[], question: { type: string; caseSensitive: boolean }) {
  if (question.type === "multiple_select") return Array.isArray(actual) && [...actual].sort().join("\0") === [...expected].sort().join("\0");
  if (typeof actual !== "string") return false;
  return expected.some((item) => normalized(actual, question.caseSensitive) === normalized(item, question.caseSensitive));
}
async function closeAttempt(attempt: any, automatic: boolean, totalMarks: number, passingPercentage: number) {
  const questions = await AssessmentQuestionModel.find({ _id: { $in: attempt.questionOrder }, assessmentId: attempt.assessmentId }).select("+correctAnswers").lean();
  const answers: any[] = await AssessmentAnswerModel.find({ attemptId: attempt._id }).lean();
  let autoScore = 0; let needsReview = false;
  for (const question of questions) {
    let answer: any = answers.find((item) => item.questionId.equals(question._id));
    if (!answer) {
      answer = await AssessmentAnswerModel.findOneAndUpdate(
        { attemptId: attempt._id, questionId: question._id },
        { $setOnInsert: { tenantId: attempt.tenantId, courseId: attempt.courseId, assessmentId: attempt.assessmentId, attemptId: attempt._id, studentId: attempt.studentId, questionId: question._id, answer: null } },
        { upsert: true, new: true },
      );
    }
    if (question.autoGrade && question.correctAnswers?.length) {
      const score = equalAnswer(answer.answer, question.correctAnswers, question) ? question.marks : 0;
      autoScore += score;
      await AssessmentAnswerModel.updateOne({ _id: answer._id }, { $set: { marksAwarded: score } });
    } else {
      needsReview = true;
    }
  }
  const now = new Date();
  const percentage = totalMarks > 0 ? Math.round(autoScore / totalMarks * 10000) / 100 : 0;
  const passed = percentage >= passingPercentage;
  const updated = await AssessmentAttemptModel.findOneAndUpdate(
    { _id: attempt._id, state: "IN_PROGRESS" },
    {
      $set: {
        autoScore,
        state: needsReview ? (automatic ? "AUTO_SUBMITTED" : "SUBMITTED") : "GRADED",
        submittedAt: now,
        gradingStatus: needsReview ? "needs_review" : "finalized",
        ...(needsReview ? {} : { marksAwarded: autoScore, percentage, passed }),
      },
      $unset: { activeKey: 1 },
    },
    { new: true },
  );
  return updated ?? attempt;
}
export async function startAttempt(studentId: string, courseId: string, assessmentId: string) {
  try {
    return await mongoose.connection.transaction(async (session) => {
      const { course, assessment } = await studentAssessment(studentId, courseId, assessmentId);
      const enrollment = await EnrollmentModel.findOneAndUpdate({ courseId: course._id, tenantId: course.tenantId, studentId: oid(studentId), status: "active" }, { $inc: { progressVersion: 1 } }, { new: true, session });
      if (!enrollment) throw new AssessmentError(404, "NOT_FOUND");
      const now = new Date();
      if (!isAvailable(assessment, now)) throw new AssessmentError(409, "ASSESSMENT_UNAVAILABLE");
      const existing = await AssessmentAttemptModel.findOne({ assessmentId: assessment._id, studentId: oid(studentId), state: "IN_PROGRESS" }).session(session);
      if (existing) return attemptDto(existing);
      const previousCount = await AssessmentAttemptModel.countDocuments({ assessmentId: assessment._id, studentId: oid(studentId) }).session(session);
      if (previousCount >= assessment.attemptLimit) throw new AssessmentError(409, "ATTEMPT_LIMIT_REACHED");
      const questions = await AssessmentQuestionModel.find({ assessmentId: assessment._id }).select("_id").sort({ position: 1 }).session(session).lean();
      if (!questions.length) throw new AssessmentError(409, "ASSESSMENT_EMPTY");
      const ids = questions.map((item) => item._id);
      if (assessment.randomizeQuestions) for (let index = ids.length - 1; index > 0; index--) { const swap = randomInt(index + 1); [ids[index], ids[swap]] = [ids[swap]!, ids[index]!]; }
      const durationDeadline = assessment.durationMinutes ? new Date(now.getTime() + assessment.durationMinutes * 60000) : null;
      const expiresAt = assessment.availableUntil && durationDeadline
        ? new Date(Math.min(assessment.availableUntil.getTime(), durationDeadline.getTime()))
        : assessment.availableUntil ?? durationDeadline;
      const [attempt] = await AssessmentAttemptModel.create([{
        tenantId: course.tenantId, courseId: course._id, assessmentId: assessment._id, studentId: oid(studentId), attemptNumber: previousCount + 1,
        questionOrder: ids, startedAt: now, expiresAt, activeKey: `${assessment._id}:${studentId}`,
      }], { session });
      return attemptDto(attempt!);
    });
  } catch (error) {
    if (isDuplicate(error)) {
      const active = await AssessmentAttemptModel.findOne({ assessmentId: oid(assessmentId), studentId: oid(studentId), state: "IN_PROGRESS" });
      if (active) return attemptDto(active);
      throw new AssessmentError(409, "ATTEMPT_LIMIT_REACHED");
    }
    throw error;
  }
}
async function buildAttempt(studentId: string, courseId: string, assessmentId: string, attemptId: string) {
  const { assessment, attempt } = await studentAttempt(studentId, courseId, assessmentId, attemptId);
  if (attempt.state === "IN_PROGRESS" && attempt.expiresAt && attempt.expiresAt <= new Date()) {
    await closeAttempt(attempt, true, assessment.totalMarks, assessment.passingPercentage);
    await recalculateCourseCompletion(studentId, courseId, `assessment:${attemptId}`);
  }
  const fresh = await AssessmentAttemptModel.findById(attempt._id);
  const answerRows = await AssessmentAnswerModel.find({ attemptId: attempt._id }).lean();
  const reveal = assessment.allowAnswerReview && assessment.resultVisibility !== "instructor_only" && ["SUBMITTED", "AUTO_SUBMITTED", "GRADED", "EXPIRED"].includes(fresh!.state)
    && (assessment.resultVisibility === "immediate" || fresh!.state === "GRADED");
  const questionRows = await AssessmentQuestionModel.find({ _id: { $in: fresh!.questionOrder }, assessmentId: assessment._id }).select(reveal ? "+correctAnswers" : "").lean();
  const byId = new Map(questionRows.map((question) => [idString(question._id), question]));
  const answersByQuestion = new Map(answerRows.map((answer) => [idString(answer.questionId), answer]));
  const questions = fresh!.questionOrder.map((questionId) => {
    const question = byId.get(idString(questionId));
    if (!question) return null;
    const saved = answersByQuestion.get(idString(questionId));
    return { ...questionDto(question, reveal), answer: saved ? saved.answer : null, markedForReview: saved?.markedForReview ?? false, ...(reveal && saved ? { marksAwarded: saved.marksAwarded, feedback: saved.feedback } : {}) };
  }).filter(Boolean);
  return { assessment: { ...assessmentDto(assessment), questions: undefined }, attempt: studentAttemptDto(fresh!, assessment), questions, answers: undefined, canReview: reveal };
}
export async function getAttempt(studentId: string, courseId: string, assessmentId: string, attemptId: string) { return buildAttempt(studentId, courseId, assessmentId, attemptId); }
export async function saveAnswer(studentId: string, courseId: string, assessmentId: string, attemptId: string, questionId: string, input: { answer: string | string[] | null; markedForReview: boolean }) {
  const { assessment, attempt, course } = await studentAttempt(studentId, courseId, assessmentId, attemptId);
  if (attempt.state !== "IN_PROGRESS") throw new AssessmentError(409, "ATTEMPT_CLOSED");
  if (attempt.expiresAt && attempt.expiresAt <= new Date()) {
    await closeAttempt(attempt, true, assessment.totalMarks, assessment.passingPercentage);
    await recalculateCourseCompletion(studentId, courseId, `assessment:${attemptId}`);
    throw new AssessmentError(409, "ATTEMPT_EXPIRED");
  }
  if (!attempt.questionOrder.some((item) => item.equals(oid(questionId)))) throw new AssessmentError(404, "NOT_FOUND");
  const question = await AssessmentQuestionModel.findOne({ _id: oid(questionId), assessmentId: assessment._id }).select("type options").lean();
  if (!question) throw new AssessmentError(404, "NOT_FOUND");
  if (question.type === "multiple_select") {
    if (input.answer !== null && !Array.isArray(input.answer)) throw new AssessmentError(422, "INVALID_ANSWER");
  } else if (Array.isArray(input.answer)) {
    throw new AssessmentError(422, "INVALID_ANSWER");
  }
  if (question.type === "true_false" && input.answer !== null && (typeof input.answer !== "string" || !["true", "false"].includes(input.answer))) {
    throw new AssessmentError(422, "INVALID_ANSWER");
  }
  const value = input.answer;
  const selected = Array.isArray(value) ? value : value === null ? [] : [value];
  if (selected.some((item) => typeof item !== "string" || item.length > 10000 || (question.options.length && !question.options.some((option: any) => option.id === item)))) throw new AssessmentError(422, "INVALID_ANSWER");
  const saved = await AssessmentAnswerModel.findOneAndUpdate(
    { attemptId: attempt._id, questionId: question._id, studentId: oid(studentId), tenantId: course.tenantId },
    { $set: { answer: input.answer, markedForReview: input.markedForReview }, $setOnInsert: { tenantId: course.tenantId, courseId: course._id, assessmentId: assessment._id, attemptId: attempt._id, studentId: oid(studentId), questionId: question._id } },
    { upsert: true, new: true, runValidators: true },
  );
  return { answer: answerDto(saved) };
}
export async function submitAttempt(studentId: string, courseId: string, assessmentId: string, attemptId: string) {
  const { assessment, attempt } = await studentAttempt(studentId, courseId, assessmentId, attemptId);
  if (attempt.state !== "IN_PROGRESS") return buildAttempt(studentId, courseId, assessmentId, attemptId);
  const automatic = Boolean(attempt.expiresAt && attempt.expiresAt <= new Date());
  if (!automatic) {
    const [questions, answers] = await Promise.all([
      AssessmentQuestionModel.find({ _id: { $in: attempt.questionOrder }, required: true }).select("_id").lean(),
      AssessmentAnswerModel.find({ attemptId: attempt._id }).select("questionId answer").lean(),
    ]);
    const answered = new Set(answers.filter((item) => item.answer !== null && item.answer !== "" && (!Array.isArray(item.answer) || item.answer.length > 0)).map((item) => idString(item.questionId)));
    if (questions.some((question) => !answered.has(idString(question._id)))) throw new AssessmentError(422, "REQUIRED_ANSWERS_MISSING");
  }
  await closeAttempt(attempt, automatic, assessment.totalMarks, assessment.passingPercentage);
  const result = await buildAttempt(studentId, courseId, assessmentId, attemptId);
  await recalculateCourseCompletion(studentId, courseId, `assessment:${attemptId}`);
  return result;
}
export async function studentAttemptHistory(studentId: string, courseId: string, assessmentId: string) {
  const { assessment } = await studentAssessment(studentId, courseId, assessmentId);
  const attempts = await AssessmentAttemptModel.find({ assessmentId: assessment._id, studentId: oid(studentId) }).sort({ attemptNumber: -1 }).lean();
  return attempts.map((attempt) => {
    const visible = assessment.resultVisibility === "immediate" || (assessment.resultVisibility === "after_grading" && attempt.gradingStatus === "finalized");
    const safeAttempt = studentAttemptDto(attempt, assessment);
    if (!visible) for (const key of ["marksAwarded", "percentage", "passed", "feedback", "autoScore"]) delete (safeAttempt as Record<string, unknown>)[key];
    return safeAttempt;
  });
}

export async function instructorSubmissions(actorId: string, courseId: string, assessmentId: string) {
  const { assessment } = await instructorAssessment(courseId, assessmentId, actorId);
  const attempts = await AssessmentAttemptModel.find({ assessmentId: assessment._id }).sort({ submittedAt: -1, createdAt: -1 }).populate("studentId", "displayName email").lean();
  return attempts.map((attempt: any) => ({ ...attemptDto(attempt), student: attempt.studentId ? { id: idString(attempt.studentId._id), displayName: attempt.studentId.displayName, email: attempt.studentId.email } : null }));
}
export async function instructorSubmission(actorId: string, courseId: string, assessmentId: string, attemptId: string) {
  const { assessment } = await instructorAssessment(courseId, assessmentId, actorId);
  const attempt = await AssessmentAttemptModel.findOne({ _id: oid(attemptId), assessmentId: assessment._id }).populate("studentId", "displayName email");
  if (!attempt) throw new AssessmentError(404, "NOT_FOUND");
  const [questions, answers] = await Promise.all([
    AssessmentQuestionModel.find({ assessmentId: assessment._id }).select("+correctAnswers").sort({ position: 1 }).lean(),
    AssessmentAnswerModel.find({ attemptId: attempt._id }).lean(),
  ]);
  const answerMap = new Map(answers.map((answer) => [idString(answer.questionId), answer]));
  return { assessment: assessmentDto(assessment), attempt: attemptDto(attempt), student: (attempt.studentId as any)?.toObject?.() ?? attempt.studentId, questions: questions.map((question) => ({ ...questionDto(question, true), answer: answerMap.get(idString(question._id))?.answer ?? null, marksAwarded: answerMap.get(idString(question._id))?.marksAwarded ?? null, feedback: answerMap.get(idString(question._id))?.feedback ?? "" })) };
}
export async function gradeAnswer(actorId: string, courseId: string, assessmentId: string, attemptId: string, questionId: string, marksAwarded: number, feedback: string) {
  const { assessment } = await instructorAssessment(courseId, assessmentId, actorId);
  const question = await AssessmentQuestionModel.findOne({ _id: oid(questionId), assessmentId: assessment._id }).select("marks autoGrade").lean();
  if (!question || question.autoGrade || marksAwarded > question.marks) throw new AssessmentError(422, "INVALID_GRADE");
  const attempt = await AssessmentAttemptModel.findOne({ _id: oid(attemptId), assessmentId: assessment._id, state: { $in: ["SUBMITTED", "AUTO_SUBMITTED", "GRADED"] } });
  if (!attempt) throw new AssessmentError(404, "NOT_FOUND");
  if (attempt.gradingStatus === "finalized") throw new AssessmentError(409, "GRADE_FINALIZED");
  const answer = await AssessmentAnswerModel.findOneAndUpdate({ attemptId: attempt._id, questionId: question._id, version: (await AssessmentAnswerModel.findOne({ attemptId: attempt._id, questionId: question._id }).select("version").lean())?.version ?? 0 }, { $set: { marksAwarded, feedback, gradedBy: oid(actorId), gradedAt: new Date() }, $inc: { version: 1 } }, { new: true });
  if (!answer) throw new AssessmentError(409, "GRADING_CONFLICT");
  attempt.gradingStatus = "in_progress";
  await attempt.save();
  return { answer: answerDto(answer) };
}
export async function finalizeGrading(actorId: string, courseId: string, assessmentId: string, attemptId: string, feedback: string) {
  const { assessment } = await instructorAssessment(courseId, assessmentId, actorId);
  const attempt = await AssessmentAttemptModel.findOne({ _id: oid(attemptId), assessmentId: assessment._id, state: { $in: ["SUBMITTED", "AUTO_SUBMITTED", "GRADED"] } });
  if (!attempt) throw new AssessmentError(404, "NOT_FOUND");
  if (attempt.gradingStatus === "finalized") throw new AssessmentError(409, "GRADE_FINALIZED");
  const [questions, answers] = await Promise.all([
    AssessmentQuestionModel.find({ assessmentId: assessment._id }).select("marks autoGrade").lean(),
    AssessmentAnswerModel.find({ attemptId: attempt._id }).lean(),
  ]);
  let total = 0;
  for (const question of questions) {
    const answer = answers.find((item) => item.questionId.equals(question._id));
    if (!question.autoGrade && answer?.marksAwarded == null) throw new AssessmentError(409, "GRADING_INCOMPLETE");
    total += answer?.marksAwarded ?? 0;
  }
  attempt.marksAwarded = Math.min(total, assessment.totalMarks);
  attempt.percentage = assessment.totalMarks ? Math.round(attempt.marksAwarded / assessment.totalMarks * 10000) / 100 : 0;
  attempt.passed = attempt.percentage >= assessment.passingPercentage;
  attempt.feedback = feedback;
  attempt.gradedBy = oid(actorId);
  attempt.gradedAt = new Date();
  attempt.gradingStatus = "finalized";
  attempt.state = "GRADED";
  await attempt.save();
  await recalculateCourseCompletion(String(attempt.studentId), courseId, `assessment:${attemptId}`);
  return attemptDto(attempt);
}
