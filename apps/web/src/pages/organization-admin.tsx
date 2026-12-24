import { useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { ORGANIZATION_ROLES, type OrganizationRole } from "@lms/shared";
import {
  useInviteOrganizationMemberMutation,
  useManagedCoursesQuery,
  useMyOrganizationsQuery,
  useOrganizationDetailQuery,
  useOrganizationMembersQuery,
  useRemoveOrganizationMemberMutation,
  useUpdateOrganizationMemberRolesMutation,
  useUpdateOrganizationMutation,
} from "../services/api";

type OrgTab = "overview" | "members" | "invite" | "courses" | "settings";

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
    o.roles.some((r) => r === "ORGANIZATION_ADMIN" || r === "COMPANY_ADMIN"),
  );
  const selectedOrgId = params.get("organizationId") || adminOrgs[0]?.id || "";
  const activeTab = (params.get("tab") as OrgTab) || "overview";

  const detail = useOrganizationDetailQuery(selectedOrgId, { skip: !selectedOrgId });
  const members = useOrganizationMembersQuery(selectedOrgId, { skip: !selectedOrgId });
  const courses = useManagedCoursesQuery({ limit: 50 }, { skip: !selectedOrgId });

  const [updateOrg, updateOrgState] = useUpdateOrganizationMutation();
  const [inviteMember, inviteState] = useInviteOrganizationMemberMutation();
  const [updateRoles] = useUpdateOrganizationMemberRolesMutation();
  const [removeMember] = useRemoveOrganizationMemberMutation();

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
          <p>You do not currently hold an Organization Admin or Company Admin role.</p>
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
                      {ORGANIZATION_ROLES.map((r) => <option key={r} value={r}>{r}</option>)}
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
                {ORGANIZATION_ROLES.map((r) => <option key={r} value={r}>{r}</option>)}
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
