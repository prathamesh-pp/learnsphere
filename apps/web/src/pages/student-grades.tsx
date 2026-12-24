import { Link } from "react-router-dom";
import { useStudentOverviewQuery } from "../services/api";

export function StudentGradesPage() {
  const overview = useStudentOverviewQuery();
  const grades = overview.data?.data.grades ?? [];

  return (
    <main className="page-wrap">
      <div className="page-title-row">
        <div>
          <div className="eyebrow">ACADEMIC RECORD</div>
          <h1>Grades & Assessment Results</h1>
          <p className="muted">Review your submitted assessments, scores, passing status, and instructor feedback.</p>
        </div>
        <Link className="button secondary" to="/learn">My learning</Link>
      </div>

      {overview.isLoading ? (
        <div className="center-state"><span className="spinner" />Loading your grades…</div>
      ) : overview.isError ? (
        <div className="notice error" role="alert">
          Grades could not be loaded. <button className="button quiet compact" onClick={() => void overview.refetch()}>Retry</button>
        </div>
      ) : grades.length ? (
        <div className="onboarding-status-list">
          {grades.map((g) => (
            <article key={g.attemptId} className="onboarding-status">
              <div>
                <strong>{g.assessmentTitle}</strong>
                <span className={`job-status ${g.passed === true ? "status-offered" : g.passed === false ? "status-rejected" : ""}`}>
                  {g.state === "GRADED"
                    ? g.passed ? "Passed" : "Needs review"
                    : "Submitted"}
                </span>
              </div>
              <small>
                {g.courseTitle} · {g.type} ·{" "}
                {g.marksAwarded !== null
                  ? `Score: ${g.marksAwarded} / ${g.totalMarks} (${Math.round(g.percentage ?? 0)}%)`
                  : `Pending grading (${g.totalMarks} marks)`}
              </small>
              {g.feedback && <p className="muted">Feedback: {g.feedback}</p>}
              {g.enrollmentId && (
                <div className="community-actions">
                  <Link className="button button-outline" to={`/learn/${g.enrollmentId}/assessments/${g.assessmentId}`}>
                    Open assessment
                  </Link>
                </div>
              )}
            </article>
          ))}
        </div>
      ) : (
        <section className="empty-state">
          <h3>No graded assessments yet</h3>
          <p>Complete quizzes or assignments in your enrolled courses to see results and feedback here.</p>
          <Link className="button primary" to="/learn">Go to my courses</Link>
        </section>
      )}
    </main>
  );
}
