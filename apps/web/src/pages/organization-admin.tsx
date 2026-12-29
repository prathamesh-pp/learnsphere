import { useRef, useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { ASSIGNABLE_ORGANIZATION_ROLES, type OrganizationRole } from "@lms/shared";
import { Dialog } from "../components/Dialog";
import {
  useInviteOrganizationMemberMutation,
  useMfaStatusQuery,
  useReauthenticateMfaMutation,
  useAssignBatchCourseMutation,
  useAssignBatchMemberMutation,
  useCreateOrganizationBatchMutation,
  useManagedCoursesQuery,
  useMyOrganizationsQuery,
  useOrganizationDetailQuery,
  useOrganizationInvitationsQuery,
  useOrganizationMembersQuery,
  useOrganizationBatchesQuery,
  useOrganizationSubscriptionQuery,
  usePlacementOverviewQuery,
  usePlacementReportQuery,
  useRemoveOrganizationMemberMutation,
  useRevokeOrganizationInvitationMutation,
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

function apiCode(err: unknown): string | undefined {
  if (typeof err === "object" && err && "data" in err) return (err as { data?: { error?: { code?: string } } }).data?.error?.code;
  return undefined;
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
  const invitations = useOrganizationInvitationsQuery(selectedOrgId, { skip: !selectedOrgId });
  const batches = useOrganizationBatchesQuery(selectedOrgId, { skip: !selectedOrgId || organizationKind === "company" });
  const placementOverview = usePlacementOverviewQuery(selectedOrgId, {
    skip: !selectedOrgId || organizationKind === "company" || activeTab !== "placements",
  });
  const placementReport = usePlacementReportQuery(selectedOrgId, {
    skip: !selectedOrgId || organizationKind === "company" || activeTab !== "placements",
  });
  const subscription = useOrganizationSubscriptionQuery(selectedOrgId, { skip: !selectedOrgId || activeTab !== "subscription" });
  const courses = useManagedCoursesQuery({ limit: 50 }, { skip: !selectedOrgId });
  const mfaStatus = useMfaStatusQuery();

  const [updateOrg, updateOrgState] = useUpdateOrganizationMutation();
  const [inviteMember, inviteState] = useInviteOrganizationMemberMutation();
  const [reauthenticateMfa, reauthenticateState] = useReauthenticateMfaMutation();
  const [updateRoles] = useUpdateOrganizationMemberRolesMutation();
  const [removeMember] = useRemoveOrganizationMemberMutation();
  const [revokeInvitation] = useRevokeOrganizationInvitationMutation();
  const [createBatch, createBatchState] = useCreateOrganizationBatchMutation();
  const [assignBatchCourse] = useAssignBatchCourseMutation();
  const [assignBatchMember] = useAssignBatchMemberMutation();

  const [notice, setNotice] = useState("");
  const [inviteLink, setInviteLink] = useState("");
  const [pendingInvite, setPendingInvite] = useState<{ email: string; roles: OrganizationRole[] } | null>(null);
  const [mfaPromptOpen, setMfaPromptOpen] = useState(false);
  const [mfaCode, setMfaCode] = useState("");
  const [mfaError, setMfaError] = useState("");
  const [useRecoveryCode, setUseRecoveryCode] = useState(false);
  const inviteFormRef = useRef<HTMLFormElement>(null);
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
    setInviteLink("");
    setMfaError("");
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
    setInviteLink("");
    const form = new FormData(event.currentTarget);
    const invitation = { email: String(form.get("email")), roles: [String(form.get("role")) as OrganizationRole] };
    try {
      const response = await inviteMember({ organizationId: selectedOrgId, ...invitation }).unwrap();
      finishInvitation(response.data);
    } catch (err) {
      if (apiCode(err) === "MFA_REQUIRED") {
        setPendingInvite(invitation);
        setMfaPromptOpen(true);
        setMfaError("");
        setMfaCode("");
        setNotice("Recent MFA verification is required before this invitation can be created. Verify your account to continue; the entered email and role are saved in this form.");
        void mfaStatus.refetch();
      } else setNotice(apiErr(err));
    }
  }

  function finishInvitation(invitation: { email: string; roles: OrganizationRole[]; delivery: "sent" | "not_configured" | "failed"; shareTokenOnce: string }) {
    setNotice(invitation.delivery === "sent" ? "Invitation created, saved, and emailed successfully. The acceptance link is also shown below." : invitation.delivery === "failed" ? "Invitation created and saved, but the email provider could not deliver it. Share the acceptance link below with the invited person." : "Invitation created and saved. Email delivery is not configured; share the acceptance link below with the invited person.");
    setInviteLink(`${window.location.origin}/accept-invite?token=${encodeURIComponent(invitation.shareTokenOnce)}`);
    setPendingInvite(null);
    setMfaPromptOpen(false);
    setMfaCode("");
    inviteFormRef.current?.reset();
  }

  async function handleMfaContinue(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!pendingInvite) return;
    setNotice("");
    setMfaError("");
    try {
      await reauthenticateMfa(useRecoveryCode ? { recoveryCode: mfaCode.trim() } : { totpCode: mfaCode.trim() }).unwrap();
      const response = await inviteMember({ organizationId: selectedOrgId, ...pendingInvite }).unwrap();
      finishInvitation(response.data);
    } catch (err) {
      setMfaCode("");
      setMfaError(apiErr(err));
      if (apiCode(err) === "MFA_SETUP_REQUIRED") void mfaStatus.refetch();
    }
  }

  function closeMfaPrompt() {
    setMfaPromptOpen(false);
    setPendingInvite(null);
    setMfaCode("");
    setMfaError("");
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
      <header className="workspace-page-heading organization-page-heading">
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

      {notice && <p role="status" className="auth-notice">{notice}</p>}
      {inviteLink && <p role="status" className="invitation-share-link"><strong>Invitation acceptance link (shown once):</strong> <a href={inviteLink}>{inviteLink}</a></p>}
      {mfaPromptOpen && pendingInvite && <Dialog labelledBy="invite-mfa-title" onClose={closeMfaPrompt}><div className="dialog-heading"><span className="eyebrow">SECURITY CHECK</span><button type="button" className="button quiet compact" aria-label="Close MFA verification" onClick={closeMfaPrompt}>Close</button></div><h2 id="invite-mfa-title">Verify it’s you to continue</h2><p className="muted">Your invitation details are saved. Verify with the authenticator or a one time recovery code; we’ll then submit this invitation.</p>{mfaStatus.isLoading ? <p role="status">Checking your MFA setup…</p> : mfaStatus.isError ? <div className="notice error" role="alert">MFA status could not be checked. Retry before continuing. <button type="button" className="button quiet" onClick={() => void mfaStatus.refetch()}>Retry status check</button></div> : mfaStatus.data?.data.enabled ? <form className="auth-form" onSubmit={(event) => void handleMfaContinue(event)}><label className="auth-checkbox"><input type="checkbox" checked={useRecoveryCode} onChange={(event) => { setUseRecoveryCode(event.currentTarget.checked); setMfaCode(""); setMfaError(""); }} /> Use a one time recovery code</label><label>{useRecoveryCode ? "Recovery code" : "6 digit authenticator code"}<input autoFocus name="mfaCode" value={mfaCode} onChange={(event) => { setMfaCode(event.currentTarget.value); setMfaError(""); }} inputMode={useRecoveryCode ? "text" : "numeric"} autoComplete="one-time-code" maxLength={useRecoveryCode ? 32 : 6} pattern={useRecoveryCode ? undefined : "[0-9]{6}"} required /></label>{mfaError && <p role="alert" className="notice error">{mfaError}</p>}<div className="button-row"><button className="button primary" disabled={reauthenticateState.isLoading || inviteState.isLoading}>{reauthenticateState.isLoading ? "Verifying…" : inviteState.isLoading ? "Creating invitation…" : "Verify and continue"}</button><button type="button" className="button quiet" onClick={closeMfaPrompt}>Cancel</button></div></form> : <div className="notice warning" role="status"><strong>MFA setup is required for this account.</strong><p>Open Security Settings in another tab, set up an authenticator and sign in again. Your invitation form will remain open here.</p><Link className="button secondary" to="/settings/security" target="_blank" rel="noreferrer">Open Security Settings</Link><button type="button" className="button quiet" onClick={() => void mfaStatus.refetch()}>Refresh MFA status</button></div>}</Dialog>}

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
          <form ref={inviteFormRef} className="auth-form" onSubmit={(e) => void handleInvite(e)}>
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
          <h3>Recent invitations</h3>
          {invitations.isLoading ? <p role="status">Loading invitations…</p> : invitations.isError ? <p role="alert">Invitations could not be loaded. <button type="button" onClick={() => void invitations.refetch()}>Retry</button></p> : invitations.data?.data.length ? <div className="onboarding-status-list">{invitations.data.data.map((invitation) => <article className="onboarding-status" key={invitation.id}><div><strong>{invitation.email}</strong><span className="job-status">{invitation.status} · {invitation.roles.join(", ")}</span></div><small>Expires {new Date(invitation.expiresAt).toLocaleString()}</small>{invitation.status === "pending" && <button type="button" className="button button-outline" onClick={async () => { try { await revokeInvitation({ organizationId: selectedOrgId, invitationId: invitation.id }).unwrap(); setNotice(`Invitation for ${invitation.email} was revoked.`); } catch (error) { setNotice(apiErr(error)); } }}>Revoke</button>}</article>)}</div> : <p className="muted">No invitations have been created for this organization.</p>}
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
