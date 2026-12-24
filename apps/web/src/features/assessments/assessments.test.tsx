import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Provider } from "react-redux";
import { RouterProvider, MemoryRouter, Route, Routes, createMemoryRouter } from "react-router-dom";
import { InstructorAssessmentsPage, StudentAssessmentsPage } from "./assessments";
import { router } from "../../router";
import { store } from "../../store";

const calls = vi.hoisted(() => ({
  create: vi.fn(),
  start: vi.fn(),
  saveAnswer: vi.fn(),
  submitAttempt: vi.fn(),
  gradeAnswer: vi.fn(),
  finalizeGrade: vi.fn(),
  submissionsQuery: vi.fn(),
  submissionsResult: { data: { data: { attempts: [] } }, isLoading: false, isError: false, error: undefined } as unknown,
  attemptResult: { data: undefined, isLoading: false, isError: false } as unknown,
  submissionResult: { data: undefined, isLoading: false, isError: false } as unknown,
  currentUserResult: { data: { data: { user: { id: "user-1", email: "inst@example.com", displayName: "Instructor" } } }, isLoading: false, isError: false, refetch: vi.fn() } as unknown,
}));
vi.mock("../../services/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../services/api")>();
  return {
    ...actual,
    useCurrentUserQuery: () => calls.currentUserResult,
    useMyOrganizationsQuery: () => ({ data: { data: { organizations: [{ id: "org-a", name: "Org", kind: "institution", slug: "org", roles: ["INSTRUCTOR"] }] } }, isLoading: false, isError: false, refetch: vi.fn() }),
    useInstructorAssessmentsQuery: () => ({ data: { data: { assessments: [] } }, isLoading: false, isError: false }),
    useAssessmentQuestionsQuery: () => ({ data: { data: { questions: [] } }, isLoading: false, isError: false }),
    useAssessmentSubmissionsQuery: (...args: unknown[]) => { calls.submissionsQuery(...args); return calls.submissionsResult; },
    useAssessmentSubmissionQuery: () => calls.submissionResult,
    useCreateAssessmentMutation: () => [calls.create, { isLoading: false }],
    useCreateAssessmentQuestionMutation: () => [vi.fn(), { isLoading: false }],
    usePublishAssessmentMutation: () => [vi.fn(), { isLoading: false }],
    useGradeAssessmentAnswerMutation: () => [calls.gradeAnswer, { isLoading: false }],
    useFinalizeAssessmentGradeMutation: () => [calls.finalizeGrade, { isLoading: false }],
    useMyEnrollmentQuery: () => ({ data: { data: { course: { id: "course-a" } } }, isLoading: false, isError: false }),
    useStudentAssessmentsQuery: () => ({ data: { data: { assessments: [{ id: "assessment-a", title: "Unit check", description: "Practice", instructions: "Read first", type: "practice_quiz", status: "published", totalMarks: 8, passingPercentage: 0, durationMinutes: 10, attemptLimit: 2, attemptsRemaining: 2, currentlyAvailable: true, allowAnswerReview: true, resultVisibility: "immediate" }] } }, isLoading: false, isError: false }),
    useAssessmentHistoryQuery: () => ({ data: { data: { attempts: [] } }, isLoading: false }),
    useAssessmentAttemptQuery: () => calls.attemptResult,
    useStartAssessmentAttemptMutation: () => [calls.start, { isLoading: false }],
    useSaveAssessmentAnswerMutation: () => [calls.saveAnswer, { isLoading: false }],
    useSubmitAssessmentAttemptMutation: () => [calls.submitAttempt, { isLoading: false }],
    useCreateAssignmentUploadGrantMutation: () => [vi.fn(() => ({ unwrap: () => Promise.resolve({ data: { grant: { uploadUrl: "/upload", intentId: "intent" } } }) }))],
    useAssignmentAttachmentAccessQuery: () => ({ data: undefined, isLoading: false, isError: false, refetch: vi.fn() }),
    useRemoveAssignmentAttachmentMutation: () => [vi.fn(() => ({ unwrap: () => Promise.resolve({ data: { removed: true } }) }))],
  };
});

afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe("assessment experiences", () => {
  it("creates a real instructor assessment draft from the form", async () => {
    calls.create.mockReturnValue({ unwrap: () => Promise.resolve({ data: { id: "assessment-a" } }) });
    render(<MemoryRouter initialEntries={["/teach/courses/course-a/assessments"]}><Routes><Route path="/teach/courses/:courseId/assessments" element={<InstructorAssessmentsPage />} /></Routes></MemoryRouter>);
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Unit check" } });
    fireEvent.change(screen.getByLabelText("Type"), { target: { value: "graded_quiz" } });
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    await waitFor(() => expect(calls.create).toHaveBeenCalledWith(expect.objectContaining({ courseId: "course-a", input: expect.objectContaining({ title: "Unit check", type: "graded_quiz" }) })));
  });

  it("shows an enrolled learner the assessment rules before starting", () => {
    render(<MemoryRouter initialEntries={["/learn/enrollment-a/assessments/assessment-a"]}><Routes><Route path="/learn/:enrollmentId/assessments/:assessmentId" element={<StudentAssessmentsPage />} /></Routes></MemoryRouter>);
    expect(screen.getByRole("heading", { name: "Unit check" })).toBeTruthy();
    expect(screen.getByText("Read first")).toBeTruthy();
    expect(screen.getByText("10 minute timer")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Start assessment" })).toBeTruthy();
  });

  it("routes /teach/courses/:courseId/assessments/:assessmentId/submissions via router with course and assessment params", () => {
    calls.submissionsResult = { data: { data: { attempts: [] } }, isLoading: false, isError: false, error: undefined };
    const testRouter = createMemoryRouter(router.routes, { initialEntries: ["/teach/courses/course-a/assessments/assessment-a/submissions"] });
    render(<Provider store={store}><RouterProvider router={testRouter} /></Provider>);
    expect(calls.submissionsQuery).toHaveBeenCalledWith({ courseId: "course-a", assessmentId: "assessment-a" }, { skip: false });
    expect(screen.getByRole("link", { name: "← Assessment" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Submissions", level: 2 })).toBeTruthy();
    expect(screen.getByText("No learner submissions yet.")).toBeTruthy();
  });

  it("shows an access error alert when a non-instructor cannot load assessment submissions", () => {
    calls.submissionsResult = { data: undefined, isLoading: false, isError: true, error: { status: 403, data: { error: { message: "Instructor permissions required." } } } };
    render(<MemoryRouter initialEntries={["/teach/courses/course-a/assessments/assessment-a/submissions"]}><Routes><Route path="/teach/courses/:courseId/assessments/:assessmentId/submissions" element={<InstructorAssessmentsPage />} /></Routes></MemoryRouter>);
    expect(screen.getByRole("alert").textContent).toContain("Instructor permissions required.");
    expect(screen.queryByText("No learner submissions yet.")).toBeNull();
  });

  it("autosaves a learner answer and submits an in-progress attempt", async () => {
    calls.saveAnswer.mockReturnValue({ unwrap: () => Promise.resolve({ data: {} }) });
    calls.submitAttempt.mockReturnValue({ unwrap: () => Promise.resolve({ data: {} }) });
    vi.spyOn(window, "confirm").mockReturnValue(true);
    calls.attemptResult = {
      data: {
        data: {
          assessment: { id: "assessment-a", title: "Unit check", type: "timed_exam", totalMarks: 5, passingPercentage: 60, durationMinutes: 10, attemptLimit: 1, allowAnswerReview: true, resultVisibility: "immediate" },
          attempt: { id: "attempt-1", attemptNumber: 1, state: "IN_PROGRESS", startedAt: "2026-12-14T10:00:00.000Z", expiresAt: new Date(Date.now() + 600_000).toISOString(), submittedAt: null, gradingStatus: "pending" },
          questions: [{ id: "q1", type: "single_choice", text: "Pick A", explanation: "", marks: 5, position: 0, required: true, options: [{ id: "a", text: "Option A" }], autoGrade: true, answer: null, markedForReview: false }],
          canReview: false,
        },
      },
      isLoading: false,
      isError: false,
      refetch: vi.fn(),
    };
    render(<MemoryRouter initialEntries={["/learn/enrollment-a/assessments/assessment-a/attempts/attempt-1"]}><Routes><Route path="/learn/:enrollmentId/assessments/:assessmentId/attempts/:attemptId" element={<StudentAssessmentsPage />} /></Routes></MemoryRouter>);
    fireEvent.click(screen.getByLabelText("Option A"));
    await waitFor(() => expect(calls.saveAnswer).toHaveBeenCalledWith({ courseId: "course-a", assessmentId: "assessment-a", attemptId: "attempt-1", questionId: "q1", answer: "a", markedForReview: false }));
    fireEvent.click(screen.getByRole("button", { name: "Submit attempt" }));
    await waitFor(() => expect(calls.submitAttempt).toHaveBeenCalledWith({ courseId: "course-a", assessmentId: "assessment-a", attemptId: "attempt-1" }));
  });

  it("allows an instructor to manually grade a submission and finalize overall feedback", async () => {
    calls.gradeAnswer.mockReturnValue({ unwrap: () => Promise.resolve({ data: {} }) });
    calls.finalizeGrade.mockReturnValue({ unwrap: () => Promise.resolve({ data: {} }) });
    calls.submissionResult = {
      data: {
        data: {
          attempt: { id: "attempt-1", attemptNumber: 1, state: "SUBMITTED", gradingStatus: "needs_review", marksAwarded: null, percentage: null, passed: null, feedback: "Good start" },
          student: { id: "s1", displayName: "Ada Learner", email: "ada@example.com" },
          questions: [{ id: "q1", type: "long_answer", text: "Explain closures.", marks: 10, autoGrade: false, answer: "Lexical scope.", marksAwarded: 0, feedback: "" }],
        },
      },
      isLoading: false,
      isError: false,
      refetch: vi.fn(),
    };
    render(<MemoryRouter initialEntries={["/teach/courses/course-a/assessments/assessment-a/submissions/attempt-1"]}><Routes><Route path="/teach/courses/:courseId/assessments/:assessmentId/submissions/:attemptId" element={<InstructorAssessmentsPage />} /></Routes></MemoryRouter>);
    fireEvent.change(screen.getByLabelText("Marks"), { target: { value: "8" } });
    fireEvent.click(screen.getByRole("button", { name: "Save grade" }));
    await waitFor(() => expect(calls.gradeAnswer).toHaveBeenCalledWith({ courseId: "course-a", assessmentId: "assessment-a", attemptId: "attempt-1", questionId: "q1", marksAwarded: 8, feedback: "" }));
    fireEvent.change(screen.getByLabelText("Overall feedback"), { target: { value: "Well reasoned." } });
    fireEvent.click(screen.getByRole("button", { name: "Finalize grade" }));
    await waitFor(() => expect(calls.finalizeGrade).toHaveBeenCalledWith({ courseId: "course-a", assessmentId: "assessment-a", attemptId: "attempt-1", feedback: "Well reasoned." }));
  });
});
