import type { NextFunction, Request, Response } from "express";
import { AssessmentError, createAssessment, deleteQuestion, finalizeGrading, getAttempt, gradeAnswer, instructorSubmission, instructorSubmissions, listInstructorAssessments, listInstructorQuestions, listStudentAssessments, publishAssessment, saveAnswer, saveQuestion, startAttempt, studentAttemptHistory, submitAttempt, updateAssessment } from "../services/assessment.service.js";

function fail(error: unknown, response: Response, next: NextFunction) {
  if (error instanceof AssessmentError) {
    const message = error.status === 404 ? "The requested resource was not found." : error.status === 403 ? "Access is not permitted." : error.status === 422 || error.status === 400 ? "Request input is invalid." : "The requested operation could not be completed.";
    response.status(error.status).json({ error: { code: error.code, message } }); return;
  }
  next(error);
}
const wrap = (action: (request: Request, response: Response) => Promise<unknown>, status = 200) => async (request: Request, response: Response, next: NextFunction) => {
  try { const data = await action(request, response); if (!response.headersSent) response.status(status).json({ data }); }
  catch (error) { fail(error, response, next); }
};
const actor = (request: Request) => request.authContext!.userId;
const param = (request: Request, key: string) => String(request.params[key]);
export const assessmentController = {
  create: wrap((r) => createAssessment(actor(r), param(r, "courseId"), r.body), 201),
  listInstructor: wrap((r) => listInstructorAssessments(actor(r), param(r, "courseId"))),
  update: wrap((r) => updateAssessment(actor(r), param(r, "courseId"), param(r, "assessmentId"), r.body)),
  publish: wrap((r) => publishAssessment(actor(r), param(r, "courseId"), param(r, "assessmentId"), "published")),
  unpublish: wrap((r) => publishAssessment(actor(r), param(r, "courseId"), param(r, "assessmentId"), "draft")),
  archive: wrap((r) => publishAssessment(actor(r), param(r, "courseId"), param(r, "assessmentId"), "archived")),
  questions: wrap((r) => listInstructorQuestions(actor(r), param(r, "courseId"), param(r, "assessmentId"))),
  createQuestion: wrap((r) => saveQuestion(actor(r), param(r, "courseId"), param(r, "assessmentId"), r.body), 201),
  updateQuestion: wrap((r) => saveQuestion(actor(r), param(r, "courseId"), param(r, "assessmentId"), r.body, param(r, "questionId"))),
  deleteQuestion: wrap((r) => deleteQuestion(actor(r), param(r, "courseId"), param(r, "assessmentId"), param(r, "questionId"))),
  submissions: wrap((r) => instructorSubmissions(actor(r), param(r, "courseId"), param(r, "assessmentId"))),
  submission: wrap((r) => instructorSubmission(actor(r), param(r, "courseId"), param(r, "assessmentId"), param(r, "attemptId"))),
  gradeAnswer: wrap((r) => gradeAnswer(actor(r), param(r, "courseId"), param(r, "assessmentId"), param(r, "attemptId"), param(r, "questionId"), r.body.marksAwarded, r.body.feedback)),
  finalize: wrap((r) => finalizeGrading(actor(r), param(r, "courseId"), param(r, "assessmentId"), param(r, "attemptId"), r.body.feedback)),
  studentList: wrap((r) => listStudentAssessments(actor(r), param(r, "courseId"))),
  history: wrap((r) => studentAttemptHistory(actor(r), param(r, "courseId"), param(r, "assessmentId"))),
  start: wrap((r) => startAttempt(actor(r), param(r, "courseId"), param(r, "assessmentId")), 201),
  getAttempt: wrap((r) => getAttempt(actor(r), param(r, "courseId"), param(r, "assessmentId"), param(r, "attemptId"))),
  saveAnswer: wrap((r) => saveAnswer(actor(r), param(r, "courseId"), param(r, "assessmentId"), param(r, "attemptId"), param(r, "questionId"), r.body)),
  submit: wrap((r) => submitAttempt(actor(r), param(r, "courseId"), param(r, "assessmentId"), param(r, "attemptId"))),
};
