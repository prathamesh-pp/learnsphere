import { useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { ASSIGNABLE_ORGANIZATION_ROLES, type OrganizationRole } from "@lms/shared";
import {
  useAdminAuditLogsQuery,
  useAdminCommerceQuery,
  useAdminCoursesQuery,
  useAdminCreateInvitationMutation,
  useAdminCreateOrganizationMutation,
  useAdminInvitationsQuery,
  useAdminOrganizationsQuery,
  useAdminOrganizationDetailQuery,
  useAdminUpdateOrganizationStatusMutation,
  useAdminOverviewQuery,
  useAdminRevokeInvitationMutation,
  useAdminUpdateUserStatusMutation,
  useAdminUsersQuery,
} from "../services/api";

type AdminTab = "overview" | "users" | "students" | "instructors" | "organizations" | "invitations" | "courses" | "commerce" | "audit" | "settings";

const TABS: { id: AdminTab; label: string }[] = [
  { id: "overview", label: "Overview" },
  { id: "users", label: "Users" },
  { id: "students", label: "Students" },
  { id: "instructors", label: "Instructors" },
  { id: "organizations", label: "Organizations" },
  { id: "invitations", label: "Invitations" },
  { id: "courses", label: "Courses" },
  { id: "commerce", label: "Commerce" },
  { id: "audit", label: "Audit Logs" },
  { id: "settings", label: "Settings" },
];

function apiError(err: unknown): string {
  if (typeof err === "object" && err && "data" in err) {
    return (err as { data?: { error?: { message?: string } } }).data?.error?.message ?? "Request failed.";
  }
  return "Request failed.";
}

export function AdminUsersPage() {
  const [params, setParams] = useSearchParams();
  const tab = (params.get("tab") as AdminTab) || "overview";
  const setTab = (next: AdminTab) => { setUserPage(1); setParams(next === "overview" ? {} : { tab: next }); };
  const [search, setSearch] = useState("");
  const [userPage, setUserPage] = useState(1);
  const [orgSearch, setOrgSearch] = useState("");
  const [orgPage, setOrgPage] = useState(1);
  const [orgStatus, setOrgStatus] = useState<"" | "active" | "suspended">("");
  const [selectedOrg, setSelectedOrg] = useState("");
  const [notice, setNotice] = useState("");
  const [devInviteLink, setDevInviteLink] = useState("");

  const overview = useAdminOverviewQuery();
  const roleFilter = tab === "instructors" ? "INSTRUCTOR" : tab === "students" ? "STUDENT" : undefined;
  const users = useAdminUsersQuery({ ...(roleFilter ? { role: roleFilter } : {}), ...(search.trim() ? { search: search.trim() } : {}), page: userPage }, { skip: !["users", "students", "instructors"].includes(tab) });
  const orgs = useAdminOrganizationsQuery({ ...(orgSearch.trim() ? { search: orgSearch.trim() } : {}), ...(orgStatus ? { status: orgStatus } : {}), page: orgPage });
  const selectedOrgDetail = useAdminOrganizationDetailQuery(selectedOrg, { skip: !selectedOrg });
  const invitations = useAdminInvitationsQuery(undefined, { skip: tab !== "invitations" });
  const courses = useAdminCoursesQuery(undefined, { skip: tab !== "courses" });
  const commerce = useAdminCommerceQuery(undefined, { skip: tab !== "commerce" });
  const auditLogs = useAdminAuditLogsQuery(undefined, { skip: tab !== "audit" });

  const [updateStatus] = useAdminUpdateUserStatusMutation();
  const [updateOrganizationStatus] = useAdminUpdateOrganizationStatusMutation();
  const [createOrg, orgState] = useAdminCreateOrganizationMutation();
  const [createInvite, inviteState] = useAdminCreateInvitationMutation();
  const [revokeInvite] = useAdminRevokeInvitationMutation();

  async function handleCreateOrg(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setNotice("");
    setDevInviteLink("");
    const form = new FormData(event.currentTarget);
    const adminEmail = String(form.get("adminEmail") ?? "").trim();
    try {
      const res = await createOrg({
        name: String(form.get("name")),
        slug: String(form.get("slug")),
        kind: String(form.get("kind")) as "company" | "institution" | "program",
        ...(adminEmail ? { adminEmail } : {}),
      }).unwrap();
      setNotice(`Organization "${res.data.organization.name}" created.`);
      if (res.data.adminInvitation?.devInviteUrl) setDevInviteLink(res.data.adminInvitation.devInviteUrl);
      event.currentTarget.reset();
    } catch (err) {
      setNotice(apiError(err));
    }
  }

  async function handleInvite(event: FormEvent<HTMLFormElement>, defaultRole?: OrganizationRole) {
    event.preventDefault();
    setNotice("");
    setDevInviteLink("");
    const form = new FormData(event.currentTarget);
    const role = (defaultRole ?? String(form.get("role"))) as OrganizationRole;
    try {
      const res = await createInvite({
        organizationId: String(form.get("organizationId")),
        email: String(form.get("email")),
        roles: [role],
      }).unwrap();
      setNotice(res.data.deliveredByEmail ? `Invitation email sent to ${res.data.email}.` : `Invitation created for ${res.data.email}.`);
      if (res.data.devInviteUrl) setDevInviteLink(res.data.devInviteUrl);
      event.currentTarget.reset();
    } catch (err) {
      setNotice(apiError(err));
    }
  }

  const orgList = orgs.data?.data ?? [];

  return (
    <main className="onboarding-page">
      <header>
        <span className="eyebrow">PLATFORM ADMINISTRATION</span>
        <h1>User & Organization Management</h1>
        <p>Manage users, organizations, invitations, plans, support, and audit trails. Legacy role records remain visible but cannot receive active privileges.</p>
      </header>

      <nav className="jobs-subnav" aria-label="Admin sections">
        {TABS.map((t) => (
          <button key={t.id} type="button" className={`button ${tab === t.id ? "button-dark" : "button-outline"}`} onClick={() => { setTab(t.id); setNotice(""); }}>
            {t.label}
          </button>
        ))}
      </nav>

      {notice && <p role="status" className="auth-notice">{notice}</p>}
      {devInviteLink && (
        <div className="onboarding-panel" role="status">
          <strong>Development invitation link (email provider unconfigured):</strong>
          <code>{devInviteLink}</code>
        </div>
      )}

      {tab === "overview" && (
        <section className="onboarding-panel">
          <h2>Platform overview</h2>
          {overview.isLoading ? <p>Loading overview…</p> : overview.isError ? <p role="alert">{apiError(overview.error)}</p> : overview.data && (
            <div className="account-type-grid">
              <div className="onboarding-status"><strong>{overview.data.data.totalUsers}</strong><span>Total users</span></div>
              <div className="onboarding-status"><strong>{overview.data.data.suspendedUsers}</strong><span>Suspended accounts</span></div>
              <div className="onboarding-status"><strong>{overview.data.data.instructors}</strong><span>Active instructors</span></div>
              <div className="onboarding-status"><strong>{overview.data.data.roleDistribution.legacyRecruiters}</strong><span>Legacy recruiter records</span></div>
              <div className="onboarding-status"><strong>{overview.data.data.organizations}</strong><span>Active organizations</span></div>
              <div className="onboarding-status"><strong>{overview.data.data.suspendedOrganizations}</strong><span>Suspended organizations</span></div>
              <div className="onboarding-status"><strong>{overview.data.data.roleDistribution.students}</strong><span>Student memberships</span></div>
              <div className="onboarding-status"><strong>{overview.data.data.roleDistribution.placementCoordinators}</strong><span>Placement Coordinators</span></div>
              <div className="onboarding-status"><strong>{overview.data.data.pendingInvitations}</strong><span>Pending invitations</span></div>
            </div>
          )}
        </section>
      )}

      {(tab === "users" || tab === "students" || tab === "instructors") && (
        <section className="onboarding-panel">
          <h2>{tab === "students" ? "Students" : tab === "instructors" ? "Instructors" : "All Users"}</h2>
          <label>Search by name or email<input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search users…" /></label>
          {tab === "instructors" && orgList.length > 0 && (
            <form className="auth-form" onSubmit={(e) => void handleInvite(e, "INSTRUCTOR")}>
              <h3>Invite Instructor</h3>
              <label>Organization
                <select name="organizationId" required>
                  {orgList.map((o) => <option key={o.id} value={o.id}>{o.name} ({o.kind})</option>)}
                </select>
              </label>
              <label>Email address<input name="email" type="email" required /></label>
              <button className="button button-dark" disabled={inviteState.isLoading}>Send secure invitation</button>
            </form>
          )}
          {users.isLoading ? <p>Loading users…</p> : users.isError ? <p role="alert">{apiError(users.error)}</p> : (
            <div className="onboarding-status-list">
              {(users.data?.data ?? []).map((u) => (
                <article key={u.id} className="onboarding-status">
                  <div>
                    <strong>{u.displayName} ({u.email})</strong>
                    <span className="job-status">{u.status}</span>
                  </div>
                  <small>
                    {u.isPlatformAdmin ? "Platform Admin · " : ""}
                    {u.memberships.length ? u.memberships.map((m) => `${m.organizationName}: ${m.roles.join(", ")}`).join(" | ") : "Student"}
                  </small>
                  {!u.isPlatformAdmin && (
                    <div className="community-actions">
                      <button
                        type="button"
                        className="button button-outline"
                        onClick={() => void updateStatus({ userId: u.id, status: u.status === "active" ? "suspended" : "active" }).unwrap().then(() => setNotice(`Updated ${u.email}.`)).catch((e) => setNotice(apiError(e)))}
                      >
                        {u.status === "active" ? "Suspend account" : "Reactivate account"}
                      </button>
                    </div>
                  )}
                </article>
              ))}
            </div>
          )}
        </section>
      )}

      {(["users", "students", "instructors"] as AdminTab[]).includes(tab) && <div className="community-actions"><button type="button" className="button button-outline" disabled={userPage <= 1} onClick={() => setUserPage((page) => Math.max(1, page - 1))}>Previous page</button><span>Page {userPage}</span><button type="button" className="button button-outline" disabled={(users.data?.data.length ?? 0) < 50} onClick={() => setUserPage((page) => page + 1)}>Next page</button></div>}

      {tab === "organizations" && (
        <section className="onboarding-panel">
          <h2>Organizations</h2>
          <div className="community-actions"><label>Search organizations<input value={orgSearch} onChange={(e) => { setOrgSearch(e.target.value); setOrgPage(1); }} placeholder="Name or slug" /></label><label>Status<select value={orgStatus} onChange={(e) => { setOrgStatus(e.target.value as "" | "active" | "suspended"); setOrgPage(1); }}><option value="">All statuses</option><option value="active">Active</option><option value="suspended">Suspended</option></select></label></div>
          <form className="auth-form" onSubmit={(e) => void handleCreateOrg(e)}>
            <h3>Create organization & invite initial admin</h3>
            <label>Organization name<input name="name" required minLength={2} maxLength={120} /></label>
            <label>Slug<input name="slug" required minLength={3} maxLength={80} pattern="[a-z0-9]+(-[a-z0-9]+)*" /></label>
            <label>Kind<select name="kind" defaultValue="institution"><option value="institution">Institution</option><option value="company">Company</option><option value="program">Program</option></select></label>
            <label>First Organization Admin email (optional)<input name="adminEmail" type="email" /></label>
            <button className="button button-dark" disabled={orgState.isLoading}>Create organization</button>
          </form>
          <div className="onboarding-status-list">
            {orgList.map((o) => (
              <article key={o.id} className="onboarding-status">
                <div className="community-actions"><button type="button" className="button button-outline" onClick={() => setSelectedOrg(o.id)}>View membership</button><button type="button" className="button button-outline" onClick={() => void updateOrganizationStatus({ organizationId: o.id, status: o.status === "active" ? "suspended" : "active" }).unwrap().then(() => setNotice(`Organization ${o.status === "active" ? "suspended" : "reactivated"}.`)).catch((e) => setNotice(apiError(e)))}>{o.status === "active" ? "Suspend organization" : "Reactivate organization"}</button></div>
                <div><strong>{o.name}</strong><span className="job-status">{o.kind}</span></div>
                <small>Slug: {o.slug} · Active members: {o.activeMembers}</small>
              </article>
            ))}
          </div>
          {orgList.length === 50 && <button className="button button-outline" onClick={() => setOrgPage((page) => page + 1)}>Next organizations page</button>}{orgPage > 1 && <button className="button button-outline" onClick={() => setOrgPage((page) => Math.max(1, page - 1))}>Previous organizations page</button>}
          {selectedOrg && <section className="onboarding-panel"><h3>Organization membership</h3>{selectedOrgDetail.isLoading ? <p role="status">Loading membership…</p> : selectedOrgDetail.isError ? <p role="alert">{apiError(selectedOrgDetail.error)}</p> : <><p>{selectedOrgDetail.data?.data.organization.name} · {selectedOrgDetail.data?.data.organization.status}</p><div className="onboarding-status-list">{(selectedOrgDetail.data?.data.members ?? []).map((member) => <article className="onboarding-status" key={member.id}><strong>{member.user.displayName} ({member.user.emailNormalized})</strong><small>{member.status} · {member.roles.join(", ")}</small></article>)}</div></>}<button className="button button-outline" onClick={() => setSelectedOrg("")}>Close details</button></section>}
        </section>
      )}

      {tab === "invitations" && (
        <section className="onboarding-panel">
          <h2>Invitations</h2>
          {orgList.length > 0 && (
            <form className="auth-form" onSubmit={(e) => void handleInvite(e)}>
              <h3>Issue single-use invitation</h3>
              <label>Organization<select name="organizationId" required>{orgList.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</select></label>
              <label>Role<select name="role" defaultValue="INSTRUCTOR">{ASSIGNABLE_ORGANIZATION_ROLES.map((r) => <option key={r} value={r}>{r}</option>)}</select></label>
              <label>Recipient email<input name="email" type="email" required /></label>
              <button className="button button-dark" disabled={inviteState.isLoading}>Create invitation</button>
            </form>
          )}
          <div className="onboarding-status-list">
            {(invitations.data?.data ?? []).map((inv) => (
              <article key={inv.id} className="onboarding-status">
                <div><strong>{inv.email}</strong><span className="job-status">{inv.status}</span></div>
                <small>{inv.organizationName} · {inv.roles.join(", ")} · Expires {new Date(inv.expiresAt).toLocaleDateString()}</small>
                {inv.status === "pending" && (
                  <button type="button" className="button button-outline" onClick={() => void revokeInvite(inv.id).unwrap().then(() => setNotice("Invitation revoked.")).catch((e) => setNotice(apiError(e)))}>Revoke</button>
                )}
              </article>
            ))}
          </div>
        </section>
      )}

      {tab === "courses" && (
        <section className="onboarding-panel">
          <h2>Platform Courses</h2>
          {courses.isLoading ? <p>Loading courses…</p> : courses.isError ? <p role="alert">{apiError(courses.error)}</p> : (
            <div className="onboarding-status-list">
              {(courses.data?.data ?? []).map((c) => (
                <article key={c.id} className="onboarding-status">
                  <div><strong>{c.title}</strong><span className="job-status">{c.status}</span></div>
                  <small>{c.organizationName} · Instructor: {c.instructorName} · {c.enrollmentsCount} enrollments · {c.pricingMode === "PAID" ? `₹${(c.pricePaise / 100).toFixed(2)}` : "Free"}</small>
                </article>
              ))}
            </div>
          )}
        </section>
      )}

      {tab === "commerce" && (
        <section className="onboarding-panel">
          <h2>Commerce & Platform Reports</h2>
          {commerce.isLoading ? <p>Loading commerce…</p> : commerce.isError ? <p role="alert">{apiError(commerce.error)}</p> : commerce.data && (
            <>
              <div className="account-type-grid">
                <div className="onboarding-status"><strong>{commerce.data.data.ordersCount}</strong><span>Total orders</span></div>
                <div className="onboarding-status"><strong>{commerce.data.data.capturedPaymentsCount}</strong><span>Captured payments</span></div>
                <div className="onboarding-status"><strong>₹{(commerce.data.data.grossRevenuePaise / 100).toFixed(2)}</strong><span>Gross captured revenue</span></div>
                <div className="onboarding-status"><strong>{commerce.data.data.refundsCount}</strong><span>Refund requests</span></div>
              </div>
              <div className="onboarding-status-list">
                {commerce.data.data.recentOrders.map((o) => (
                  <article key={o.id} className="onboarding-status">
                    <div><strong>{o.orderNumber}</strong><span className="job-status">{o.status}</span></div>
                    <small>{o.buyerName} ({o.buyerEmail}) · ₹{(o.totalPaise / 100).toFixed(2)}</small>
                  </article>
                ))}
              </div>
            </>
          )}
        </section>
      )}

      {tab === "audit" && (
        <section className="onboarding-panel">
          <h2>Audit Logs</h2>
          <div className="onboarding-status-list">
            {(auditLogs.data?.data ?? []).map((evt) => (
              <article key={evt.id} className="onboarding-status">
                <div><strong>{evt.action}</strong><small>{new Date(evt.occurredAt).toLocaleString()}</small></div>
                <small>Actor: {evt.actorName} · Resource: {evt.resourceType}{evt.organizationName ? ` · Org: ${evt.organizationName}` : ""}</small>
              </article>
            ))}
          </div>
        </section>
      )}

      {tab === "settings" && (
        <section className="onboarding-panel">
          <h2>Platform Security Settings</h2>
          <p>Platform Admin accounts require Argon2id credentials, TOTP MFA, recent MFA re-verification for sensitive mutations, and private owner-controlled provisioning.</p>
          <Link className="button button-dark" to="/settings/security">Manage Account Security & MFA</Link>
        </section>
      )}
    </main>
  );
}
