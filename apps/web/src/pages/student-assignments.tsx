import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useStudentAssignmentsQuery } from "../services/api";

type Filter = "all" | "not_started" | "in_progress" | "submitted" | "graded" | "overdue";
export function StudentAssignmentsPage() {
  const query = useStudentAssignmentsQuery();
  const [filter, setFilter] = useState<Filter>("all");
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState("due");
  const rows = useMemo(() => {
    const filtered = (query.data?.data ?? []).filter((item) => {
      const state = item.latestAttempt?.state === "IN_PROGRESS" ? "in_progress" : item.status;
      return (filter === "all" || state === filter) && `${item.title} ${item.courseTitle} ${item.instructions}`.toLowerCase().includes(search.toLowerCase());
    });
    return filtered.sort((a, b) => sort === "title" ? a.title.localeCompare(b.title) : (a.availableUntil ?? "9999").localeCompare(b.availableUntil ?? "9999"));
  }, [query.data, filter, search, sort]);
  return <main className="page-wrap"><div className="page-title-row"><div><span className="eyebrow">ACADEMICS</span><h1>Assignments</h1><p className="muted">Track work and feedback from your enrolled courses.</p></div></div>
    <div className="assessment-fields"><label>Search assignments<input value={search} onChange={(event) => setSearch(event.target.value)} /></label><label>Sort<select value={sort} onChange={(event) => setSort(event.target.value)}><option value="due">Due date</option><option value="title">Title</option></select></label></div>
    <nav className="button-row" aria-label="Assignment filters">{(["all", "not_started", "in_progress", "submitted", "graded", "overdue"] as const).map((item) => <button key={item} className={`button ${filter === item ? "primary" : "quiet"}`} aria-pressed={filter === item} onClick={() => setFilter(item)}>{item.replaceAll("_", " ")}</button>)}</nav>
    {query.isLoading ? <p role="status">Loading assignments…</p> : query.isError ? <div className="notice error" role="alert">Assignments could not be loaded. <button className="button quiet" onClick={() => void query.refetch()}>Retry</button></div> : rows.length ? <div className="assessment-list">{rows.map((item) => <Link className="assessment-row" key={item.id} to={`/learn/${item.enrollmentId}/assessments/${item.id}`}><span><b>{item.title}</b><small>{item.courseTitle} · Due {item.availableUntil ? new Date(item.availableUntil).toLocaleString() : "No deadline"} · {item.totalMarks} marks</small><small>{item.instructions || item.description}</small>{item.latestAttempt?.feedback && <small>Feedback: {item.latestAttempt.feedback}</small>}</span><span>{item.status.replaceAll("_", " ")}{item.latestAttempt?.marksAwarded !== null && item.latestAttempt?.marksAwarded !== undefined ? ` · ${item.latestAttempt.marksAwarded}/${item.totalMarks}` : ""}</span></Link>)}</div> : <section className="empty-state"><h2>No assignments found</h2><p>{filter === "all" ? "There are no assignments in your enrolled courses." : "Try another filter or search."}</p></section>}
  </main>;
}
