import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { InstructorAssessmentsPage, StudentAssessmentsPage } from "./assessments";

const calls = vi.hoisted(() => ({ create: vi.fn(), start: vi.fn() }));
vi.mock("../../services/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../services/api")>();
  return {
    ...actual,
    useInstructorAssessmentsQuery: () => ({ data: { data: { assessments: [] } }, isLoading: false, isError: false }),
    useAssessmentQuestionsQuery: () => ({ data: { data: { questions: [] } }, isLoading: false, isError: false }),
    useAssessmentSubmissionsQuery: () => ({ data: { data: { attempts: [] } }, isLoading: false, isError: false }),
    useAssessmentSubmissionQuery: () => ({ data: undefined, isLoading: false, isError: false }),
    useCreateAssessmentMutation: () => [calls.create, { isLoading: false }],
    useCreateAssessmentQuestionMutation: () => [vi.fn(), { isLoading: false }],
    usePublishAssessmentMutation: () => [vi.fn(), { isLoading: false }],
    useGradeAssessmentAnswerMutation: () => [vi.fn(), { isLoading: false }],
    useFinalizeAssessmentGradeMutation: () => [vi.fn(), { isLoading: false }],
    useMyEnrollmentQuery: () => ({ data: { data: { course: { id: "course-a" } } }, isLoading: false, isError: false }),
    useStudentAssessmentsQuery: () => ({ data: { data: { assessments: [{ id: "assessment-a", title: "Unit check", description: "Practice", instructions: "Read first", type: "practice_quiz", status: "published", totalMarks: 8, passingPercentage: 0, durationMinutes: 10, attemptLimit: 2, attemptsRemaining: 2, currentlyAvailable: true, allowAnswerReview: true, resultVisibility: "immediate" }] } }, isLoading: false, isError: false }),
    useAssessmentHistoryQuery: () => ({ data: { data: { attempts: [] } }, isLoading: false }),
    useAssessmentAttemptQuery: () => ({ data: undefined, isLoading: false, isError: false }),
    useStartAssessmentAttemptMutation: () => [calls.start, { isLoading: false }],
    useSaveAssessmentAnswerMutation: () => [vi.fn(), { isLoading: false }],
    useSubmitAssessmentAttemptMutation: () => [vi.fn(), { isLoading: false }],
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
});
