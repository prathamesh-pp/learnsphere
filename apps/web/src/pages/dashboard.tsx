import { Link, Navigate, useSearchParams } from "react-router-dom";
import { INSTRUCTOR_ROLES } from "@lms/shared";
import {
  useCurrentUserQuery,
  useDiscoverCoursesQuery,
  useMyCertificatesQuery,
  useMyEnrollmentsQuery,
  useMyOnboardingRequestsQuery,
  useMyOrganizationsQuery,
  useSocialNotificationsQuery,
  useStudentOverviewQuery,
  useStudentAssignmentsQuery,
  useMyBatchesQuery,
} from "../services/api";

export function WorkspaceLandingPage() {
  const [params] = useSearchParams();
  const requestedWorkspace = params.get("workspace");
  const session = useCurrentUserQuery();
  const organizations = useMyOrganizationsQuery();
  const requests = useMyOnboardingRequestsQuery();
  if (session.isLoading || organizations.isLoading || requests.isLoading) return <main className="center-state"><span className="spinner"/>Preparing your workspace…</main>;
  const orgs = organizations.data?.data.organizations ?? [];
  const options = orgs.flatMap((org) => {
    const items: { label: string; path: string }[] = [];
    if (org.kind !== "company" && org.roles.includes("ORGANIZATION_ADMIN")) {
      items.push({ label: `${org.name} · Organization admin`, path: `/org?organizationId=${encodeURIComponent(org.id)}` });
    }
    if (org.kind !== "company" && org.roles.some((role) => INSTRUCTOR_ROLES.includes(role))) {
      items.push({ label: `${org.name} · Instructor`, path: `/teach?organizationId=${encodeURIComponent(org.id)}` });
    }
    if (org.kind === "institution" && org.roles.some((role) => role === "PLACEMENT_COORDINATOR" || role === "ORGANIZATION_ADMIN")) {
      items.push({ label: `${org.name} · Placement`, path: `/placement?organizationId=${encodeURIComponent(org.id)}` });
    }
    return items;
  });
  const platform = session.data?.data.user.platformPermissions ?? [];
  if (platform.includes("users.manage")) options.push({ label: "Platform · User & Organization Admin", path: "/admin/users" });
  if (platform.includes("onboarding.review")) options.push({ label: "Platform · Onboarding review", path: "/admin/onboarding" });
  if (platform.includes("jobs.listing.moderate")) options.push({ label: "Platform · Job moderation", path: "/admin/jobs" });
  if (requestedWorkspace === "student") return <DashboardPage/>;
  if (requestedWorkspace !== "picker" && !options.length && requests.data?.data.some((request) => request.status === "DRAFT" || request.status === "PENDING" || request.status === "REJECTED")) return <Navigate to="/onboarding" replace/>;
  if (requestedWorkspace !== "picker" && options.length) {
    const preferred = options.find((option) => option.path.startsWith("/admin/"))
      ?? options.find((option) => option.path.startsWith("/org"))
      ?? options.find((option) => option.path.startsWith("/placement"))
      ?? options.find((option) => option.path.startsWith("/teach"))
      ?? options[0]!;
    return <Navigate to={preferred.path} replace/>;
  }
  if (requestedWorkspace === "picker") return <main className="workspace-picker"><span className="eyebrow">YOUR ACCOUNT</span><h1>Choose a workspace</h1><p>Your permissions remain scoped to each organization. Student learning is available to every account.</p><section>{options.map((option) => <Link className="workspace-card" key={`${option.label}:${option.path}`} to={option.path}><strong>{option.label}</strong><span>Open workspace →</span></Link>)}<Link className="workspace-card" to="/dashboard?workspace=student"><strong>Student learning</strong><span>Open learning dashboard →</span></Link></section><Link to="/onboarding">View role applications</Link></main>;
  return <DashboardPage/>;
}

export function DashboardPage() {
  const enrollments = useMyEnrollmentsQuery();
  const overview = useStudentOverviewQuery();
  const assignmentQuery = useStudentAssignmentsQuery();
  const batches = useMyBatchesQuery();
  const certificates = useMyCertificatesQuery();
  const notifications = useSocialNotificationsQuery();
  const recommendations = useDiscoverCoursesQuery({ limit: 3, sort: "popular" });
  const session = useCurrentUserQuery();
  const items = enrollments.data?.data.enrollments ?? [];
  const active = items.filter(({ enrollment }) => enrollment.status === "active");
  const recentLessons = overview.data?.data.recentLessons ?? [];
  const upcomingAssessments = overview.data?.data.upcomingAssessments ?? [];
  const recentGrades = (overview.data?.data.grades ?? []).slice(0, 4);
  const firstName = session.data?.data.user.displayName.split(/\s+/)[0] ?? "there";
  return <main className="dashboard-page"><section className="dashboard-welcome"><div><span className="eyebrow">YOUR LEARNING SPACE</span><h1>Good to see you, {firstName}.</h1><p>Keep your momentum going, one thoughtful step at a time.</p></div><Link className="button button-light" to="/courses">Explore courses <span aria-hidden>↗</span></Link></section>
    <div className="dashboard-columns"><section className="dashboard-main"><div className="dashboard-section-heading"><div><span className="eyebrow">PICK UP WHERE YOU LEFT OFF</span><h2>Continue learning</h2></div><Link to="/learn">View learning</Link></div>
      {enrollments.isLoading ? <div className="dashboard-loading"><i/><i/></div> : enrollments.isError ? <div className="dashboard-empty"><b>Your learning couldn’t load</b><p>Check your connection and try again.</p><button className="button button-outline" onClick={() => void enrollments.refetch()}>Try again</button></div> : active.length ? <div className="dashboard-course-list">{active.slice(0, 3).map(({ enrollment, course }) => <article className="dashboard-course" key={enrollment.id}><div className="dashboard-course-cover"><span>{course.category.slice(0, 1)}</span></div><div className="dashboard-course-content"><span className="eyebrow">{course.category} · {course.difficulty}</span><h3>{course.title}</h3><p>{enrollment.progress.completedLessons} of {enrollment.progress.totalLessons} lessons complete</p><div className="progress-track"><span style={{ width: `${Math.min(100, enrollment.progress.percent)}%` }}/></div><Link to={`/learn/${enrollment.id}`}>Continue course <span aria-hidden>→</span></Link></div><strong>{enrollment.progress.percent}%</strong></article>)}</div> : <div className="dashboard-empty"><span className="empty-mark">01</span><b>Your learning journey starts here</b><p>Enroll in a course to see progress and continue learning from this dashboard.</p><Link className="button button-dark" to="/courses">Browse courses</Link></div>}
      <div className="dashboard-section-heading recommendations-heading"><div><span className="eyebrow">YOUR COHORTS</span><h2>Batch learning</h2></div></div>
      {batches.isLoading ? <p role="status">Loading your batches…</p> : batches.isError ? <div className="notice error" role="alert">Your batch information could not be loaded. <button className="button quiet" onClick={() => void batches.refetch()}>Retry</button></div> : batches.data?.data.length ? <div className="onboarding-status-list">{batches.data.data.map((batch) => <article className="onboarding-status" key={batch.id}><div><strong>{batch.name}</strong><span className="job-status">{batch.code}</span></div><small>{batch.description || "Your assigned courses"}</small>{batch.courses.length ? <ul>{batch.courses.map(({ course }) => <li key={course.id}><Link to={`/courses/${course.id}`}>{course.title}</Link></li>)}</ul> : <small>No courses assigned yet.</small>}</article>)}</div> : <p className="muted">You are not assigned to a batch yet.</p>}
      {recentLessons.length > 0 && <><div className="dashboard-section-heading recommendations-heading"><div><span className="eyebrow">RECENT ACTIVITY</span><h2>Recently accessed lessons</h2></div><Link to="/learn">All courses</Link></div><div className="onboarding-status-list">{recentLessons.map((item) => <Link key={`${item.enrollmentId}:${item.lessonId}`} className="onboarding-status" to={`/learn/${item.enrollmentId}?lessonId=${item.lessonId}`}><div><strong>{item.lessonTitle}</strong><span className="job-status">{item.isComplete ? "Completed" : "In progress"}</span></div><small>{item.courseTitle} · {item.lastAccessedAt ? new Date(item.lastAccessedAt).toLocaleDateString() : ""}</small></Link>)}</div></>}
      {upcomingAssessments.length > 0 && <><div className="dashboard-section-heading recommendations-heading"><div><span className="eyebrow">UPCOMING</span><h2>Assessments & assignments</h2></div><Link to="/grades">Gradebook</Link></div><div className="onboarding-status-list">{upcomingAssessments.slice(0, 4).map((a) => <Link key={a.id} className="onboarding-status" to={`/learn/${a.enrollmentId}/assessments/${a.id}`}><div><strong>{a.title}</strong><span className="job-status">{a.attemptsUsed}/{a.attemptLimit} attempts</span></div><small>{a.courseTitle} · {a.totalMarks} marks{a.availableUntil ? ` · Due ${new Date(a.availableUntil).toLocaleDateString()}` : ""}</small></Link>)}</div></>}
      {assignmentQuery.isLoading ? <p role="status">Loading assignments…</p> : assignmentQuery.isError ? <div className="notice error">Assignments unavailable. <button className="button quiet" onClick={() => void assignmentQuery.refetch()}>Retry</button></div> : (assignmentQuery.data?.data ?? []).some((a) => a.status !== "graded") && <><div className="dashboard-section-heading recommendations-heading"><div><span className="eyebrow">TO DO</span><h2>Pending assignments</h2></div><Link to="/assignments">All assignments</Link></div><div className="onboarding-status-list">{(assignmentQuery.data?.data ?? []).filter((a) => a.status !== "graded").slice(0, 4).map((a) => <Link key={a.id} className="onboarding-status" to={`/learn/${a.enrollmentId}/assessments/${a.id}`}><div><strong>{a.title}</strong><span className="job-status">{a.status.replaceAll("_", " ")}</span></div><small>{a.courseTitle} · {a.totalMarks} marks{a.availableUntil ? ` · Due ${new Date(a.availableUntil).toLocaleDateString()}` : ""}</small></Link>)}</div></>}
      {recentGrades.length > 0 && <><div className="dashboard-section-heading recommendations-heading"><div><span className="eyebrow">RESULTS</span><h2>Recent grades</h2></div><Link to="/grades">All grades</Link></div><div className="onboarding-status-list">{recentGrades.map((g) => <Link key={g.attemptId} className="onboarding-status" to={`/learn/${g.enrollmentId}/assessments/${g.assessmentId}`}><div><strong>{g.assessmentTitle}</strong><span className="job-status">{g.marksAwarded !== null ? `${Math.round(g.percentage ?? 0)}%` : "Pending"}</span></div><small>{g.courseTitle}</small></Link>)}</div></>}
      <div className="dashboard-section-heading recommendations-heading"><div><span className="eyebrow">CURATED FOR YOUR NEXT STEP</span><h2>Explore courses</h2></div><Link to="/courses">All courses</Link></div>{recommendations.isError ? <div className="dashboard-empty compact"><b>Recommendations unavailable</b><p>The course catalog could not be reached.</p></div> : <div className="dashboard-recommendations">{(recommendations.data?.data.items ?? []).slice(0, 3).map((course) => <Link className="dashboard-recommendation" key={course.id} to={`/courses/${course.id}`}><span className="dashboard-recommendation-mark">{course.category.slice(0,1)}</span><small>{course.category} · {course.difficulty}</small><b>{course.title}</b><span>{course.estimatedDurationMinutes} min <i aria-hidden>↗</i></span></Link>)}</div>}
    </section><aside className="dashboard-aside"><section className="dashboard-aside-card"><span className="eyebrow">YOUR OVERVIEW</span><h2>Learning at a glance</h2><div className="overview-stat"><b>{enrollments.isSuccess ? items.length : "—"}</b><span>courses enrolled</span></div><div className="overview-stat"><b>{enrollments.isSuccess ? items.filter(({ enrollment }) => enrollment.status === "completed").length : "—"}</b><span>courses completed</span></div><div className="overview-stat"><b>{certificates.isSuccess ? certificates.data.data.length : "—"}</b><span>earned certificates</span></div><div className="overview-stat"><b>{notifications.isSuccess ? notifications.data.data.unreadCount : "—"}</b><span>unread notifications</span></div><p>Counts reflect your account data.</p></section><section className="dashboard-next"><span className="eyebrow">QUICK ACTIONS</span><h2>Jump right in</h2><Link to="/grades">View gradebook <span aria-hidden>→</span></Link><Link to="/certificates">My certificates <span aria-hidden>→</span></Link><Link to="/purchases">Orders & receipts <span aria-hidden>→</span></Link><Link to="/community">Meet the community <span aria-hidden>→</span></Link></section><section className="dashboard-account"><span className="dashboard-avatar">LS</span><div><b>Your profile</b><small>Edit profile & preferences</small></div><Link to="/profile" aria-label="Open profile">→</Link></section></aside></div>
  </main>;
}
