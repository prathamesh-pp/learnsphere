import { useMemo, useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  useApplyToJobMutation,
  useCreatePlacementDriveMutation,
  useCreatePlacementVacancyMutation,
  useCreatePlacementCompanyMutation,
  useUpdatePlacementCompanyLinkMutation,
  useMyOrganizationsQuery,
  usePlacementApplicationsQuery,
  usePlacementCompaniesQuery,
  usePlacementCoordinatorApplicationsQuery,
  usePlacementDrivesQuery,
  usePlacementInterviewsQuery,
  usePlacementOpportunitiesQuery,
  usePlacementOverviewQuery,
  usePlacementReportQuery,
  usePlacementStudentsQuery,
  usePlacementVacanciesQuery,
  usePlacementVacancyActionMutation,
  useRecordPlacementOutcomeMutation,
  useSavePlacementProfileMutation,
  useSchedulePlacementInterviewMutation,
  useUpdatePlacementApplicationStatusMutation,
  useUpdatePlacementDriveStatusMutation,
  useUpdatePlacementInterviewMutation,
} from "../services/api";

type PlacementTab = "overview" | "companies" | "vacancies" | "drives" | "students" | "applications" | "interviews" | "reports";

const TABS: { id: PlacementTab; label: string }[] = [
  { id: "overview", label: "Overview" },
  { id: "companies", label: "Companies" },
  { id: "vacancies", label: "Vacancies" },
  { id: "drives", label: "Drives" },
  { id: "students", label: "Eligible Students" },
  { id: "applications", label: "Applications" },
  { id: "interviews", label: "Interviews" },
  { id: "reports", label: "Reports" },
];

type OrgSummary = { id: string; name: string; kind: string; slug: string; roles: string[] };

function institutionOrganizations(data: { data: { organizations: OrgSummary[] } } | undefined): OrgSummary[] {
  return (data?.data.organizations ?? []).filter((org) => org.kind === "institution");
}

function errMsg(error: unknown, fallback = "The request could not be completed."): string {
  if (typeof error === "object" && error && "data" in error) {
    return (error as { data?: { error?: { message?: string } } }).data?.error?.message ?? fallback;
  }
  return fallback;
}

export function PlacementDashboardPage() {
  const [params, setParams] = useSearchParams();
  const orgs = useMyOrganizationsQuery();
  const institutions = institutionOrganizations(orgs.data);
  const available = institutions.filter((org) =>
    org.roles.some((role) => role === "PLACEMENT_COORDINATOR" || role === "ORGANIZATION_ADMIN"),
  );
  const [selectedOrg, setSelectedOrg] = useState("");
  const organizationId = params.get("organizationId") || selectedOrg || available[0]?.id || "";
  const activeTab = (params.get("tab") as PlacementTab) || "overview";

  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [companySearch, setCompanySearch] = useState("");
  const [editingCompanyId, setEditingCompanyId] = useState("");

  const overview = usePlacementOverviewQuery(organizationId, { skip: !organizationId });
  const report = usePlacementReportQuery(organizationId, { skip: !organizationId || (activeTab !== "overview" && activeTab !== "reports") });
  const companies = usePlacementCompaniesQuery({ organizationId, q: companySearch }, { skip: !organizationId || !["companies", "vacancies", "drives"].includes(activeTab) });
  const vacancies = usePlacementVacanciesQuery(organizationId, { skip: !organizationId || !["vacancies", "drives"].includes(activeTab) });
  const drives = usePlacementDrivesQuery(organizationId, { skip: !organizationId || activeTab !== "drives" });
  const students = usePlacementStudentsQuery(organizationId, { skip: !organizationId || activeTab !== "students" });
  const applications = usePlacementCoordinatorApplicationsQuery(organizationId, { skip: !organizationId || !["applications", "interviews"].includes(activeTab) });
  const interviews = usePlacementInterviewsQuery(organizationId, { skip: !organizationId || activeTab !== "interviews" });

  const [createCompany, createCompanyState] = useCreatePlacementCompanyMutation();
  const [updateCompany, updateCompanyState] = useUpdatePlacementCompanyLinkMutation();
  const [createVacancy, createVacancyState] = useCreatePlacementVacancyMutation();
  const [vacancyAction] = usePlacementVacancyActionMutation();
  const [createDrive, createDriveState] = useCreatePlacementDriveMutation();
  const [updateDriveStatus] = useUpdatePlacementDriveStatusMutation();
  const [updateAppStatus] = useUpdatePlacementApplicationStatusMutation();
  const [recordOutcome] = useRecordPlacementOutcomeMutation();
  const [scheduleInterview, scheduleState] = useSchedulePlacementInterviewMutation();
  const [updateInterview] = useUpdatePlacementInterviewMutation();

  function setTab(next: PlacementTab) {
    setNotice("");
    setError("");
    setParams({ ...(organizationId ? { organizationId } : {}), ...(next !== "overview" ? { tab: next } : {}) });
  }

  if (orgs.isLoading) return <main className="jobs-page"><p role="status">Loading your institute placement workspace…</p></main>;
  if (orgs.isError) return <main className="jobs-page"><p role="alert">Your organizations could not be loaded. <button onClick={() => void orgs.refetch()}>Retry</button></p></main>;
  if (!available.length) {
    return (
      <main className="jobs-page">
        <section className="jobs-card">
          <h1>Placement workspace unavailable</h1>
          <p>This dashboard is for institute placement coordinators and organization admins.</p>
          <Link to="/dashboard">Back to dashboard</Link>
        </section>
      </main>
    );
  }

  const metrics = overview.data?.data;

  async function submitLinkCompany(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setNotice("");
    setError("");
    const f = new FormData(e.currentTarget);
    const contactEmail = String(f.get("contactEmail") ?? "").trim();
    const website = String(f.get("website") ?? "").trim();
    const body = {
      companyName: String(f.get("companyName") ?? "").trim(),
      industry: String(f.get("industry") ?? "").trim(),
      website, address: String(f.get("address") ?? "").trim(),
      description: String(f.get("description") ?? "").trim(), contactName: String(f.get("contactName") ?? "").trim(),
      ...(contactEmail ? { contactEmail } : {}), contactPhone: String(f.get("contactPhone") ?? "").trim(), internalNotes: String(f.get("internalNotes") ?? "").trim(),
    };
    try {
      if (editingCompanyId) await updateCompany({ organizationId, linkId: editingCompanyId, body }).unwrap();
      else await createCompany({ organizationId, body }).unwrap();
      setNotice(editingCompanyId ? "Company details updated." : "Company added to institute.");
      setEditingCompanyId("");
      e.currentTarget.reset();
    } catch (err) {
      setError(errMsg(err));
    }
  }

  async function submitVacancy(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setNotice("");
    setError("");
    const f = new FormData(e.currentTarget);
    const minPct = String(f.get("minimumPercentage") ?? "").trim();
    const minCgpa = String(f.get("minimumCgpa") ?? "").trim();
    const maxBacklogs = String(f.get("maximumBacklogs") ?? "").trim();
    const gradYear = String(f.get("graduationYear") ?? "").trim();
    const deadline = String(f.get("applicationDeadline") ?? "").trim();
    const skills = String(f.get("skills") ?? "").split(",").map((s) => s.trim()).filter(Boolean);
    try {
      await createVacancy({
        organizationId,
        body: {
          companyLinkId: String(f.get("companyLinkId")),
          title: String(f.get("title")),
          description: String(f.get("description")),
          opportunityType: "JOB",
          employmentType: "full_time",
          workMode: String(f.get("workMode")),
          location: String(f.get("location") ?? ""),
          skills,
          ...(deadline ? { applicationDeadline: new Date(deadline).toISOString() } : {}),
          eligibility: {
            ...(minPct ? { minimumPercentage: Number(minPct) } : {}),
            ...(minCgpa ? { minimumCgpa: Number(minCgpa) } : {}),
            ...(maxBacklogs ? { maximumBacklogs: Number(maxBacklogs) } : {}),
            ...(gradYear ? { graduationYear: Number(gradYear) } : {}),
            eligibleCourseIds: [],
            eligibleBatchIds: [],
            requiredSkills: skills,
            minimumExperienceYears: 0,
          },
        },
      }).unwrap();
      setNotice("Placement vacancy draft created.");
      e.currentTarget.reset();
    } catch (err) {
      setError(errMsg(err));
    }
  }

  async function submitDrive(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setNotice("");
    setError("");
    const f = new FormData(e.currentTarget);
    const startsAt = String(f.get("startsAt") ?? "").trim();
    const vacancyId = String(f.get("vacancyId") ?? "").trim();
    const roundTypes = f.getAll("roundTypes").map(String);
    try {
      await createDrive({
        organizationId,
        body: {
          companyLinkId: String(f.get("companyLinkId")),
          name: String(f.get("name")),
          description: String(f.get("description") ?? ""),
          location: String(f.get("location") ?? ""),
          ...(startsAt ? { startsAt: new Date(startsAt).toISOString() } : {}),
          ...(vacancyId ? { vacancyIds: [vacancyId] } : {}),
          rounds: roundTypes.map((type) => ({ name: type.replaceAll("_", " "), type })),
        },
      }).unwrap();
      setNotice("Placement drive created.");
      e.currentTarget.reset();
    } catch (err) {
      setError(errMsg(err));
    }
  }

  async function submitInterview(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setNotice("");
    setError("");
    const f = new FormData(e.currentTarget);
    const applicationId = String(f.get("applicationId"));
    const startsAt = new Date(String(f.get("startsAt"))).toISOString();
    try {
      await scheduleInterview({
        organizationId,
        applicationId,
        body: {
          title: String(f.get("title")),
          type: String(f.get("type")),
          startsAt,
          durationMinutes: Number(f.get("durationMinutes") || 45),
          timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "Asia/Kolkata",
          location: String(f.get("location") ?? ""),
          meetingDetails: String(f.get("meetingDetails") ?? ""),
          candidateInstructions: String(f.get("candidateInstructions") ?? ""),
        },
      }).unwrap();
      setNotice("Interview scheduled.");
      e.currentTarget.reset();
    } catch (err) {
      setError(errMsg(err));
    }
  }

  return (
    <main className="jobs-page">
      <header className="page-heading">
        <div>
          <span className="eyebrow">INSTITUTE WORKSPACE</span>
          <h1>Placement management</h1>
          <p className="muted">Organization-scoped companies, vacancies, placement drives, eligibility, interviews, and outcomes.</p>
        </div>
      </header>

      <label className="jobs-org-picker">
        Institute
        <select
          aria-label="Institute"
          value={organizationId}
          onChange={(event) => {
            setSelectedOrg(event.target.value);
            setParams({ organizationId: event.target.value, ...(activeTab !== "overview" ? { tab: activeTab } : {}) });
          }}
        >
          {available.map((org) => <option key={org.id} value={org.id}>{org.name}</option>)}
        </select>
      </label>

      <nav className="jobs-subnav" aria-label="Placement sections">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            className={`button ${activeTab === t.id ? "button-dark" : "button-outline"}`}
            onClick={() => setTab(t.id)}
          >
            {t.label}
          </button>
        ))}
      </nav>

      {notice && <p role="status" className="auth-notice">{notice}</p>}
      {error && <p role="alert" className="inline-error">{error}</p>}

      {activeTab === "overview" && (
        <>
          {overview.isLoading ? (
            <p role="status">Loading placement statistics…</p>
          ) : overview.isError ? (
            <p role="alert">Placement statistics could not be loaded. Confirm your institute role and retry.</p>
          ) : metrics ? (
            <section className="dashboard-recommendations" aria-label="Placement statistics">
              {[
                ["Companies", metrics.companies],
                ["Active vacancies", metrics.activeVacancies],
                ["Active drives", metrics.activeDrives],
                ["Applications", metrics.applications],
                ["Selected", metrics.selected],
                ["Placed", metrics.placed],
                ["Placement rate", `${metrics.placementRate}%`],
              ].map(([label, value]) => (
                <article className="dashboard-recommendation" key={String(label)}>
                  <small>{label}</small>
                  <b>{value}</b>
                </article>
              ))}
            </section>
          ) : null}
          <section className="jobs-card">
            <h2>Organization placement report</h2>
            {report.isLoading ? (
              <p role="status">Loading report…</p>
            ) : report.isError ? (
              <p role="alert">The placement report is unavailable for this role.</p>
            ) : (
              <p>{report.data?.data.eligibleStudents ?? 0} students have academic profiles, out of {report.data?.data.totalStudents ?? 0} active student memberships.</p>
            )}
            <div className="community-actions">
              <button type="button" className="button button-dark" onClick={() => setTab("vacancies")}>Create vacancy</button>
              <button type="button" className="button button-outline" onClick={() => setTab("drives")}>Manage drives</button>
            </div>
          </section>
        </>
      )}

      {activeTab === "companies" && (
        <section className="jobs-card">
          <h2>Partner companies</h2>
          <form key={editingCompanyId || "new-company"} className="jobs-form" onSubmit={(e) => void submitLinkCompany(e)}>
            <h3>{editingCompanyId ? "Edit company" : "Add partner company"}</h3>
            <label>Company name<input name="companyName" required minLength={1} maxLength={120} defaultValue={companies.data?.data.find((c) => c.id === editingCompanyId)?.companyName ?? ""} /></label>
            <div className="jobs-fields">
              <label>Industry<input name="industry" maxLength={100} defaultValue={companies.data?.data.find((c) => c.id === editingCompanyId)?.industry ?? ""} /></label>
              <label>Website<input name="website" type="url" maxLength={500} defaultValue={companies.data?.data.find((c) => c.id === editingCompanyId)?.website ?? ""} /></label>
              <label>Address<input name="address" maxLength={500} defaultValue={companies.data?.data.find((c) => c.id === editingCompanyId)?.address ?? ""} /></label>
              <label>Contact person<input name="contactName" maxLength={120} defaultValue={companies.data?.data.find((c) => c.id === editingCompanyId)?.contactName ?? ""} /></label>
              <label>Contact email<input name="contactEmail" type="email" maxLength={320} defaultValue={companies.data?.data.find((c) => c.id === editingCompanyId)?.contactEmail ?? ""} /></label>
              <label>Contact phone<input name="contactPhone" maxLength={40} defaultValue={companies.data?.data.find((c) => c.id === editingCompanyId)?.contactPhone ?? ""} /></label>
            </div>
            <label>Description<textarea name="description" rows={2} maxLength={5000} defaultValue={companies.data?.data.find((c) => c.id === editingCompanyId)?.description ?? ""} /></label>
            <label>Internal notes (never shown to students)<textarea name="internalNotes" rows={2} maxLength={4000} defaultValue={companies.data?.data.find((c) => c.id === editingCompanyId)?.internalNotes ?? ""} /></label>
            <div className="community-actions"><button className="button primary" disabled={createCompanyState.isLoading || updateCompanyState.isLoading}>{editingCompanyId ? "Save company" : "Add company"}</button>{editingCompanyId && <button className="button button-outline" type="button" onClick={() => setEditingCompanyId("")}>Cancel</button>}</div>
          </form>
          <label>Search companies<input value={companySearch} onChange={(event) => setCompanySearch(event.target.value)} placeholder="Name or industry" /></label>
          <div className="job-card-list">
            {(companies.data?.data ?? []).map((link) => (
              <article key={link.id} className="job-listing-card">
                <div>
                  <h3>{link.companyName || link.companyProfile?.displayName || "Partner company"}</h3>
                  <p className="muted">{link.industry || link.companyProfile?.industry} · {link.address || link.companyProfile?.headquarters}</p>
                  {link.website && <p><a href={link.website} target="_blank" rel="noreferrer">Company website</a></p>}
                  {link.description && <p>{link.description}</p>}
                  <small>HR: {link.contactName || "—"} ({link.contactEmail || "—"}) · Vacancies: {link._count.vacancies} · Drives: {link._count.drives}</small>
                </div>
                <button className="button button-outline" type="button" onClick={() => setEditingCompanyId(link.id)}>Edit</button>
              </article>
            ))}
          </div>
        </section>
      )}

      {activeTab === "vacancies" && (
        <section className="jobs-card">
          <h2>Placement vacancies</h2>
          <form className="jobs-form" onSubmit={(e) => void submitVacancy(e)}>
            <h3>Create placement vacancy</h3>
            <label>Company
              <select name="companyLinkId" required>
                <option value="">Select linked company</option>
                {(companies.data?.data ?? []).map((c) => <option key={c.id} value={c.id}>{c.companyName || c.companyProfile?.displayName}</option>)}
              </select>
            </label>
            <label>Job title<input name="title" required minLength={3} maxLength={160} /></label>
            <label>Description<textarea name="description" required minLength={20} maxLength={12000} rows={3} /></label>
            <div className="jobs-fields">
              <label>Work mode<select name="workMode"><option value="onsite">On-site</option><option value="hybrid">Hybrid</option><option value="remote">Remote</option></select></label>
              <label>Location<input name="location" maxLength={160} /></label>
              <label>Min percentage<input name="minimumPercentage" type="number" min="0" max="100" step="0.1" /></label>
              <label>Min CGPA<input name="minimumCgpa" type="number" min="0" max="10" step="0.1" /></label>
              <label>Max backlogs<input name="maximumBacklogs" type="number" min="0" /></label>
              <label>Graduation year<input name="graduationYear" type="number" min="1970" max="2200" /></label>
              <label>Deadline<input name="applicationDeadline" type="datetime-local" /></label>
            </div>
            <label>Required skills (comma-separated)<input name="skills" /></label>
            <button className="button primary" disabled={createVacancyState.isLoading}>Create draft vacancy</button>
          </form>
          <div className="job-card-list">
            {(vacancies.data?.data ?? []).map((v) => (
              <article key={v.id} className="job-listing-card">
                <div>
                  <h3>{v.title}</h3>
                  <p className="muted">{v.placementCompany?.companyName || v.placementCompany?.companyProfile?.displayName || "Partner"} · {v.workMode} · {v._count.applications} applicants</p>
                  <span className="job-status">{v.status}</span>
                </div>
                <div className="community-actions">
                  {v.status === "DRAFT" && <button type="button" className="button primary" onClick={() => void vacancyAction({ organizationId, listingId: v.id, action: "publish" }).unwrap().then(() => setNotice("Vacancy published.")).catch((e) => setError(errMsg(e)))}>Publish</button>}
                  {v.status === "PUBLISHED" && <button type="button" className="button secondary" onClick={() => void vacancyAction({ organizationId, listingId: v.id, action: "close" }).unwrap().then(() => setNotice("Vacancy closed.")).catch((e) => setError(errMsg(e)))}>Close</button>}
                </div>
              </article>
            ))}
          </div>
        </section>
      )}

      {activeTab === "drives" && (
        <section className="jobs-card">
          <h2>Placement drives</h2>
          <form className="jobs-form" onSubmit={(e) => void submitDrive(e)}>
            <h3>Create placement drive</h3>
            <label>Company
              <select name="companyLinkId" required>
                <option value="">Select linked company</option>
                {(companies.data?.data ?? []).map((c) => <option key={c.id} value={c.id}>{c.companyName || c.companyProfile?.displayName}</option>)}
              </select>
            </label>
            <label>Drive name<input name="name" required minLength={2} maxLength={160} /></label>
            <label>Linked vacancy (optional)
              <select name="vacancyId">
                <option value="">None</option>
                {(vacancies.data?.data ?? []).map((v) => <option key={v.id} value={v.id}>{v.title}</option>)}
              </select>
            </label>
            <div className="jobs-fields">
              <label>Starts at<input name="startsAt" type="datetime-local" /></label>
              <label>Location / Auditorium<input name="location" maxLength={240} /></label>
            </div>
            <fieldset>
              <legend>Selection rounds</legend>
              {(["SCREENING", "APTITUDE", "TECHNICAL", "HR", "FINAL"] as const).map((r) => (
                <label key={r}><input type="checkbox" name="roundTypes" value={r} defaultChecked={r === "TECHNICAL" || r === "HR"} />{r}</label>
              ))}
            </fieldset>
            <button className="button primary" disabled={createDriveState.isLoading}>Create drive</button>
          </form>
          <div className="job-card-list">
            {(drives.data?.data ?? []).map((d) => (
              <article key={d.id} className="job-listing-card">
                <div>
                  <h3>{d.name}</h3>
                  <p className="muted">{d.company.companyName || d.company.companyProfile?.displayName || "Partner"} · {d.rounds.map((r) => r.type).join(" → ") || "Standard"} · {d._count.applications} applications</p>
                  <span className="job-status">{d.status}</span>
                </div>
                <div className="community-actions">
                  {d.status === "OPEN" && <button type="button" className="button secondary" onClick={() => void updateDriveStatus({ organizationId, driveId: d.id, status: "IN_PROGRESS" })}>Start drive</button>}
                  {d.status === "IN_PROGRESS" && <button type="button" className="button primary" onClick={() => void updateDriveStatus({ organizationId, driveId: d.id, status: "COMPLETED" })}>Mark completed</button>}
                </div>
              </article>
            ))}
          </div>
        </section>
      )}

      {activeTab === "students" && (
        <section className="jobs-card">
          <h2>Institute students & academic profiles</h2>
          {students.isLoading ? <p>Loading students…</p> : (
            <div className="job-card-list">
              {(students.data?.data ?? []).map((s) => (
                <article key={s.studentId} className="job-listing-card">
                  <div>
                    <h3>{s.displayName} ({s.email})</h3>
                    {s.academicProfile ? (
                      <small>Class of {s.academicProfile.graduationYear} · CGPA {s.academicProfile.cgpa ?? "—"} · {s.academicProfile.percentage ?? "—"}% · Backlogs: {s.academicProfile.activeBacklogs}</small>
                    ) : (
                      <small className="muted">Academic profile not yet submitted</small>
                    )}
                  </div>
                </article>
              ))}
            </div>
          )}
        </section>
      )}

      {activeTab === "applications" && (
        <section className="jobs-card">
          <h2>Placement applications & outcomes</h2>
          {applications.isLoading ? <p>Loading applications…</p> : (
            <div className="job-card-list">
              {(applications.data?.data ?? []).map((app) => (
                <article key={app.id} className="job-listing-card">
                  <div>
                    <h3>{app.candidate.displayName} — {app.listing.title}</h3>
                    <p className="muted">{app.listing.placementCompany?.companyName || app.listing.placementCompany?.companyProfile?.displayName || "Partner"} · Status: <strong>{app.status}</strong>{app.placementOutcome ? ` · Outcome: ${app.placementOutcome.status}` : ""}</p>
                    <div className="community-actions">
                      {app.status === "SUBMITTED" && <button type="button" className="button secondary" onClick={() => void updateAppStatus({ organizationId, applicationId: app.id, status: "UNDER_REVIEW", version: app.version })}>Review</button>}
                      {app.status === "UNDER_REVIEW" && <button type="button" className="button primary" onClick={() => void updateAppStatus({ organizationId, applicationId: app.id, status: "SHORTLISTED", version: app.version })}>Shortlist</button>}
                      {["SUBMITTED", "UNDER_REVIEW", "SHORTLISTED", "INTERVIEW"].includes(app.status) && <button type="button" className="button secondary" onClick={() => void updateAppStatus({ organizationId, applicationId: app.id, status: "REJECTED", version: app.version })}>Reject</button>}
                      <button type="button" className="button primary" onClick={() => void recordOutcome({ organizationId, applicationId: app.id, body: { status: "PLACED", studentVisible: true } }).unwrap().then(() => setNotice("Placement outcome recorded.")).catch((e) => setError(errMsg(e)))}>Mark placed</button>
                    </div>
                  </div>
                </article>
              ))}
            </div>
          )}
        </section>
      )}

      {activeTab === "interviews" && (
        <section className="jobs-card">
          <h2>Interview schedules</h2>
          <form className="jobs-form" onSubmit={(e) => void submitInterview(e)}>
            <h3>Schedule interview</h3>
            <label>Shortlisted / interview candidate
              <select name="applicationId" required>
                <option value="">Select candidate</option>
                {(applications.data?.data ?? [])
                  .filter((a) => ["SHORTLISTED", "INTERVIEW"].includes(a.status))
                  .map((a) => <option key={a.id} value={a.id}>{a.candidate.displayName} — {a.listing.title}</option>)}
              </select>
            </label>
            <div className="jobs-fields">
              <label>Title<input name="title" required maxLength={160} placeholder="Technical Round 1" /></label>
              <label>Type<select name="type"><option value="video">Video</option><option value="technical">Technical</option><option value="onsite">On-site</option><option value="hr">HR</option></select></label>
              <label>Date & time<input name="startsAt" type="datetime-local" required /></label>
              <label>Duration (min)<input name="durationMinutes" type="number" min="15" max="480" defaultValue={45} /></label>
            </div>
            <label>Location / Meeting link<input name="location" maxLength={500} /></label>
            <label>Candidate instructions<textarea name="candidateInstructions" rows={2} maxLength={2000} /></label>
            <button className="button primary" disabled={scheduleState.isLoading}>Schedule interview</button>
          </form>
          <div className="job-card-list">
            {(interviews.data?.data ?? []).map((meeting) => (
              <article key={meeting.id} className="job-listing-card">
                <div>
                  <h3>{meeting.title} — {meeting.application.candidate.displayName}</h3>
                  <p className="muted">{meeting.application.listing.title} · {new Date(meeting.startsAt).toLocaleString()} · {meeting.status}</p>
                  {meeting.status === "SCHEDULED" && (
                    <div className="community-actions">
                      <button type="button" className="button secondary" onClick={() => void updateInterview({ organizationId, interviewId: meeting.id, body: { status: "COMPLETED" } })}>Mark completed</button>
                      <button type="button" className="button secondary" onClick={() => void updateInterview({ organizationId, interviewId: meeting.id, body: { status: "CANCELLED" } })}>Cancel</button>
                    </div>
                  )}
                </div>
              </article>
            ))}
          </div>
        </section>
      )}

      {activeTab === "reports" && (
        <section className="jobs-card">
          <h2>Placement outcomes & package report</h2>
          {report.isLoading ? <p>Loading report…</p> : report.data && (
            <div className="dashboard-recommendations">
              <article className="dashboard-recommendation"><small>Total students</small><b>{report.data.data.totalStudents}</b></article>
              <article className="dashboard-recommendation"><small>With academic profile</small><b>{report.data.data.eligibleStudents}</b></article>
              <article className="dashboard-recommendation"><small>Applications</small><b>{report.data.data.applications}</b></article>
              <article className="dashboard-recommendation"><small>Shortlisted</small><b>{report.data.data.shortlisted}</b></article>
              <article className="dashboard-recommendation"><small>Interviewed</small><b>{report.data.data.interviewed}</b></article>
              <article className="dashboard-recommendation"><small>Selected</small><b>{report.data.data.selected}</b></article>
              <article className="dashboard-recommendation"><small>Placed</small><b>{report.data.data.placed}</b></article>
              <article className="dashboard-recommendation"><small>Placement rate</small><b>{report.data.data.placementRate}%</b></article>
              <article className="dashboard-recommendation"><small>Avg CTC (INR)</small><b>₹{Math.round(report.data.data.packageStats.avgPaise / 100).toLocaleString("en-IN")}</b></article>
            </div>
          )}
        </section>
      )}
    </main>
  );
}

export function StudentPlacementPage() {
  const query = useMyOrganizationsQuery();
  const institutions = institutionOrganizations(query.data).filter((org) => org.roles.includes("STUDENT"));
  const [selected, setSelected] = useState("");
  const organizationId = selected || institutions[0]?.id || "";
  const opportunities = usePlacementOpportunitiesQuery(organizationId, { skip: !organizationId });
  const applications = usePlacementApplicationsQuery(organizationId, { skip: !organizationId });
  const [saveProfile, profileState] = useSavePlacementProfileMutation();
  const [apply, applyState] = useApplyToJobMutation();
  const [message, setMessage] = useState("");
  const options = useMemo(() => institutions, [institutions]);

  async function submitProfile(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    try {
      await saveProfile({
        organizationId,
        body: {
          graduationYear: Number(form.get("graduationYear")),
          percentage: Number(form.get("percentage")),
          cgpa: Number(form.get("cgpa")),
          activeBacklogs: Number(form.get("activeBacklogs")),
          skills: String(form.get("skills")).split(",").map((item) => item.trim()).filter(Boolean),
          experienceYears: Number(form.get("experienceYears")),
        },
      }).unwrap();
      setMessage("Academic placement profile saved.");
    } catch {
      setMessage("Profile could not be saved. Check the values and try again.");
    }
  }

  return (
    <main className="jobs-page">
      <header className="page-heading">
        <div>
          <span className="eyebrow">STUDENT SERVICES</span>
          <h1>Institute placements</h1>
          <p className="muted">Check institute opportunities, eligibility, and your application history.</p>
        </div>
      </header>
      {query.isLoading ? (
        <p role="status">Loading institute memberships…</p>
      ) : query.isError ? (
        <p role="alert">Institute memberships could not be loaded. <button onClick={() => void query.refetch()}>Retry</button></p>
      ) : !options.length ? (
        <section className="jobs-card">
          <h2>No institute placement access</h2>
          <p>Join an institute as a student to view placement opportunities.</p>
        </section>
      ) : (
        <>
          <label className="jobs-org-picker">
            Institute
            <select value={organizationId} onChange={(event) => setSelected(event.target.value)}>
              {options.map((org) => <option key={org.id} value={org.id}>{org.name}</option>)}
            </select>
          </label>
          <section className="jobs-card">
            <h2>Academic profile</h2>
            <form className="jobs-form" onSubmit={(event) => void submitProfile(event)}>
              <div className="jobs-fields">
                <label>Graduation year<input name="graduationYear" type="number" min="1970" max="2200" required /></label>
                <label>Percentage<input name="percentage" type="number" min="0" max="100" step="0.01" required /></label>
                <label>CGPA<input name="cgpa" type="number" min="0" max="10" step="0.01" required /></label>
                <label>Active backlogs<input name="activeBacklogs" type="number" min="0" required /></label>
                <label>Experience years<input name="experienceYears" type="number" min="0" required /></label>
              </div>
              <label>Skills, comma separated<input name="skills" maxLength={2000} /></label>
              <button className="button primary" disabled={profileState.isLoading}>{profileState.isLoading ? "Saving…" : "Save academic profile"}</button>
              {message && <p role="status">{message}</p>}
            </form>
          </section>
          <section className="jobs-card">
            <h2>Placement opportunities</h2>
            {opportunities.isLoading ? (
              <p role="status">Loading opportunities…</p>
            ) : opportunities.isError ? (
              <p role="alert">Opportunities are unavailable. Check your student membership and retry.</p>
            ) : opportunities.data?.data.length ? (
              opportunities.data.data.map((item) => (
                <article className="job-listing-card" key={item.id}>
                  <div>
                    <h3>{item.title}</h3>
                    <p>{item.company?.displayName ?? "Institute partner"} · {item.location} · {item.workMode}</p>
                    <p>{item.eligible ? "Eligible to apply" : "Not currently eligible"}</p>
                    {item.eligibilityReasons.map((reason) => <small key={reason}>{reason} </small>)}
                  </div>
                  {item.application ? (
                    <span className="job-status">{item.application.status.replaceAll("_", " ")}</span>
                  ) : (
                    <button
                      className="button secondary"
                      disabled={!item.eligible || applyState.isLoading}
                      onClick={async () => {
                        try {
                          await apply({ jobId: item.id, coverLetter: "", answers: [] }).unwrap();
                          setMessage("Application submitted.");
                          void applications.refetch();
                          void opportunities.refetch();
                        } catch {
                          setMessage("Application failed. The vacancy may have closed or eligibility may have changed.");
                        }
                      }}
                    >
                      Apply
                    </button>
                  )}
                </article>
              ))
            ) : (
              <p className="muted">No published placement vacancies are available.</p>
            )}
            {message && <p role="status">{message}</p>}
          </section>
          <section className="jobs-card">
            <h2>My placement applications</h2>
            {applications.isLoading ? (
              <p role="status">Loading applications…</p>
            ) : applications.isError ? (
              <p role="alert">Application history could not be loaded.</p>
            ) : applications.data?.data.length ? (
              applications.data.data.map((application) => (
                <article className="job-listing-card" key={application.id}>
                  <div>
                    <h3>{application.listing.title}</h3>
                    <p>Status: {application.status.replaceAll("_", " ")}</p>
                    {application.interviews.map((interview) => (
                      <p key={interview.id}>{interview.title}: {new Date(interview.startsAt).toLocaleString()}</p>
                    ))}
                    {application.placementOutcome && <p>Result: {application.placementOutcome.status}</p>}
                  </div>
                </article>
              ))
            ) : (
              <p className="muted">You have not applied to a placement vacancy yet.</p>
            )}
          </section>
        </>
      )}
    </main>
  );
}
