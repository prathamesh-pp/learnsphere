import { Link, Navigate, Outlet, createBrowserRouter, useLocation } from "react-router-dom";
import { INSTRUCTOR_ROLES, type OrganizationRole } from "@lms/shared";
import { App } from "./App";
import { useCurrentUserQuery, useMyOrganizationsQuery } from "./services/api";
import { CourseDetailPage, CourseDiscoveryPage } from "./features/courses/discovery";
import { InstructorDashboardPage, InstructorCoursePage } from "./features/courses/instructor";
import { LearningDashboardPage, LearningPage } from "./features/courses/learning";
import { InstructorAssessmentsPage, StudentAssessmentsPage } from "./features/assessments/assessments";
import { CertificateCollectionPage, PublicCertificateVerificationPage } from "./features/certificates/certificates";
import { CartPage, PurchasesPage } from "./features/courses/marketplace-commerce";
import { CommunityPage } from "./features/community/community";
import { CareerProfilePage, JobAlertsPage, JobBoardPage, JobDetailPage, JobModerationPage, MyApplicationsPage, SavedJobsPage } from "./features/jobs/jobs";
import { AboutPage, CareerEntryPage, LandingPage } from "./pages/public";
import { StudentGradesPage } from "./pages/student-grades";
import { StudentAssignmentsPage } from "./pages/student-assignments";
import { StudentProfilePage } from "./pages/student-profile";
import { WorkspaceLandingPage } from "./pages/dashboard";
import { OnboardingPage, PlatformOnboardingPage } from "./pages/onboarding";
import { ForgotPasswordPage, LoginPage, RegisterPage, ResetPasswordPage } from "./pages/auth";
import { AcceptInvitePage } from "./pages/accept-invite";
import { AdminUsersPage } from "./pages/admin-users";
import { OrganizationAdminPage } from "./pages/organization-admin";
import { PlacementDashboardPage, StudentPlacementPage } from "./pages/placement";
import { SecuritySettingsPage } from "./pages/security";
import { SupportPage } from "./pages/support";
import { AdminPlansPage } from "./pages/admin-plans";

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

function RequireRole({ allowedRoles, requiredPlatformPermission }: { allowedRoles?: readonly OrganizationRole[]; requiredPlatformPermission?: string }) {
  const session = useCurrentUserQuery();
  const orgs = useMyOrganizationsQuery(undefined, { skip: !allowedRoles || !session.data?.data.user });
  if (session.isLoading || (allowedRoles && orgs.isLoading)) {
    return <main className="center-state"><span className="spinner" />Checking your access…</main>;
  }
  if (allowedRoles && orgs.isError) {
    return <main className="protected-unavailable" role="alert"><span className="eyebrow">ACCESS CHECK</span><h1>We could not verify your permissions.</h1><p>Please check your connection and try again.</p><button className="button button-dark" onClick={() => void orgs.refetch()}>Try again</button><Link to="/dashboard">Back to dashboard</Link></main>;
  }
  const user = session.data?.data.user;
  const hasPlatformPermission = requiredPlatformPermission ? Boolean(user?.platformPermissions?.includes(requiredPlatformPermission)) : true;
  const hasOrgRole = allowedRoles ? (orgs.data?.data.organizations ?? []).some((org) => org.kind !== "company" && org.roles.some((role) => allowedRoles.includes(role))) : true;
  if (!hasPlatformPermission || !hasOrgRole) {
    return <main className="protected-unavailable" role="alert"><span className="eyebrow">ACCESS RESTRICTED</span><h1>You do not have permission to view this page.</h1><p>This workspace is restricted to authorized {requiredPlatformPermission ? "platform moderators" : "organization members"}.</p><Link className="button button-dark" to="/dashboard">Back to dashboard</Link><Link to="/courses">Browse courses</Link></main>;
  }
  return <Outlet />;
}

export const router = createBrowserRouter([
  { path: "/verify/:code", element: <PublicCertificateVerificationPage/> },
  { path: "/login", element: <LoginPage/> }, { path: "/register", element: <RegisterPage/> }, { path: "/accept-invite", element: <AcceptInvitePage/> }, { path: "/forgot-password", element: <ForgotPasswordPage/> }, { path: "/reset-password", element: <ResetPasswordPage/> },
  { element: <App/>, children: [
    { index: true, element: <LandingPage/> }, { path: "courses", element: <CourseDiscoveryPage/> }, { path: "courses/:courseId", element: <CourseDetailPage/> },
    { path: "career", element: <CareerEntryPage/> }, { path: "about", element: <AboutPage/> }, { path: "profile", element: <StudentProfilePage/> }, { path: "jobs", element: <JobBoardPage/> }, { path: "jobs/:jobId", element: <JobDetailPage/> },
    { element: <RequireAuth/>, children: [
      { path: "dashboard", element: <WorkspaceLandingPage/> }, { path: "onboarding", element: <OnboardingPage/> }, { path: "support", element: <SupportPage/> }, { path: "org", element: <RequireRole allowedRoles={["ORGANIZATION_ADMIN"]}/>, children: [{ index: true, element: <OrganizationAdminPage/> }] }, { path: "admin/users", element: <RequireRole requiredPlatformPermission="users.manage"/>, children: [{ index: true, element: <AdminUsersPage/> }] }, { path: "admin/plans", element: <RequireRole requiredPlatformPermission="users.manage"/>, children: [{ index: true, element: <AdminPlansPage/> }] }, { path: "admin/onboarding", element: <RequireRole requiredPlatformPermission="onboarding.review"/>, children: [{ index: true, element: <PlatformOnboardingPage/> }] }, { path: "settings/security", element: <SecuritySettingsPage/> }, { path: "cart", element: <CartPage/> }, { path: "purchases", element: <PurchasesPage/> }, { path: "community", element: <CommunityPage/> },
      { path: "jobs/saved", element: <SavedJobsPage/> }, { path: "jobs/alerts", element: <JobAlertsPage/> }, { path: "applications", element: <MyApplicationsPage/> }, { path: "applications/:applicationId", element: <MyApplicationsPage/> }, { path: "profile/career", element: <CareerProfilePage/> },
      { path: "placements", element: <StudentPlacementPage/> },
      { path: "placement/student", element: <StudentPlacementPage/> },
      { element: <RequireRole allowedRoles={["PLACEMENT_COORDINATOR", "ORGANIZATION_ADMIN"]}/>, children: [{ path: "placement", element: <PlacementDashboardPage/> }] },
      { element: <RequireRole requiredPlatformPermission="jobs.listing.moderate"/>, children: [
        { path: "admin/jobs", element: <JobModerationPage/> },
      ] },
      { element: <RequireRole allowedRoles={INSTRUCTOR_ROLES}/>, children: [
        { path: "teach", element: <InstructorDashboardPage/> }, { path: "teach/courses/new", element: <InstructorCoursePage/> }, { path: "teach/courses/:courseId", element: <InstructorCoursePage/> }, { path: "teach/courses/:courseId/assessments", element: <InstructorAssessmentsPage/> }, { path: "teach/courses/:courseId/assessments/:assessmentId", element: <InstructorAssessmentsPage/> }, { path: "teach/courses/:courseId/assessments/:assessmentId/submissions", element: <InstructorAssessmentsPage/> }, { path: "teach/courses/:courseId/assessments/:assessmentId/submissions/:attemptId", element: <InstructorAssessmentsPage/> },
      ] },
      { path: "learn", element: <LearningDashboardPage/> }, { path: "assignments", element: <StudentAssignmentsPage/> }, { path: "grades", element: <StudentGradesPage/> }, { path: "certificates", element: <CertificateCollectionPage/> }, { path: "learn/:enrollmentId", element: <LearningPage/> }, { path: "learn/:enrollmentId/assessments", element: <StudentAssessmentsPage/> }, { path: "learn/:enrollmentId/assessments/:assessmentId", element: <StudentAssessmentsPage/> }, { path: "learn/:enrollmentId/assessments/:assessmentId/attempts/:attemptId", element: <StudentAssessmentsPage/> },
    ] },
    { path: "*", element: <Navigate to="/" replace/> },
  ] },
]);
