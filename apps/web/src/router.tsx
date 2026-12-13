import { Navigate, Outlet, createBrowserRouter, useLocation } from "react-router-dom";
import { App } from "./App";
import { useCurrentUserQuery } from "./services/api";
import { CourseDetailPage, CourseDiscoveryPage } from "./features/courses/discovery";
import { InstructorDashboardPage, InstructorCoursePage } from "./features/courses/instructor";
import { LearningDashboardPage, LearningPage } from "./features/courses/learning";
import { InstructorAssessmentsPage, StudentAssessmentsPage } from "./features/assessments/assessments";
import { CertificateCollectionPage, PublicCertificateVerificationPage } from "./features/certificates/certificates";
import { CartPage, PurchasesPage } from "./features/courses/marketplace-commerce";
import { CommunityPage } from "./features/community/community";
import { CareerProfilePage, JobAlertsPage, JobBoardPage, JobDetailPage, JobModerationPage, MyApplicationsPage, RecruiterApplicationsPage, RecruiterInterviewsPage, RecruiterPage, SavedJobsPage } from "./features/jobs/jobs";
import { AboutPage, CareerEntryPage, LandingPage, ProfileEntryPage } from "./pages/public";
import { DashboardPage } from "./pages/dashboard";
import { ForgotPasswordPage, LoginPage, RegisterPage } from "./pages/auth";

function RequireAuth() {
  const session = useCurrentUserQuery(); const location = useLocation();
  if (session.isLoading) return <main className="center-state"><span className="spinner"/>Restoring your session…</main>;
  if (session.isError) {
    const status = (session.error as { status?: number | string }).status;
    if (status === 401) return <Navigate to={`/login?next=${encodeURIComponent(location.pathname + location.search)}`} replace/>;
    return <main className="protected-unavailable"><span className="eyebrow">ACCOUNT CONNECTION</span><h1>We can’t load your learning space.</h1><p>Your account session could not be verified. Please check the API connection and try again.</p><button className="button button-dark" onClick={() => void session.refetch()}>Try again</button><a href="/">Return to LearnSphere</a></main>;
  }
  return <Outlet/>;
}

export const router = createBrowserRouter([
  { path: "/verify/:code", element: <PublicCertificateVerificationPage/> },
  { path: "/login", element: <LoginPage/> }, { path: "/register", element: <RegisterPage/> }, { path: "/forgot-password", element: <ForgotPasswordPage/> },
  { element: <App/>, children: [
    { index: true, element: <LandingPage/> }, { path: "courses", element: <CourseDiscoveryPage/> }, { path: "courses/:courseId", element: <CourseDetailPage/> },
    { path: "career", element: <CareerEntryPage/> }, { path: "about", element: <AboutPage/> }, { path: "profile", element: <ProfileEntryPage/> }, { path: "jobs", element: <JobBoardPage/> }, { path: "jobs/:jobId", element: <JobDetailPage/> },
    { element: <RequireAuth/>, children: [
      { path: "dashboard", element: <DashboardPage/> }, { path: "cart", element: <CartPage/> }, { path: "purchases", element: <PurchasesPage/> }, { path: "community", element: <CommunityPage/> },
      { path: "jobs/saved", element: <SavedJobsPage/> }, { path: "jobs/alerts", element: <JobAlertsPage/> }, { path: "applications", element: <MyApplicationsPage/> }, { path: "applications/:applicationId", element: <MyApplicationsPage/> }, { path: "profile/career", element: <CareerProfilePage/> },
      { path: "recruiter", element: <RecruiterPage/> }, { path: "recruiter/interviews", element: <RecruiterInterviewsPage/> }, { path: "recruiter/jobs/:jobId/applications", element: <RecruiterApplicationsPage/> }, { path: "admin/jobs", element: <JobModerationPage/> },
      { path: "teach", element: <InstructorDashboardPage/> }, { path: "teach/courses/new", element: <InstructorCoursePage/> }, { path: "teach/courses/:courseId", element: <InstructorCoursePage/> }, { path: "teach/courses/:courseId/assessments", element: <InstructorAssessmentsPage/> }, { path: "teach/courses/:courseId/assessments/:assessmentId", element: <InstructorAssessmentsPage/> }, { path: "teach/courses/:courseId/assessments/:assessmentId/submissions/:attemptId", element: <InstructorAssessmentsPage/> },
      { path: "learn", element: <LearningDashboardPage/> }, { path: "certificates", element: <CertificateCollectionPage/> }, { path: "learn/:enrollmentId", element: <LearningPage/> }, { path: "learn/:enrollmentId/assessments", element: <StudentAssessmentsPage/> }, { path: "learn/:enrollmentId/assessments/:assessmentId", element: <StudentAssessmentsPage/> }, { path: "learn/:enrollmentId/assessments/:assessmentId/attempts/:attemptId", element: <StudentAssessmentsPage/> },
    ] },
    { path: "*", element: <Navigate to="/" replace/> },
  ] },
]);
