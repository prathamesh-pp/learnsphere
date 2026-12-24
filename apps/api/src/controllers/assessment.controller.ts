import type { NextFunction, Request, Response } from "express";
import { PrismaAssessmentError } from "../services/prisma-assessment.service.js";
import { PrismaMediaError } from "../services/prisma-media.service.js";
import { prismaServices } from "../services/prisma-runtime.js";

function fail(error: unknown, response: Response, next: NextFunction) {
  if (error instanceof PrismaAssessmentError) {
    const message = error.status === 404 ? "The requested resource was not found." : error.status === 403 ? "Access is not permitted." : error.status === 422 || error.status === 400 ? "Request input is invalid." : "The requested operation could not be completed.";
    response.status(error.status).json({ error: { code: error.code, message } }); return;
  }
  if (error instanceof PrismaMediaError) { response.status(error.status).json({ error: { code: error.code, message: error.status === 404 ? "The requested resource was not found." : "The requested operation could not be completed." } }); return; }
  next(error);
}
const wrap = (action: (request: Request, response: Response) => Promise<unknown>, status = 200) => async (request: Request, response: Response, next: NextFunction) => {
  try { const data = await action(request, response); if (!response.headersSent) response.status(status).json({ data }); }
  catch (error) { fail(error, response, next); }
};
const actor = (request: Request) => request.authContext!.userId;
const param = (request: Request, key: string) => String(request.params[key]);
const service = (request: Request) => prismaServices(request.app.locals.config).assessments;
function dateInput(body: Record<string, unknown>) {
  return Object.fromEntries(Object.entries(body).map(([key, value]) => [key, (key === "availableFrom" || key === "availableUntil") && typeof value === "string" ? new Date(value) : value]));
}
function questionView(question: Record<string, any>) {
  const { options = [], ...fields } = question;
  return { ...fields, options: options.map((option: Record<string, unknown>) => ({ id: option.optionKey, text: option.text })) };
}
function questionInput(body: Record<string, any>) {
  return { ...body, options: Array.isArray(body.options) ? body.options.map((option: Record<string, unknown>) => ({ optionKey: option.id ?? option.optionKey, text: option.text })) : [] };
}
function assessmentView(value: Record<string, any>) { const { mutationVersion: _mutationVersion, ...safe } = value; return safe; }
function attemptView(value: Record<string, any>) { const { activeKey: _activeKey, version: _version, ...safe } = value; if (Array.isArray(safe.questionOrder)) safe.questionOrder = safe.questionOrder.map((item: Record<string, unknown>) => typeof item === "string" ? item : item.questionId); return safe; }
function answerView(value: Record<string, any>) { const { version: _version, ...safe } = value; return safe; }
export const assessmentController = {
  create: wrap(async (r) => assessmentView(await service(r).createAssessment(actor(r), param(r, "courseId"), dateInput(r.body) as never)), 201),
  listInstructor: wrap(async (r) => (await service(r).listInstructorAssessments(actor(r), param(r, "courseId"))).map((item) => assessmentView(item))),
  update: wrap(async (r) => assessmentView(await service(r).updateAssessment(actor(r), param(r, "courseId"), param(r, "assessmentId"), dateInput(r.body)))),
  publish: wrap(async (r) => assessmentView(await service(r).publishAssessment(actor(r), param(r, "courseId"), param(r, "assessmentId"), "published"))),
  unpublish: wrap(async (r) => assessmentView(await service(r).publishAssessment(actor(r), param(r, "courseId"), param(r, "assessmentId"), "draft"))),
  archive: wrap(async (r) => assessmentView(await service(r).publishAssessment(actor(r), param(r, "courseId"), param(r, "assessmentId"), "archived"))),
  questions: wrap(async (r) => (await service(r).listInstructorQuestions(actor(r), param(r, "courseId"), param(r, "assessmentId"))).map((question) => questionView(question))),
  createQuestion: wrap(async (r) => questionView(await service(r).saveQuestion(actor(r), param(r, "courseId"), param(r, "assessmentId"), questionInput(r.body))), 201),
  updateQuestion: wrap(async (r) => questionView(await service(r).saveQuestion(actor(r), param(r, "courseId"), param(r, "assessmentId"), questionInput(r.body), param(r, "questionId")))),
  deleteQuestion: wrap((r) => service(r).deleteQuestion(actor(r), param(r, "courseId"), param(r, "assessmentId"), param(r, "questionId"))),
  submissions: wrap(async (r) => (await service(r).instructorSubmissions(actor(r), param(r, "courseId"), param(r, "assessmentId"))).map((item) => attemptView(item))),
  submission: wrap(async (r) => { const data = await service(r).instructorSubmission(actor(r), param(r, "courseId"), param(r, "assessmentId"), param(r, "attemptId")); return { ...data, assessment: assessmentView(data.assessment), attempt: attemptView(data.attempt), questions: data.questions.map((item) => questionView(item)) }; }),
  gradeAnswer: wrap(async (r) => ({ answer: answerView(await service(r).gradeAnswer(actor(r), param(r, "courseId"), param(r, "assessmentId"), param(r, "attemptId"), param(r, "questionId"), r.body.marksAwarded, r.body.feedback)) })),
  finalize: wrap(async (r) => attemptView(await service(r).finalizeGrading(actor(r), param(r, "courseId"), param(r, "assessmentId"), param(r, "attemptId"), r.body.feedback))),
  studentList: wrap(async (r) => (await service(r).listStudentAssessments(actor(r), param(r, "courseId"))).map((item) => assessmentView(item))),
  studentAssignments: wrap(async (r) => (await service(r).listStudentAssignments(actor(r))).map((item) => assessmentView(item))),
  assignmentUploadGrant: wrap(async (r) => prismaServices(r.app.locals.config).media.createAssignmentUploadGrant(actor(r), param(r, "courseId"), param(r, "attemptId"), r.body, String(r.auditRequestId)), 201),
  assignmentUpload: async (r: Request, res: Response, next: NextFunction) => { try { const length = Number(r.headers["content-length"]); if (!Number.isSafeInteger(length) || length < 1) { r.resume(); res.status(411).json({ error: { code: "CONTENT_LENGTH_REQUIRED", message: "A valid upload size is required." } }); return; } const asset = await prismaServices(r.app.locals.config).media.uploadAndVerifyAssignmentMedia(actor(r), param(r, "courseId"), param(r, "attemptId"), param(r, "intentId"), r, length, String(r.headers["content-type"] ?? "").split(";")[0]!.trim().toLowerCase()); res.setHeader("Cache-Control", "no-store"); res.status(201).json({ data: asset }); } catch (error) { fail(error, res, next); } },
  assignmentAttachmentAccess: wrap(async (r) => prismaServices(r.app.locals.config).media.createAssignmentAttachmentAccess(actor(r), param(r, "assetId"), "attachment")),
  removeAssignmentAttachment: wrap(async (r) => prismaServices(r.app.locals.config).media.removeAssignmentAttachment(actor(r), param(r, "assetId"))),
  history: wrap(async (r) => (await service(r).studentAttemptHistory(actor(r), param(r, "courseId"), param(r, "assessmentId"))).map((item) => attemptView(item))),
  start: wrap(async (r) => attemptView(await service(r).startAttempt(actor(r), param(r, "courseId"), param(r, "assessmentId"))), 201),
  getAttempt: wrap(async (r) => { const data = await service(r).getAttempt(actor(r), param(r, "courseId"), param(r, "assessmentId"), param(r, "attemptId")); return { ...data, attempt: attemptView(data.attempt), questions: data.questions.map((item) => questionView(item)) }; }),
  saveAnswer: wrap(async (r) => answerView(await service(r).saveAnswer(actor(r), param(r, "courseId"), param(r, "assessmentId"), param(r, "attemptId"), param(r, "questionId"), r.body))),
  submit: wrap(async (r) => attemptView(await service(r).submitAttempt(actor(r), param(r, "courseId"), param(r, "assessmentId"), param(r, "attemptId")))),
};
