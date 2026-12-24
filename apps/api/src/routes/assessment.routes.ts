import { Router } from "express";
import type { AppConfig } from "../config/env.js";
import { assessmentController as controller } from "../controllers/assessment.controller.js";
import { requireManagedCourse } from "../middleware/course-authorization.middleware.js";
import { validateBody } from "../middleware/validate.middleware.js";
import { assessmentInputSchema, answerInputSchema, finalizeGradeSchema, gradeAnswerSchema, questionInputSchema, updateAssessmentSchema, updateQuestionSchema } from "../validators/assessment.validators.js";
import { createAuthenticatedRouter } from "./authenticated.router.js";
import { assignmentUploadGrantSchema } from "../validators/media.validators.js";

export function createAssessmentRouter(config: AppConfig): Router {
  const router = createAuthenticatedRouter(config);
  const manage = requireManagedCourse(config, true);
  router.get("/instructor/courses/:courseId/assessments", manage, controller.listInstructor);
  router.post("/instructor/courses/:courseId/assessments", manage, validateBody(assessmentInputSchema), controller.create);
  router.get("/instructor/courses/:courseId/assessments/:assessmentId/questions", manage, controller.questions);
  router.post("/instructor/courses/:courseId/assessments/:assessmentId/questions", manage, validateBody(questionInputSchema), controller.createQuestion);
  router.patch("/instructor/courses/:courseId/assessments/:assessmentId/questions/:questionId", manage, validateBody(updateQuestionSchema), controller.updateQuestion);
  router.delete("/instructor/courses/:courseId/assessments/:assessmentId/questions/:questionId", manage, controller.deleteQuestion);
  router.patch("/instructor/courses/:courseId/assessments/:assessmentId", manage, validateBody(updateAssessmentSchema), controller.update);
  router.post("/instructor/courses/:courseId/assessments/:assessmentId/publish", manage, controller.publish);
  router.post("/instructor/courses/:courseId/assessments/:assessmentId/unpublish", manage, controller.unpublish);
  router.post("/instructor/courses/:courseId/assessments/:assessmentId/archive", manage, controller.archive);
  router.get("/instructor/courses/:courseId/assessments/:assessmentId/submissions", manage, controller.submissions);
  router.get("/instructor/courses/:courseId/assessments/:assessmentId/submissions/:attemptId", manage, controller.submission);
  router.put("/instructor/courses/:courseId/assessments/:assessmentId/submissions/:attemptId/questions/:questionId/grade", manage, validateBody(gradeAnswerSchema), controller.gradeAnswer);
  router.post("/instructor/courses/:courseId/assessments/:assessmentId/submissions/:attemptId/finalize", manage, validateBody(finalizeGradeSchema), controller.finalize);
  router.get("/courses/:courseId/assessments", controller.studentList);
  router.get("/users/me/assignments", controller.studentAssignments);
  router.get("/courses/:courseId/assessments/:assessmentId/results", controller.history);
  router.post("/courses/:courseId/assessments/:assessmentId/attempts", controller.start);
  router.post("/courses/:courseId/assignment-attempts/:attemptId/attachment-grants", validateBody(assignmentUploadGrantSchema), controller.assignmentUploadGrant);
  router.put("/courses/:courseId/assignment-attempts/:attemptId/upload-intents/:intentId/content", controller.assignmentUpload);
  router.get("/assignment-attachments/:assetId/access", controller.assignmentAttachmentAccess);
  router.delete("/assignment-attachments/:assetId", controller.removeAssignmentAttachment);
  router.get("/courses/:courseId/assessments/:assessmentId/attempts/:attemptId", controller.getAttempt);
  router.put("/courses/:courseId/assessments/:assessmentId/attempts/:attemptId/answers/:questionId", validateBody(answerInputSchema), controller.saveAnswer);
  router.post("/courses/:courseId/assessments/:assessmentId/attempts/:attemptId/submit", controller.submit);
  return router;
}
