import { randomInt } from "node:crypto";
import { Prisma, type PrismaClient } from "@prisma/client";
import { rolesAllow } from "../authorization/organization-policy.js";
import { hasAssignedBatchCourseAccess } from "../authorization/course-assignment.js";

export class PrismaAssessmentError extends Error {
  constructor(readonly status: 400 | 403 | 404 | 409 | 422, readonly code: string) {
    super(code);
    this.name = "PrismaAssessmentError";
  }
}

function normalized(value: string, caseSensitive: boolean): string {
  const trimmed = value.trim().normalize("NFKC");
  return caseSensitive ? trimmed : trimmed.toLocaleLowerCase("en-US");
}

function equalAnswer(actual: unknown, expected: string[], question: { type: string; caseSensitive: boolean }): boolean {
  if (question.type === "multiple_select") {
    return Array.isArray(actual) && [...actual].sort().join("\0") === [...expected].sort().join("\0");
  }
  if (typeof actual !== "string") return false;
  return expected.some((item) => normalized(actual, question.caseSensitive) === normalized(item, question.caseSensitive));
}

export class PrismaAssessmentService {
  constructor(private readonly prisma: PrismaClient, private readonly onCompletionChange?: (studentId: string, courseId: string) => Promise<unknown>) {}

  private async assertInstructorCourse(tx: Prisma.TransactionClient, courseId: string, actorId: string) {
    const course = await tx.course.findFirst({ where: { id: courseId, ownerScope: "organization" } });
    if (!course || !course.tenantId) throw new PrismaAssessmentError(404, "NOT_FOUND");
    const membership = await tx.organizationMembership.findFirst({
      where: { tenantId: course.tenantId, userId: actorId, status: "active", organization: { status: "active" } },
      include: { roleBindings: { select: { role: true } } },
    });
    if (!membership) throw new PrismaAssessmentError(404, "NOT_FOUND");
    const roles = membership.roleBindings.map((r) => r.role);
    const assigned = rolesAllow(roles, "batch.read") && await hasAssignedBatchCourseAccess(tx, course.tenantId, course.id, actorId);
    if (!rolesAllow(roles, "course.manage") && !(rolesAllow(roles, "course.manage.own") && course.ownerId === actorId) && !assigned) {
      throw new PrismaAssessmentError(403, "FORBIDDEN");
    }
    return { course, tenantId: course.tenantId };
  }

  private async assertStudentEnrollment(tx: Prisma.TransactionClient, courseId: string, studentId: string) {
    const course = await tx.course.findFirst({ where: { id: courseId, ownerScope: "organization", status: "published" } });
    if (!course || !course.tenantId) throw new PrismaAssessmentError(404, "NOT_FOUND");
    const enrollment = await tx.enrollment.findFirst({
      where: { tenantId: course.tenantId, courseId: course.id, studentId, status: { in: ["active", "completed"] } },
    });
    if (!enrollment) throw new PrismaAssessmentError(404, "NOT_FOUND");
    const membership = await tx.organizationMembership.findFirst({
      where: { tenantId: course.tenantId, userId: studentId, status: "active", organization: { status: "active" } },
      include: { roleBindings: { select: { role: true } } },
    });
    if (!membership || !rolesAllow(membership.roleBindings.map((binding) => binding.role), "course.read")) {
      throw new PrismaAssessmentError(404, "NOT_FOUND");
    }
    return { course, tenantId: course.tenantId, enrollment };
  }

  async listInstructorAssessments(actorId: string, courseId: string) {
    const { tenantId } = await this.prisma.$transaction((tx) => this.assertInstructorCourse(tx, courseId, actorId));
    return this.prisma.assessment.findMany({ where: { tenantId, courseId }, orderBy: { updatedAt: "desc" } });
  }

  async updateAssessment(actorId: string, courseId: string, assessmentId: string, input: Record<string, unknown>) {
    return this.prisma.$transaction(async (tx) => {
      const { tenantId } = await this.assertInstructorCourse(tx, courseId, actorId);
      const current = await tx.assessment.findFirst({ where: { id: assessmentId, courseId, tenantId } });
      if (!current) throw new PrismaAssessmentError(404, "NOT_FOUND");
      if (current.status === "archived") throw new PrismaAssessmentError(409, "ASSESSMENT_ARCHIVED");
      if (await tx.assessmentAttempt.count({ where: { assessmentId } })) throw new PrismaAssessmentError(409, "ASSESSMENT_HAS_ATTEMPTS");
      const fields = ["title", "description", "instructions", "type", "sectionId", "lessonId", "passingPercentage", "durationMinutes", "attemptLimit", "availableFrom", "availableUntil", "randomizeQuestions", "allowAnswerReview", "resultVisibility", "requiredForCompletion"];
      const data = Object.fromEntries(Object.entries(input).filter(([key]) => fields.includes(key)));
      if (typeof data.sectionId === "string" && !await tx.courseSection.findFirst({ where: { id: data.sectionId, courseId } })) throw new PrismaAssessmentError(404, "NOT_FOUND");
      if (typeof data.lessonId === "string" && !await tx.lesson.findFirst({ where: { id: data.lessonId, courseId, tenantId } })) throw new PrismaAssessmentError(404, "NOT_FOUND");
      return tx.assessment.update({ where: { id: assessmentId }, data: { ...data, mutationVersion: { increment: 1 } } });
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  }

  async listInstructorQuestions(actorId: string, courseId: string, assessmentId: string) {
    const { tenantId } = await this.prisma.$transaction((tx) => this.assertInstructorCourse(tx, courseId, actorId));
    const assessment = await this.prisma.assessment.findFirst({ where: { id: assessmentId, courseId, tenantId }, select: { id: true } });
    if (!assessment) throw new PrismaAssessmentError(404, "NOT_FOUND");
    return this.prisma.assessmentQuestion.findMany({ where: { assessmentId }, orderBy: { position: "asc" }, include: { options: true } });
  }

  async saveQuestion(actorId: string, courseId: string, assessmentId: string, input: Record<string, unknown>, questionId?: string) {
    return this.prisma.$transaction(async (tx) => {
      const { tenantId } = await this.assertInstructorCourse(tx, courseId, actorId);
      const assessment = await tx.assessment.findFirst({ where: { id: assessmentId, courseId, tenantId } });
      if (!assessment) throw new PrismaAssessmentError(404, "NOT_FOUND");
      if (assessment.status !== "draft") throw new PrismaAssessmentError(409, "ASSESSMENT_LOCKED");
      if (await tx.assessmentAttempt.count({ where: { assessmentId } })) throw new PrismaAssessmentError(409, "ASSESSMENT_HAS_ATTEMPTS");
      if (assessment.type === "assignment" && input.autoGrade) throw new PrismaAssessmentError(422, "ASSIGNMENTS_REQUIRE_MANUAL_GRADING");
      const existing = questionId ? await tx.assessmentQuestion.findFirst({ where: { id: questionId, assessmentId }, include: { options: true } }) : null;
      if (questionId && !existing) throw new PrismaAssessmentError(404, "NOT_FOUND");
      if (!existing && await tx.assessmentQuestion.count({ where: { assessmentId } }) >= 100) throw new PrismaAssessmentError(422, "QUESTION_LIMIT_REACHED");
      const options = Array.isArray(input.options) ? input.options as Array<{ optionKey: string; text: string }> : [];
      const common = {
        type: input.type as never, text: String(input.text ?? ""), explanation: String(input.explanation ?? ""),
        marks: Number(input.marks), position: Number(input.position ?? existing?.position ?? 0), required: input.required !== false,
        correctAnswers: Array.isArray(input.correctAnswers) ? input.correctAnswers.map(String) : [],
        autoGrade: Boolean(input.autoGrade), caseSensitive: Boolean(input.caseSensitive),
      };
      if (!existing) {
        return tx.assessmentQuestion.create({ data: { ...common, tenantId, courseId, assessmentId, options: { create: options } }, include: { options: true } });
      }
      await tx.assessmentQuestionOption.deleteMany({ where: { questionId: existing.id } });
      return tx.assessmentQuestion.update({ where: { id: existing.id }, data: { ...common, options: { create: options } }, include: { options: true } });
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  }

  async deleteQuestion(actorId: string, courseId: string, assessmentId: string, questionId: string) {
    return this.prisma.$transaction(async (tx) => {
      const { tenantId } = await this.assertInstructorCourse(tx, courseId, actorId);
      const assessment = await tx.assessment.findFirst({ where: { id: assessmentId, courseId, tenantId } });
      if (!assessment) throw new PrismaAssessmentError(404, "NOT_FOUND");
      if (assessment.status !== "draft") throw new PrismaAssessmentError(409, "ASSESSMENT_LOCKED");
      if (await tx.assessmentAttempt.count({ where: { assessmentId } })) throw new PrismaAssessmentError(409, "ASSESSMENT_HAS_ATTEMPTS");
      const deleted = await tx.assessmentQuestion.deleteMany({ where: { id: questionId, assessmentId } });
      if (!deleted.count) throw new PrismaAssessmentError(404, "NOT_FOUND");
      return { deleted: true };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  }

  async listStudentAssessments(studentId: string, courseId: string) {
    const { tenantId } = await this.assertStudentEnrollment(this.prisma, courseId, studentId);
    const now = new Date();
    const rows = await this.prisma.assessment.findMany({
      where: { tenantId, courseId, status: "published", OR: [{ availableFrom: null }, { availableFrom: { lte: now } }] },
      orderBy: { createdAt: "desc" },
    });
    return Promise.all(rows.map(async (assessment) => {
      const [attemptCount, activeAttempt] = await Promise.all([
        this.prisma.assessmentAttempt.count({ where: { assessmentId: assessment.id, studentId } }),
        this.prisma.assessmentAttempt.findFirst({ where: { assessmentId: assessment.id, studentId, state: "IN_PROGRESS", OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] }, select: { id: true } }),
      ]);
      return {
        ...assessment, attemptCount, attemptsRemaining: Math.max(0, assessment.attemptLimit - attemptCount),
        activeAttemptId: activeAttempt?.id ?? null,
        currentlyAvailable: (!assessment.availableFrom || assessment.availableFrom <= now) && (!assessment.availableUntil || assessment.availableUntil > now),
      };
    }));
  }

  async listStudentAssignments(studentId: string) {
    const enrollments = await this.prisma.enrollment.findMany({
      where: { studentId, status: { in: ["active", "completed"] } },
      select: { id: true, courseId: true, course: { select: { title: true } } },
      orderBy: { updatedAt: "desc" },
    });
    const now = new Date();
    const rows = await Promise.all(enrollments.map(async (enrollment) => {
      const assessments = await this.listStudentAssessments(studentId, enrollment.courseId);
      return Promise.all(assessments.filter((item) => item.type === "assignment").map(async (item) => {
        const attempts = await this.prisma.assessmentAttempt.findMany({
          where: { assessmentId: item.id, studentId }, orderBy: { attemptNumber: "desc" },
          select: { id: true, attemptNumber: true, state: true, gradingStatus: true, marksAwarded: true, feedback: true, submittedAt: true, gradedAt: true },
        });
        const latest = attempts[0] ?? null;
        const overdue = Boolean(item.availableUntil && item.availableUntil <= now && !latest);
        return { ...item, enrollmentId: enrollment.id, courseTitle: enrollment.course.title, attempts, latestAttempt: latest,
          status: latest?.state === "GRADED" ? "graded" : latest ? "submitted" : overdue ? "overdue" : "not_started",
          resubmissionAllowed: item.attemptsRemaining > 0 && item.currentlyAvailable };
      }));
    }));
    return rows.flat();
  }

  async studentAttemptHistory(studentId: string, courseId: string, assessmentId: string) {
    const { tenantId } = await this.assertStudentEnrollment(this.prisma, courseId, studentId);
    const assessment = await this.prisma.assessment.findFirst({ where: { id: assessmentId, courseId, tenantId, status: "published" } });
    if (!assessment) throw new PrismaAssessmentError(404, "NOT_FOUND");
    const attempts = await this.prisma.assessmentAttempt.findMany({ where: { assessmentId, studentId }, orderBy: { attemptNumber: "desc" } });
    return attempts.map((attempt) => {
      const visible = assessment.resultVisibility === "immediate" || (assessment.resultVisibility === "after_grading" && attempt.gradingStatus === "finalized");
      if (visible) return attempt;
      const { marksAwarded: _marksAwarded, percentage: _percentage, passed: _passed, feedback: _feedback, autoScore: _autoScore, ...safe } = attempt;
      return safe;
    });
  }

  async instructorSubmissions(actorId: string, courseId: string, assessmentId: string) {
    const { tenantId } = await this.assertInstructorCourse(this.prisma, courseId, actorId);
    const assessment = await this.prisma.assessment.findFirst({ where: { id: assessmentId, courseId, tenantId }, select: { id: true } });
    if (!assessment) throw new PrismaAssessmentError(404, "NOT_FOUND");
    const attempts = await this.prisma.assessmentAttempt.findMany({ where: { assessmentId }, orderBy: [{ submittedAt: "desc" }, { createdAt: "desc" }], include: { student: { select: { id: true, displayName: true, emailNormalized: true } } } });
    return attempts.map(({ student, ...attempt }) => ({ ...attempt, student: { id: student.id, displayName: student.displayName, email: student.emailNormalized } }));
  }

  async instructorSubmission(actorId: string, courseId: string, assessmentId: string, attemptId: string) {
    const { tenantId } = await this.assertInstructorCourse(this.prisma, courseId, actorId);
    const assessment = await this.prisma.assessment.findFirst({ where: { id: assessmentId, courseId, tenantId } });
    if (!assessment) throw new PrismaAssessmentError(404, "NOT_FOUND");
    const attempt = await this.prisma.assessmentAttempt.findFirst({
      where: { id: attemptId, assessmentId, courseId, tenantId },
      include: { student: { select: { id: true, displayName: true, emailNormalized: true } }, answers: true, mediaAssets: { where: { state: "ready", deletedAt: null, purpose: "assignment" }, select: { id: true, format: true, mimeType: true, sizeBytes: true, createdAt: true, intent: { select: { fileName: true } } } } },
    });
    if (!attempt) throw new PrismaAssessmentError(404, "NOT_FOUND");
    const questions = await this.prisma.assessmentQuestion.findMany({ where: { assessmentId }, orderBy: { position: "asc" }, include: { options: true } });
    const answers = new Map(attempt.answers.map((answer) => [answer.questionId, answer]));
    return {
      assessment,
      attempt: (({ student: _student, answers: _answers, ...safeAttempt }) => safeAttempt)(attempt),
      attachments: (attempt.mediaAssets ?? []).map((asset) => ({ ...asset, sizeBytes: Number(asset.sizeBytes) })),
      student: { id: attempt.student.id, displayName: attempt.student.displayName, email: attempt.student.emailNormalized },
      questions: questions.map((question) => {
        const answer = answers.get(question.id);
        return { ...question, answer: answer?.answer ?? null, marksAwarded: answer?.marksAwarded ?? null, feedback: answer?.feedback ?? "" };
      }),
    };
  }

  async createAssessment(
    actorId: string,
    courseId: string,
    input: {
      title: string;
      description?: string;
      instructions?: string;
      type: "practice_quiz" | "graded_quiz" | "timed_exam" | "assignment";
      sectionId?: string | null;
      lessonId?: string | null;
      passingPercentage?: number;
      durationMinutes?: number | null;
      attemptLimit?: number;
      availableFrom?: Date | null;
      availableUntil?: Date | null;
      randomizeQuestions?: boolean;
      allowAnswerReview?: boolean;
      resultVisibility?: "immediate" | "after_grading" | "instructor_only";
      requiredForCompletion?: boolean;
    },
  ) {
    return this.prisma.$transaction(async (tx) => {
      const { course, tenantId } = await this.assertInstructorCourse(tx, courseId, actorId);
      if (input.sectionId) {
        const sec = await tx.courseSection.findFirst({ where: { id: input.sectionId, courseId: course.id } });
        if (!sec) throw new PrismaAssessmentError(404, "NOT_FOUND");
      }
      if (input.lessonId) {
        const les = await tx.lesson.findFirst({ where: { id: input.lessonId, courseId: course.id, tenantId } });
        if (!les) throw new PrismaAssessmentError(404, "NOT_FOUND");
      }
      return tx.assessment.create({
        data: {
          tenantId,
          courseId: course.id,
          createdBy: actorId,
          title: input.title,
          description: input.description ?? "",
          instructions: input.instructions ?? "",
          type: input.type,
          sectionId: input.sectionId ?? null,
          lessonId: input.lessonId ?? null,
          passingPercentage: input.passingPercentage ?? 0,
          durationMinutes: input.durationMinutes ?? null,
          attemptLimit: input.attemptLimit ?? 1,
          availableFrom: input.availableFrom ?? null,
          availableUntil: input.availableUntil ?? null,
          randomizeQuestions: input.randomizeQuestions ?? false,
          allowAnswerReview: input.allowAnswerReview ?? false,
          resultVisibility: input.resultVisibility ?? "after_grading",
          requiredForCompletion: input.requiredForCompletion ?? false,
        },
      });
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  }

  async publishAssessment(actorId: string, courseId: string, assessmentId: string, status: "published" | "draft" | "archived") {
    return this.prisma.$transaction(async (tx) => {
      const { tenantId } = await this.assertInstructorCourse(tx, courseId, actorId);
      const assessment = await tx.assessment.findFirst({ where: { id: assessmentId, courseId, tenantId } });
      if (!assessment) throw new PrismaAssessmentError(404, "NOT_FOUND");
      if (assessment.status === "archived" && status !== "archived") throw new PrismaAssessmentError(409, "ASSESSMENT_ARCHIVED");

      let totalMarks = assessment.totalMarks;
      let publishedAt = assessment.publishedAt;
      if (status === "published") {
        const questions = await tx.assessmentQuestion.findMany({ where: { assessmentId }, select: { marks: true } });
        if (!questions.length) throw new PrismaAssessmentError(422, "ASSESSMENT_NEEDS_QUESTIONS");
        totalMarks = questions.reduce((sum, q) => sum + q.marks, 0);
        publishedAt = new Date();
      }
      return tx.assessment.update({
        where: { id: assessment.id },
        data: { status, totalMarks, publishedAt, mutationVersion: { increment: 1 } },
      });
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  }

  async startAttempt(studentId: string, courseId: string, assessmentId: string) {
    return this.prisma.$transaction(async (tx) => {
      const { tenantId } = await this.assertStudentEnrollment(tx, courseId, studentId);
      const assessment = await tx.assessment.findFirst({ where: { id: assessmentId, courseId, tenantId, status: "published" } });
      if (!assessment) throw new PrismaAssessmentError(404, "NOT_FOUND");
      const now = new Date();
      if ((assessment.availableFrom && assessment.availableFrom > now) || (assessment.availableUntil && assessment.availableUntil <= now)) {
        throw new PrismaAssessmentError(409, "ASSESSMENT_UNAVAILABLE");
      }

      const existing = await tx.assessmentAttempt.findFirst({
        where: { assessmentId: assessment.id, studentId, state: "IN_PROGRESS" },
        include: { questionOrder: { orderBy: { position: "asc" }, select: { questionId: true } } },
      });
      if (existing) return existing;

      const previousCount = await tx.assessmentAttempt.count({ where: { assessmentId: assessment.id, studentId } });
      if (previousCount >= assessment.attemptLimit) throw new PrismaAssessmentError(409, "ATTEMPT_LIMIT_REACHED");

      const questions = await tx.assessmentQuestion.findMany({
        where: { assessmentId: assessment.id },
        orderBy: { position: "asc" },
        select: { id: true },
      });
      if (!questions.length) throw new PrismaAssessmentError(409, "ASSESSMENT_EMPTY");

      const ids = questions.map((q) => q.id);
      if (assessment.randomizeQuestions) {
        for (let i = ids.length - 1; i > 0; i--) {
          const j = randomInt(i + 1);
          [ids[i], ids[j]] = [ids[j]!, ids[i]!];
        }
      }

      const durationDeadline = assessment.durationMinutes ? new Date(now.getTime() + assessment.durationMinutes * 60_000) : null;
      const expiresAt = assessment.availableUntil && durationDeadline
        ? new Date(Math.min(assessment.availableUntil.getTime(), durationDeadline.getTime()))
        : assessment.availableUntil ?? durationDeadline;

      return tx.assessmentAttempt.create({
        data: {
          tenantId,
          courseId,
          assessmentId: assessment.id,
          studentId,
          attemptNumber: previousCount + 1,
          startedAt: now,
          expiresAt,
          activeKey: `${assessment.id}:${studentId}`,
          questionOrder: {
            create: ids.map((questionId, position) => ({ questionId, position })),
          },
        },
        include: { questionOrder: { orderBy: { position: "asc" }, select: { questionId: true } } },
      });
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  }

  async saveAnswer(
    studentId: string,
    courseId: string,
    assessmentId: string,
    attemptId: string,
    questionId: string,
    input: { answer: string | string[] | null; markedForReview: boolean },
  ) {
    return this.prisma.$transaction(async (tx) => {
      const { tenantId } = await this.assertStudentEnrollment(tx, courseId, studentId);
      const attempt = await tx.assessmentAttempt.findFirst({
        where: { id: attemptId, assessmentId, courseId, tenantId, studentId },
        include: { questionOrder: { select: { questionId: true } } },
      });
      if (!attempt) throw new PrismaAssessmentError(404, "NOT_FOUND");
      if (attempt.state !== "IN_PROGRESS") throw new PrismaAssessmentError(409, "ATTEMPT_CLOSED");
      if (attempt.expiresAt && attempt.expiresAt <= new Date()) throw new PrismaAssessmentError(409, "ATTEMPT_EXPIRED");
      if (!attempt.questionOrder.some((q) => q.questionId === questionId)) throw new PrismaAssessmentError(404, "NOT_FOUND");

      const question = await tx.assessmentQuestion.findFirst({
        where: { id: questionId, assessmentId },
        include: { options: { select: { optionKey: true } } },
      });
      if (!question) throw new PrismaAssessmentError(404, "NOT_FOUND");

      if (question.type === "multiple_select") {
        if (input.answer !== null && !Array.isArray(input.answer)) throw new PrismaAssessmentError(422, "INVALID_ANSWER");
      } else if (Array.isArray(input.answer)) {
        throw new PrismaAssessmentError(422, "INVALID_ANSWER");
      }
      if (question.type === "true_false" && input.answer !== null && (typeof input.answer !== "string" || !["true", "false"].includes(input.answer))) {
        throw new PrismaAssessmentError(422, "INVALID_ANSWER");
      }
      const selected = Array.isArray(input.answer) ? input.answer : input.answer === null ? [] : [input.answer];
      if (selected.some((item) => typeof item !== "string" || item.length > 10000 || (question.options.length > 0 && !question.options.some((opt) => opt.optionKey === item)))) {
        throw new PrismaAssessmentError(422, "INVALID_ANSWER");
      }

      return tx.assessmentAnswer.upsert({
        where: { attemptId_questionId: { attemptId: attempt.id, questionId: question.id } },
        create: {
          tenantId,
          courseId,
          assessmentId,
          attemptId: attempt.id,
          studentId,
          questionId: question.id,
          answer: input.answer === null ? Prisma.JsonNull : (input.answer as Prisma.InputJsonValue),
          markedForReview: input.markedForReview,
        },
        update: {
          answer: input.answer === null ? Prisma.JsonNull : (input.answer as Prisma.InputJsonValue),
          markedForReview: input.markedForReview,
        },
      });
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  }

  async submitAttempt(studentId: string, courseId: string, assessmentId: string, attemptId: string) {
    const result = await this.prisma.$transaction(async (tx) => {
      const { tenantId } = await this.assertStudentEnrollment(tx, courseId, studentId);
      const assessment = await tx.assessment.findFirst({ where: { id: assessmentId, courseId, tenantId, status: "published" } });
      if (!assessment) throw new PrismaAssessmentError(404, "NOT_FOUND");
      const attempt = await tx.assessmentAttempt.findFirst({
        where: { id: attemptId, assessmentId, courseId, tenantId, studentId },
        include: { questionOrder: { orderBy: { position: "asc" }, include: { question: true } }, answers: true },
      });
      if (!attempt) throw new PrismaAssessmentError(404, "NOT_FOUND");
      if (attempt.state !== "IN_PROGRESS") return attempt;

      const now = new Date();
      const automatic = Boolean(attempt.expiresAt && attempt.expiresAt <= now);
      if (!automatic) {
        const answeredIds = new Set(
          attempt.answers
            .filter((a) => a.answer !== null && a.answer !== "" && (!Array.isArray(a.answer) || a.answer.length > 0))
            .map((a) => a.questionId),
        );
        if (attempt.questionOrder.some((item) => item.question.required && !answeredIds.has(item.questionId))) {
          throw new PrismaAssessmentError(422, "REQUIRED_ANSWERS_MISSING");
        }
      }

      let autoScore = 0;
      let needsReview = false;
      for (const item of attempt.questionOrder) {
        const q = item.question;
        const ans = attempt.answers.find((a) => a.questionId === q.id);
        if (q.autoGrade && q.correctAnswers.length > 0) {
          const score = equalAnswer(ans?.answer ?? null, q.correctAnswers, q) ? q.marks : 0;
          autoScore += score;
          if (ans) {
            await tx.assessmentAnswer.update({ where: { id: ans.id }, data: { marksAwarded: score } });
          }
        } else {
          needsReview = true;
        }
      }

      const percentage = assessment.totalMarks > 0 ? Math.round((autoScore / assessment.totalMarks) * 10000) / 100 : 0;
      const passed = percentage >= assessment.passingPercentage;
      const claimed = await tx.assessmentAttempt.updateMany({
        where: { id: attempt.id, state: "IN_PROGRESS" },
        data: {
          autoScore,
          state: needsReview ? (automatic ? "AUTO_SUBMITTED" : "SUBMITTED") : "GRADED",
          submittedAt: now,
          activeKey: null,
          gradingStatus: needsReview ? "needs_review" : "finalized",
          ...(needsReview ? {} : { marksAwarded: autoScore, percentage, passed }),
        },
      });
      if (claimed.count !== 1) return tx.assessmentAttempt.findUniqueOrThrow({ where: { id: attempt.id }, include: { questionOrder: { orderBy: { position: "asc" }, select: { questionId: true } } } });
      return tx.assessmentAttempt.findUniqueOrThrow({ where: { id: attempt.id }, include: { questionOrder: { orderBy: { position: "asc" }, select: { questionId: true } } } });
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    await this.onCompletionChange?.(studentId, courseId);
    return result;
  }

  async gradeAnswer(
    actorId: string,
    courseId: string,
    assessmentId: string,
    attemptId: string,
    questionId: string,
    marksAwarded: number,
    feedback: string,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const { tenantId } = await this.assertInstructorCourse(tx, courseId, actorId);
      const question = await tx.assessmentQuestion.findFirst({ where: { id: questionId, assessmentId, tenantId } });
      if (!question) throw new PrismaAssessmentError(404, "NOT_FOUND");
      if (question.autoGrade) throw new PrismaAssessmentError(409, "AUTO_GRADED_QUESTION");
      if (marksAwarded < 0 || marksAwarded > question.marks) throw new PrismaAssessmentError(422, "INVALID_MARKS");

      const answer = await tx.assessmentAnswer.findUnique({ where: { attemptId_questionId: { attemptId, questionId } } });
      if (!answer) throw new PrismaAssessmentError(404, "NOT_FOUND");
      const attempt = await tx.assessmentAttempt.findFirst({ where: { id: attemptId, assessmentId, courseId, tenantId } });
      if (!attempt || !["SUBMITTED", "AUTO_SUBMITTED", "GRADED"].includes(attempt.state)) throw new PrismaAssessmentError(404, "NOT_FOUND");
      if (attempt.gradingStatus === "finalized") throw new PrismaAssessmentError(409, "GRADE_FINALIZED");

      const updated = await tx.assessmentAnswer.updateMany({
        where: { id: answer.id, version: answer.version },
        data: { marksAwarded, feedback, gradedBy: actorId, gradedAt: new Date(), version: { increment: 1 } },
      });
      if (updated.count !== 1) throw new PrismaAssessmentError(409, "GRADING_CONFLICT");
      await tx.assessmentAttempt.update({ where: { id: attempt.id }, data: { gradingStatus: "in_progress", version: { increment: 1 } } });
      return tx.assessmentAnswer.findUniqueOrThrow({ where: { id: answer.id } });
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  }

  async finalizeGrading(actorId: string, courseId: string, assessmentId: string, attemptId: string, feedback: string) {
    const result = await this.prisma.$transaction(async (tx) => {
      const { tenantId } = await this.assertInstructorCourse(tx, courseId, actorId);
      const assessment = await tx.assessment.findFirst({ where: { id: assessmentId, courseId, tenantId } });
      if (!assessment) throw new PrismaAssessmentError(404, "NOT_FOUND");
      const attempt = await tx.assessmentAttempt.findFirst({
        where: { id: attemptId, assessmentId, courseId, tenantId },
        include: { questionOrder: { include: { question: true } }, answers: true },
      });
      if (!attempt) throw new PrismaAssessmentError(404, "NOT_FOUND");
      if (attempt.state === "IN_PROGRESS") throw new PrismaAssessmentError(409, "ATTEMPT_IN_PROGRESS");
      if (attempt.gradingStatus === "finalized") throw new PrismaAssessmentError(409, "GRADE_FINALIZED");

      let totalAwarded = 0;
      for (const item of attempt.questionOrder) {
        const ans = attempt.answers.find((a) => a.questionId === item.questionId);
        if (!item.question.autoGrade && ans?.marksAwarded == null) {
          throw new PrismaAssessmentError(422, "MANUAL_GRADING_INCOMPLETE");
        }
        totalAwarded += ans?.marksAwarded ?? 0;
      }
      const cappedMarks = Math.min(totalAwarded, assessment.totalMarks);
      const percentage = assessment.totalMarks > 0 ? Math.round((cappedMarks / assessment.totalMarks) * 10000) / 100 : 0;
      const passed = percentage >= assessment.passingPercentage;

      const finalized = await tx.assessmentAttempt.update({
        where: { id: attempt.id },
        data: {
          marksAwarded: cappedMarks,
          percentage,
          passed,
          feedback,
          state: "GRADED",
          gradingStatus: "finalized",
          gradedBy: actorId,
          gradedAt: new Date(),
          version: { increment: 1 },
        },
      });
      return { ...finalized, questionOrder: await tx.assessmentAttemptQuestion.findMany({ where: { attemptId: attempt.id }, orderBy: { position: "asc" }, select: { questionId: true } }) };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    await this.onCompletionChange?.(result.studentId, courseId);
    return result;
  }

  async getAttempt(studentId: string, courseId: string, assessmentId: string, attemptId: string) {
    const { tenantId } = await this.assertStudentEnrollment(this.prisma, courseId, studentId);
    const assessment = await this.prisma.assessment.findFirst({ where: { id: assessmentId, courseId, tenantId, status: "published" } });
    if (!assessment) throw new PrismaAssessmentError(404, "NOT_FOUND");
    const expired = await this.prisma.assessmentAttempt.findFirst({ where: { id: attemptId, assessmentId, courseId, tenantId, studentId, state: "IN_PROGRESS", expiresAt: { lte: new Date() } }, select: { id: true, expiresAt: true } });
    if (expired?.expiresAt && expired.expiresAt <= new Date()) await this.submitAttempt(studentId, courseId, assessmentId, attemptId);
    const attempt = await this.prisma.assessmentAttempt.findFirst({
      where: { id: attemptId, assessmentId, courseId, tenantId, studentId },
      include: { questionOrder: { orderBy: { position: "asc" }, include: { question: { include: { options: true } } } }, answers: true, mediaAssets: { where: { state: "ready", deletedAt: null, purpose: "assignment" }, select: { id: true, format: true, mimeType: true, sizeBytes: true, createdAt: true, intent: { select: { fileName: true } } } } },
    });
    if (!attempt) throw new PrismaAssessmentError(404, "NOT_FOUND");

    const reveal =
      assessment.allowAnswerReview &&
      assessment.resultVisibility !== "instructor_only" &&
      ["SUBMITTED", "AUTO_SUBMITTED", "GRADED", "EXPIRED"].includes(attempt.state) &&
      (assessment.resultVisibility === "immediate" || attempt.state === "GRADED");

    const questions = attempt.questionOrder.map(({ question }) => {
      const saved = attempt.answers.find((a) => a.questionId === question.id);
      return {
        id: question.id,
        type: question.type,
        text: question.text,
        marks: question.marks,
        options: question.options,
        ...(reveal ? { correctAnswers: question.correctAnswers, explanation: question.explanation } : {}),
        answer: saved?.answer ?? null,
        markedForReview: saved?.markedForReview ?? false,
        ...(reveal && saved ? { marksAwarded: saved.marksAwarded, feedback: saved.feedback } : {}),
      };
    });

    return { attempt: { ...attempt, questionOrder: attempt.questionOrder.map((entry) => ({ questionId: entry.questionId })) }, attachments: (attempt.mediaAssets ?? []).map((asset) => ({ ...asset, sizeBytes: Number(asset.sizeBytes) })), questions, canReview: reveal };
  }
}
