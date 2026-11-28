import { createBrowserRouter } from "react-router-dom";
import { App } from "./App";
import { CourseDetailPage, CourseDiscoveryPage } from "./features/courses/discovery";
import { InstructorDashboardPage, InstructorCoursePage } from "./features/courses/instructor";
import { LearningDashboardPage, LearningPage } from "./features/courses/learning";
import { InstructorAssessmentsPage, StudentAssessmentsPage } from "./features/assessments/assessments";
import { CertificateCollectionPage, PublicCertificateVerificationPage } from "./features/certificates/certificates";
import { CartPage, PurchasesPage } from "./features/courses/marketplace-commerce";
import { CommunityPage } from "./features/community/community";
import { CareerProfilePage, JobAlertsPage, JobBoardPage, JobDetailPage, JobModerationPage, MyApplicationsPage, RecruiterApplicationsPage, RecruiterInterviewsPage, RecruiterPage, SavedJobsPage } from "./features/jobs/jobs";

export const router = createBrowserRouter([{ path: "/verify/:code", element: <PublicCertificateVerificationPage /> }, { element: <App />, children: [
  { index: true, element: <CourseDiscoveryPage /> },
  { path: "courses", element: <CourseDiscoveryPage /> },
  { path: "courses/:courseId", element: <CourseDetailPage /> },
  { path: "cart", element: <CartPage /> },
  { path: "purchases", element: <PurchasesPage /> },
  { path: "community", element: <CommunityPage /> },
  { path: "jobs", element: <JobBoardPage /> },
  { path: "jobs/saved", element: <SavedJobsPage /> },
  { path: "jobs/alerts", element: <JobAlertsPage /> },
  { path: "jobs/:jobId", element: <JobDetailPage /> },
  { path: "applications", element: <MyApplicationsPage /> },
  { path: "applications/:applicationId", element: <MyApplicationsPage /> },
  { path: "profile/career", element: <CareerProfilePage /> },
  { path: "recruiter", element: <RecruiterPage /> },
  { path: "recruiter/interviews", element: <RecruiterInterviewsPage /> },
  { path: "recruiter/jobs/:jobId/applications", element: <RecruiterApplicationsPage /> },
  { path: "admin/jobs", element: <JobModerationPage /> },
  { path: "teach", element: <InstructorDashboardPage /> },
  { path: "teach/courses/new", element: <InstructorCoursePage /> },
  { path: "teach/courses/:courseId", element: <InstructorCoursePage /> },
  { path: "teach/courses/:courseId/assessments", element: <InstructorAssessmentsPage /> },
  { path: "teach/courses/:courseId/assessments/:assessmentId", element: <InstructorAssessmentsPage /> },
  { path: "teach/courses/:courseId/assessments/:assessmentId/submissions/:attemptId", element: <InstructorAssessmentsPage /> },
  { path: "learn", element: <LearningDashboardPage /> },
  { path: "certificates", element: <CertificateCollectionPage /> },
  { path: "learn/:enrollmentId", element: <LearningPage /> },
  { path: "learn/:enrollmentId/assessments", element: <StudentAssessmentsPage /> },
  { path: "learn/:enrollmentId/assessments/:assessmentId", element: <StudentAssessmentsPage /> },
  { path: "learn/:enrollmentId/assessments/:assessmentId/attempts/:attemptId", element: <StudentAssessmentsPage /> },
  { path: "*", element: <CourseDiscoveryPage /> },
] }]);
