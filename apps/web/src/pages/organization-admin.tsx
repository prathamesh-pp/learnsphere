import { useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { ASSIGNABLE_ORGANIZATION_ROLES, type OrganizationRole } from "@lms/shared";
import {
  useInviteOrganizationMemberMutation,
  useAssignBatchCourseMutation,
  useAssignBatchMemberMutation,
  useCreateOrganizationBatchMutation,
  useManagedCoursesQuery,
  useMyOrganizationsQuery,
  useOrganizationDetailQuery,
  useOrganizationMembersQuery,
  useOrganizationBatchesQuery,
  useOrganizationSubscriptionQuery,
  usePlacementOverviewQuery,
  usePlacementReportQuery,
  useRemoveOrganizationMemberMutation,
  useUpdateOrganizationMemberRolesMutation,
  useUpdateOrganizationMutation,
} from "../services/api";

type OrgTab = "overview" | "members" | "invite" | "courses" | "batches" | "placements" | "subscription" | "settings";

function apiErr(err: unknown): string {
  if (typeof err === "object" && err && "data" in err) {
    return (err as { data?: { error?: { message?: string } } }).data?.error?.message ?? "Request could not be completed.";
  }
  return "Request could not be completed.";
}

export function OrganizationAdminPage() {
  const [params, setParams] = useSearchParams();
  const orgsQuery = useMyOrganizationsQuery();
  const adminOrgs = (orgsQuery.data?.data.organizations ?? []).filter((o) =>
    o.kind !== "company" && o.roles.includes("ORGANIZATION_ADMIN"),
  );
  const selectedOrgId = params.get("organizationId") || adminOrgs[0]?.id || "";
  const organizationKind = adminOrgs.find((org) => org.id === selectedOrgId)?.kind;
  const assignableRoles = ASSIGNABLE_ORGANIZATION_ROLES.filter((role) => role !== "PLACEMENT_COORDINATOR" || organizationKind === "institution");
  const activeTab = (params.get("tab") as OrgTab) || "overview";

  const detail = useOrganizationDetailQuery(selectedOrgId, { skip: !selectedOrgId });
  const members = useOrganizationMembersQuery(selectedOrgId, { skip: !selectedOrgId });
  const batches = useOrganizationBatchesQuery(selectedOrgId, { skip: !selectedOrgId || organizationKind === "company" });
  const placementOverview = usePlacementOverviewQuery(selectedOrgId, {
    skip: !selectedOrgId || organizationKind === "company" || activeTab !== "placements",
  });
  const placementReport = usePlacementReportQuery(selectedOrgId, {
    skip: !selectedOrgId || organizationKind === "company" || activeTab !== "placements",
  });
  const subscription = useOrganizationSubscriptionQuery(selectedOrgId, { skip: !selectedOrgId || activeTab !== "subscription" });
  const courses = useManagedCoursesQuery({ limit: 50 }, { skip: !selectedOrgId });

  const [updateOrg, updateOrgState] = useUpdateOrganizationMutation();
  const [inviteMember, inviteState] = useInviteOrganizationMemberMutation();
  const [updateRoles] = useUpdateOrganizationMemberRolesMutation();
  const [removeMember] = useRemoveOrganizationMemberMutation();
  const [createBatch, createBatchState] = useCreateOrganizationBatchMutation();
  const [assignBatchCourse] = useAssignBatchCourseMutation();
  const [assignBatchMember] = useAssignBatchMemberMutation();

  const [notice, setNotice] = useState("");
  const [roleDrafts, setRoleDrafts] = useState<Record<string, OrganizationRole>>({});

  if (orgsQuery.isLoading) {
    return <main className="onboarding-page"><p>Loading organization workspace…</p></main>;
  }
  if (!adminOrgs.length) {
    return (
      <main className="onboarding-page">
        <section className="onboarding-panel">
          <h1>No organization admin workspace</h1>
          <p>You do not currently hold an Organization Admin role.</p>
          <Link className="button button-dark" to="/dashboard?workspace=student">Back to dashboard</Link>
        </section>
      </main>
    );
  }

  const orgCourses = (courses.data?.data.items ?? []).filter((c) => c.tenantId === selectedOrgId);
  const publishedCourses = orgCourses.filter((c) => c.status === "published").length;
  const memberItems = members.data?.data.items ?? [];

  function setTab(tab: OrgTab) {
    setNotice("");
    setParams({ organizationId: selectedOrgId, ...(tab !== "overview" ? { tab } : {}) });
  }

  async function handleSaveSettings(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setNotice("");
    const form = new FormData(event.currentTarget);
    try {
      await updateOrg({ organizationId: selectedOrgId, name: String(form.get("name")) }).unwrap();
      setNotice("Organization profile updated.");
    } catch (err) {
      setNotice(apiErr(err));
    }
  }

  async function handleInvite(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setNotice("");
    const form = new FormData(event.currentTarget);
    try {
      await inviteMember({
        organizationId: selectedOrgId,
        email: String(form.get("email")),
        roles: [String(form.get("role")) as OrganizationRole],
      }).unwrap();
      setNotice("Organization invitation created.");
      event.currentTarget.reset();
    } catch (err) {
      setNotice(apiErr(err));
    }
  }

  async function handleCreateBatch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    try {
      await createBatch({ organizationId: selectedOrgId, name: String(form.get("name")), code: String(form.get("code")), description: String(form.get("description") ?? "") }).unwrap();
      setNotice("Batch created.");
      event.currentTarget.reset();
    } catch (err) { setNotice(apiErr(err)); }
  }

  async function handleAssignCourse(event: FormEvent<HTMLFormElement>, batchId: string) {
    event.preventDefault();
    const courseId = String(new FormData(event.currentTarget).get("courseId") ?? "");
    if (!courseId) return;
    try { await assignBatchCourse({ organizationId: selectedOrgId, batchId, courseId }).unwrap(); setNotice("Course assigned to batch."); }
    catch (err) { setNotice(apiErr(err)); }
  }

  async function handleAssignBatchMember(event: FormEvent<HTMLFormElement>, batchId: string) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const [userId, role] = String(form.get("assignment") ?? "").split("|");
    if (!userId || (role !== "STUDENT" && role !== "INSTRUCTOR")) return;
    try {
      await assignBatchMember({ organizationId: selectedOrgId, batchId, userId, role }).unwrap();
      setNotice("Member assigned to batch.");
    } catch (err) { setNotice(apiErr(err)); }
  }

  return (
    <main className="onboarding-page">
      <header>
        <span className="eyebrow">ORGANIZATION ADMINISTRATION</span>
        <h1>{detail.data?.data.organization.name ?? "Organization Workspace"}</h1>
        <p>Manage your organization profile, members, role assignments, invitations, and courses.</p>
      </header>

      {adminOrgs.length > 1 && (
        <label className="jobs-org-picker">
          Organization
          <select
            value={selectedOrgId}
            onChange={(e) => setParams({ organizationId: e.target.value, ...(activeTab !== "overview" ? { tab: activeTab } : {}) })}
          >
            {adminOrgs.map((o) => <option key={o.id} value={o.id}>{o.name} ({o.kind})</option>)}
          </select>
        </label>
      )}

      <nav className="jobs-subnav" aria-label="Organization sections">
        {(
          [
            ["overview", "Overview"],
            ["members", "Members & Roles"],
            ["invite", "Invite Members"],
            ["courses", "Courses"],
            ...(organizationKind === "company" ? [] : [["batches", "Batches"] as const, ["placements", "Placements"] as const]),
            ["subscription", "Plan & Usage"],
            ["settings", "Settings"],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            className={`button ${activeTab === id ? "button-dark" : "button-outline"}`}
            onClick={() => setTab(id)}
          >
            {label}
          </button>
        ))}
      </nav>

      {notice && <p role="status" className="auth-notice">{notice}</p>}

      {activeTab === "overview" && (
        <section className="onboarding-panel">
          <h2>Organization overview</h2>
          <div className="account-type-grid">
            <div className="onboarding-status"><strong>{memberItems.length}</strong><span>Active members</span></div>
            <div className="onboarding-status"><strong>{orgCourses.length}</strong><span>Organization courses</span></div>
            <div className="onboarding-status"><strong>{publishedCourses}</strong><span>Published courses</span></div>
            <div className="onboarding-status"><strong>{detail.data?.data.organization.kind ?? "—"}</strong><span>Organization kind</span></div>
          </div>
          <div className="community-actions">
            <button type="button" className="button button-dark" onClick={() => setTab("invite")}>Invite member</button>
            <Link className="button button-outline" to="/teach/courses/new">Create course</Link>
          </div>
        </section>
      )}

      {activeTab === "members" && (
        <section className="onboarding-panel">
          <h2>Organization members</h2>
          {members.isLoading ? <p>Loading members…</p> : members.isError ? <p role="alert">{apiErr(members.error)}</p> : (
            <div className="onboarding-status-list">
              {memberItems.map((m) => (
                <article key={m.id} className="onboarding-status">
                  <div>
                    <strong>User {m.userId}</strong>
                    <span className="job-status">{m.roles.join(", ")}</span>
                  </div>
                  <small>Joined {new Date(m.joinedAt).toLocaleDateString()}</small>
                  <div className="community-actions">
                    <select
                      aria-label={`Assign role for ${m.userId}`}
                      value={roleDrafts[m.userId] ?? m.roles[0] ?? "STUDENT"}
                      onChange={(e) => setRoleDrafts((prev) => ({ ...prev, [m.userId]: e.target.value as OrganizationRole }))}
                    >
                      {assignableRoles.map((r) => <option key={r} value={r}>{r}</option>)}
                    </select>
                    <button
                      type="button"
                      className="button button-outline"
                      onClick={() =>
                        void updateRoles({
                          organizationId: selectedOrgId,
                          userId: m.userId,
                          roles: [roleDrafts[m.userId] ?? m.roles[0] ?? "STUDENT"],
                        })
                          .unwrap()
                          .then(() => setNotice("Member role updated."))
                          .catch((e) => setNotice(apiErr(e)))
                      }
                    >
                      Update role
                    </button>
                    <button
                      type="button"
                      className="button button-outline"
                      onClick={() =>
                        void removeMember({ organizationId: selectedOrgId, userId: m.userId })
                          .unwrap()
                          .then(() => setNotice("Member removed."))
                          .catch((e) => setNotice(apiErr(e)))
                      }
                    >
                      Remove
                    </button>
                  </div>
                </article>
              ))}
            </div>
          )}
        </section>
      )}

      {activeTab === "invite" && (
        <section className="onboarding-panel">
          <h2>Invite member to organization</h2>
          <form className="auth-form" onSubmit={(e) => void handleInvite(e)}>
            <label>Recipient email<input name="email" type="email" required /></label>
            <label>Assigned role
              <select name="role" defaultValue="INSTRUCTOR">
                {assignableRoles.map((r) => <option key={r} value={r}>{r}</option>)}
              </select>
            </label>
            <button className="button button-dark" disabled={inviteState.isLoading}>
              {inviteState.isLoading ? "Sending…" : "Create invitation"}
            </button>
          </form>
        </section>
      )}

      {activeTab === "courses" && (
        <section className="onboarding-panel">
          <div className="page-title-row">
            <h2>Organization courses</h2>
            <Link className="button button-dark" to="/teach/courses/new">Create course</Link>
          </div>
          {orgCourses.length ? (
            <div className="onboarding-status-list">
              {orgCourses.map((c) => (
                <Link key={c.id} className="onboarding-status" to={`/teach/courses/${c.id}`}>
                  <div><strong>{c.title}</strong><span className="job-status">{c.status}</span></div>
                  <small>{c.category} · {c.difficulty}</small>
                </Link>
              ))}
            </div>
          ) : (
            <p className="muted">No courses created for this organization yet.</p>
          )}
        </section>
      )}

      {activeTab === "batches" && organizationKind !== "company" && (
        <section className="onboarding-panel">
          <h2>Organization batches</h2>
          <p>Create institute cohorts, assign organization courses, and add current students or instructors to each batch.</p>
          <form className="auth-form" onSubmit={(event) => void handleCreateBatch(event)}>
            <label>Batch name<input name="name" required maxLength={120} /></label>
            <label>Batch code<input name="code" required minLength={2} maxLength={40} pattern="[A-Za-z0-9][A-Za-z0-9_-]*" /></label>
            <label>Description<textarea name="description" maxLength={1000} rows={3} /></label>
            <button className="button button-dark" disabled={createBatchState.isLoading}>{createBatchState.isLoading ? "Creating…" : "Create batch"}</button>
          </form>
          {batches.isLoading ? <p>Loading batches…</p> : batches.isError ? <p role="alert">Batches could not be loaded. <button onClick={() => void batches.refetch()}>Retry</button></p> : batches.data?.data.length ? <div className="onboarding-status-list">
            {batches.data.data.map((batch) => {
              const availableCourses = orgCourses.filter((course) => !batch.courses.some((assigned) => assigned.course.id === course.id));
              const eligibleMembers: { userId: string; batchRole: "STUDENT" | "INSTRUCTOR" }[] = [];
              for (const member of memberItems) {
                if (member.roles.includes("STUDENT")) eligibleMembers.push({ userId: member.userId, batchRole: "STUDENT" });
                if (member.roles.includes("INSTRUCTOR")) eligibleMembers.push({ userId: member.userId, batchRole: "INSTRUCTOR" });
              }
              return <article className="onboarding-status" key={batch.id}>
                <div><strong>{batch.name}</strong><span className="job-status">{batch.code} · {batch.status}</span><small>{batch.description}</small></div>
                <p>Courses: {batch.courses.length ? batch.courses.map((item) => item.course.title).join(", ") : "None assigned"}</p>
                <p>Members: {batch.memberships.length ? batch.memberships.map((item) => `${item.user.displayName} (${item.role.toLowerCase()})`).join(", ") : "None assigned"}</p>
                {availableCourses.length > 0 && <form className="auth-form" onSubmit={(event) => void handleAssignCourse(event, batch.id)}><label>Assign course<select name="courseId">{availableCourses.map((course) => <option key={course.id} value={course.id}>{course.title}</option>)}</select></label><button className="button button-outline">Assign course</button></form>}
                {eligibleMembers.length > 0 && <form className="auth-form" onSubmit={(event) => void handleAssignBatchMember(event, batch.id)}><label>Assign student or instructor<select name="assignment">{eligibleMembers.map((member) => <option key={`${member.userId}:${member.batchRole}`} value={`${member.userId}|${member.batchRole}`}>{member.userId} · {member.batchRole.toLowerCase()}</option>)}</select></label><button className="button button-outline">Assign member</button></form>}
              </article>;
            })}
          </div> : <p className="muted">No batches yet.</p>}
        </section>
      )}

      {activeTab === "placements" && organizationKind !== "company" && (
        <section className="onboarding-panel">
          <div className="page-title-row">
            <h2>Institute placements</h2>
            <Link className="button button-dark" to={`/placement?organizationId=${selectedOrgId}`}>
              Open Placement Dashboard
            </Link>
          </div>
          <p>Monitor organization placement outcomes, company drives, and assigned Placement Coordinators.</p>
          {placementOverview.isLoading || placementReport.isLoading ? (
            <p>Loading placement summary…</p>
          ) : placementOverview.isError ? (
            <p role="alert">{apiErr(placementOverview.error)}</p>
          ) : (
            <div className="account-type-grid">
              <div className="onboarding-status">
                <strong>{placementOverview.data?.data.companies ?? 0}</strong>
                <span>Linked companies</span>
              </div>
              <div className="onboarding-status">
                <strong>{placementOverview.data?.data.activeVacancies ?? 0}</strong>
                <span>Open vacancies</span>
              </div>
              <div className="onboarding-status">
                <strong>{placementOverview.data?.data.activeDrives ?? 0}</strong>
                <span>Active drives</span>
              </div>
              <div className="onboarding-status">
                <strong>{placementReport.data?.data.placed ?? placementOverview.data?.data.placed ?? 0}</strong>
                <span>Students placed</span>
              </div>
              <div className="onboarding-status">
                <strong>{placementReport.data?.data.placementRate ?? 0}%</strong>
                <span>Placement rate</span>
              </div>
            </div>
          )}
          <div className="onboarding-status-list">
            <h3>Assigned Placement Coordinators</h3>
            {memberItems.filter((m) => m.roles.includes("PLACEMENT_COORDINATOR")).length ? (
              memberItems
                .filter((m) => m.roles.includes("PLACEMENT_COORDINATOR"))
                .map((m) => (
                  <article key={m.id} className="onboarding-status">
                    <div>
                      <strong>User {m.userId}</strong>
                      <span className="job-status">{m.roles.join(", ")}</span>
                    </div>
                    <small>Joined {new Date(m.joinedAt).toLocaleDateString()}</small>
                  </article>
                ))
            ) : (
              <p className="muted">
                No Placement Coordinators assigned yet.{" "}
                <button type="button" className="button button-outline" onClick={() => setTab("invite")}>
                  Invite coordinator
                </button>
              </p>
            )}
          </div>
        </section>
      )}

      {activeTab === "subscription" && (
        <section className="onboarding-panel">
          <h2>Plan & usage</h2>
          {subscription.isLoading ? <p role="status">Loading subscription details…</p> : subscription.isError ? <p role="alert">{apiErr(subscription.error)}</p> : subscription.data && (
            <>
              {subscription.data.data.subscription ? <><h3>{subscription.data.data.subscription.plan.name} · {subscription.data.data.subscription.status}</h3><p>{subscription.data.data.subscription.plan.description || "Your organization's current subscription."}</p><p>Since {new Date(subscription.data.data.subscription.startsAt).toLocaleDateString()}{subscription.data.data.subscription.endsAt ? ` · Ends ${new Date(subscription.data.data.subscription.endsAt).toLocaleDateString()}` : " · No end date"}</p><div className="account-type-grid">{([ ["Students", subscription.data.data.usage.students, subscription.data.data.subscription.plan.studentLimit], ["Instructors", subscription.data.data.usage.instructors, subscription.data.data.subscription.plan.instructorLimit], ["Courses", subscription.data.data.usage.courses, subscription.data.data.subscription.plan.courseLimit], ["Storage bytes", subscription.data.data.usage.storageBytes, subscription.data.data.subscription.plan.storageLimitBytes == null ? null : Number(subscription.data.data.subscription.plan.storageLimitBytes)] ] as const).map(([label, used, limit]) => <article className="onboarding-status" key={label}><strong>{used}{limit == null ? " / ∞" : ` / ${limit}`}</strong><span>{label}</span>{limit != null && <progress aria-label={`${label} usage`} max={Math.max(limit, 1)} value={Math.min(used, limit)}/>}</article>)}</div><h3>Included features</h3><p>{subscription.data.data.subscription.plan.features.length ? subscription.data.data.subscription.plan.features.join(" · ") : "No feature list provided."}</p></> : <p>No plan is assigned. Existing organization access remains available; contact support to ask about plans.</p>}
            </>
          )}
        </section>
      )}

      {activeTab === "settings" && (
        <section className="onboarding-panel">
          <h2>Organization settings</h2>
          <form className="auth-form" onSubmit={(e) => void handleSaveSettings(e)}>
            <label>Organization name
              <input name="name" required minLength={2} maxLength={120} defaultValue={detail.data?.data.organization.name ?? ""} />
            </label>
            <button className="button button-dark" disabled={updateOrgState.isLoading}>
              {updateOrgState.isLoading ? "Saving…" : "Save changes"}
            </button>
          </form>
        </section>
      )}
    </main>
  );
}
