import { useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { useCurrentUserQuery, useMyOnboardingRequestsQuery, useMyOrganizationsQuery, usePendingOnboardingRequestsQuery, useReviewOnboardingRequestMutation, useSubmitOnboardingRequestMutation, type OnboardingRequest, type OnboardingType } from "../services/api";

const labels: Record<OnboardingType, string> = { INSTRUCTOR: "Instructor", RECRUITER: "Recruiter", ORGANIZATION: "Organization administrator" };
function message(error: unknown) { if (typeof error === "object" && error && "data" in error) return (error as { data?: { error?: { message?: string } } }).data?.error?.message ?? "The request could not be completed."; return "The request could not be completed."; }

export function OnboardingPage() {
  const requests = useMyOnboardingRequestsQuery();
  const organizations = useMyOrganizationsQuery();
  const session = useCurrentUserQuery();
  const [submit, result] = useSubmitOnboardingRequestMutation();
  const [type, setType] = useState<OnboardingType>("INSTRUCTOR"); const [notice, setNotice] = useState("");
  useEffect(() => { const draft = requests.data?.data.find((request) => request.status === "DRAFT" || request.status === "REJECTED"); if (draft) setType(draft.type); }, [requests.data]);
  const selected = requests.data?.data.find((request) => request.type === type);
  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); const form = new FormData(event.currentTarget); let details: Record<string, unknown>;
    if (type === "INSTRUCTOR") details = { organizationName: form.get("organizationName"), profile: form.get("profile") };
    else if (type === "RECRUITER") details = { companyName: form.get("companyName"), position: form.get("position"), purpose: form.get("purpose"), companyWebsite: form.get("companyWebsite") };
    else details = { name: form.get("name"), slug: form.get("slug"), kind: form.get("kind"), description: form.get("description") };
    try { await submit({ type, details }).unwrap(); setNotice("Your request was submitted for review."); }
    catch (error) { setNotice(message(error)); }
  }
  return <main className="onboarding-page"><header><span className="eyebrow">ACCOUNT ONBOARDING</span><h1>Choose your LearnSphere workspace</h1><p>Student learning is available with your account. Other roles are reviewed before permissions are granted.</p></header>
    {requests.isLoading ? <p>Loading your applications…</p> : requests.isError ? <p role="alert">Your onboarding status could not be loaded. <button className="button secondary" onClick={() => void requests.refetch()}>Retry</button></p> : <>
      {requests.data?.data.length ? <section className="onboarding-status-list"><h2>Your applications</h2>{requests.data.data.map((request) => <RequestStatus key={request.id} request={request} />)}</section> : null}
      <section className="onboarding-panel"><h2>{selected?.status === "PENDING" ? `${labels[type]} application submitted` : selected?.status === "APPROVED" ? `${labels[type]} access approved` : `Apply for ${labels[type]} access`}</h2>
        {selected?.status === "PENDING" ? <p>Your application is awaiting an authorized review. No Instructor, Recruiter, or Organization Admin permissions are active yet.</p> : selected?.status === "APPROVED" ? <div className="auth-confirmation"><p>Your approved membership is active.</p><div className="community-actions"><button type="button" className="button button-outline" onClick={() => { void organizations.refetch(); void session.refetch(); }}>Refresh access</button><Link className="button button-dark" to="/dashboard?workspace=picker">Open workspace</Link></div></div> : <>
          {selected?.status === "REJECTED" && <p role="status" className="auth-notice">Previous review: {selected.reviewNote ?? "Please update the application and submit it again."}</p>}
          <label>Request type<select value={type} onChange={(event) => { setType(event.target.value as OnboardingType); setNotice(""); }}><option value="INSTRUCTOR">Instructor</option><option value="RECRUITER">Recruiter</option><option value="ORGANIZATION">Organization administrator</option></select></label>
          <form className="auth-form onboarding-form" onSubmit={(event) => void send(event)} key={type}>
            {type === "INSTRUCTOR" && <><label>School or organization name<input name="organizationName" required minLength={2} maxLength={120} defaultValue={detail(selected, "organizationName")} /></label><label>Teaching profile<textarea name="profile" required minLength={20} maxLength={4000} rows={5} defaultValue={detail(selected, "profile")} placeholder="Describe your subject experience and teaching approach." /></label></>}
            {type === "RECRUITER" && <><label>Company name<input name="companyName" required minLength={2} maxLength={120} defaultValue={detail(selected, "companyName")} /></label><label>Your position<input name="position" required minLength={2} maxLength={120} defaultValue={detail(selected, "position")} /></label><label>Company website (optional)<input name="companyWebsite" type="url" defaultValue={detail(selected, "companyWebsite")} placeholder="https://example.com" /></label><label>Recruiting purpose<textarea name="purpose" required minLength={20} maxLength={3000} rows={4} defaultValue={detail(selected, "purpose")} /></label></>}
            {type === "ORGANIZATION" && <><label>Organization name<input name="name" required minLength={2} maxLength={120} defaultValue={detail(selected, "name")} /></label><label>Organization URL name<input name="slug" required minLength={3} maxLength={80} pattern="[a-z0-9]+(-[a-z0-9]+)*" defaultValue={detail(selected, "slug")} /></label><label>Organization type<select name="kind" defaultValue={detail(selected, "kind") || "institution"}><option value="institution">School or institution</option><option value="program">Learning program</option><option value="company">Company</option></select></label><label>Short description<textarea name="description" maxLength={1000} rows={3} defaultValue={detail(selected, "description")} /></label></>}
            {notice && <p role={notice === "Your request was submitted for review." ? "status" : "alert"}>{notice}</p>}
            <button className="button button-dark" disabled={result.isLoading}>{result.isLoading ? "Submitting…" : selected?.status === "REJECTED" ? "Update and resubmit" : "Submit for review"}</button>
          </form>
        </>}
      </section>
    </>}
    <p><Link to="/dashboard">Back to your dashboard</Link> · <Link to="/settings/security">Account security</Link></p>
  </main>;
}

function detail(request: OnboardingRequest | undefined, key: string): string { const value = request?.details[key]; return typeof value === "string" ? value : ""; }
function RequestStatus({ request }: { request: OnboardingRequest }) { const status = request.status.toLowerCase(); return <article className="onboarding-status"><div><strong>{labels[request.type]}</strong><span className={`job-status status-${status}`}>{request.status.toLowerCase()}</span></div>{request.reviewNote && <p>{request.reviewNote}</p>}{request.submittedAt && <small>Submitted {new Date(request.submittedAt).toLocaleDateString()}</small>}</article>; }

export function PlatformOnboardingPage() {
  const queue = usePendingOnboardingRequestsQuery(); const [review, state] = useReviewOnboardingRequestMutation(); const [selection, setSelection] = useState<Record<string, string>>({}); const [notes, setNotes] = useState<Record<string, string>>({});
  return <main className="onboarding-page"><header><span className="eyebrow">PLATFORM REVIEW</span><h1>Onboarding applications</h1><p>Approval assigns only the requested organization-scoped role. Every decision is audited.</p></header>
    {queue.isLoading ? <p>Loading requests…</p> : queue.isError ? <p role="alert">Review queue is unavailable or this account lacks onboarding.review permission.</p> : queue.data?.data.length ? queue.data.data.map((request) => { const note = notes[request.id] ?? ""; return <article className="onboarding-panel" key={request.id}><h2>{labels[request.type]} · {request.applicant.displayName}</h2><p>{request.applicant.emailNormalized}</p><dl>{Object.entries(request.details).map(([key, value]) => <div key={key}><dt>{key.replace(/[A-Z]/g, (letter) => ` ${letter.toLowerCase()}`)}</dt><dd>{String(value)}</dd></div>)}</dl>
      {request.type !== "ORGANIZATION" && <label>Matching organization<select value={selection[request.id] ?? ""} onChange={(event) => setSelection((current) => ({ ...current, [request.id]: event.target.value }))}><option value="">Select exact matching organization</option>{request.organizations.map((org) => <option key={org.id} value={org.id}>{org.name} · {org.kind}</option>)}</select></label>}
      <label>Review note<textarea value={note} onChange={(event) => setNotes((current) => ({ ...current, [request.id]: event.target.value }))} maxLength={500} rows={2} /></label>
      <div className="community-actions"><button className="button primary" disabled={state.isLoading || (request.type !== "ORGANIZATION" && !selection[request.id])} onClick={() => void review({ requestId: request.id, decision: "APPROVED", ...(selection[request.id] ? { organizationId: selection[request.id] } : {}) }).unwrap().then(() => { setNotes((current) => ({ ...current, [request.id]: "" })); }).catch(() => undefined)}>Approve</button><button className="button secondary" disabled={state.isLoading || !note.trim()} onClick={() => void review({ requestId: request.id, decision: "REJECTED", note }).unwrap().then(() => { setNotes((current) => ({ ...current, [request.id]: "" })); }).catch(() => undefined)}>Reject</button></div>
    </article>; }) : <section className="onboarding-panel"><h2>No applications to review</h2></section>}</main>;
}
