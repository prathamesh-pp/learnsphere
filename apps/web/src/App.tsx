import { useEffect, useRef, useState } from "react";
import { Link, Outlet, useLocation, useNavigate } from "react-router-dom";
import { INSTRUCTOR_ROLES } from "@lms/shared";
import { preferredWorkspace, WorkspaceSidebar, type WorkspaceRole } from "./components/WorkspaceSidebar";
import { BrandLogo } from "./components/BrandLogo";
import { useCurrentUserQuery, useLogoutMutation, useMyOrganizationsQuery, useSocialNotificationsQuery } from "./services/api";

function message(error: unknown): string {
  if (typeof error === "object" && error && "data" in error) {
    const body = (error as { data?: { error?: { message?: string } } }).data;
    if (body?.error?.message) return body.error.message;
  }
  return "The LearnSphere service could not be reached.";
}

const workspacePaths: Record<WorkspaceRole, string> = {
  STUDENT: "/dashboard?workspace=student",
  INSTRUCTOR: "/teach",
  PLACEMENT_COORDINATOR: "/placement",
  ORGANIZATION_ADMIN: "/org",
  PLATFORM_ADMIN: "/admin/users",
};
const workspaceLabels: Record<WorkspaceRole, string> = {
  STUDENT: "Student",
  INSTRUCTOR: "Instructor",
  PLACEMENT_COORDINATOR: "Placement Coordinator",
  ORGANIZATION_ADMIN: "Organization Admin",
  PLATFORM_ADMIN: "Platform Admin",
};

export function App() {
  const navigate = useNavigate();
  const location = useLocation();
  const [menuOpen, setMenuOpen] = useState(false);
  const menuToggleRef = useRef<HTMLButtonElement>(null);
  const session = useCurrentUserQuery();
  const [logout, logoutState] = useLogoutMutation();
  const user = session.data?.data.user;
  const orgs = useMyOrganizationsQuery(undefined, { skip: !user });
  const notifications = useSocialNotificationsQuery(undefined, { skip: !user });
  const orgList = orgs.data?.data.organizations ?? [];
  const canTeach = orgList.some((org) => org.kind !== "company" && org.roles.some((role) => INSTRUCTOR_ROLES.includes(role)));
  const canPlacement = orgList.some((org) => org.kind === "institution" && org.roles.some((role) => role === "PLACEMENT_COORDINATOR" || role === "ORGANIZATION_ADMIN"));
  const canOrgAdmin = orgList.some((org) => org.kind !== "company" && org.roles.includes("ORGANIZATION_ADMIN"));
  const platformPermissions = user?.platformPermissions ?? [];
  const canPlatformAdmin = ["users.manage", "jobs.listing.moderate", "onboarding.review"].some((permission) => platformPermissions.includes(permission));
  const available: WorkspaceRole[] = ["STUDENT"];
  if (canTeach) available.push("INSTRUCTOR");
  if (canPlacement) available.push("PLACEMENT_COORDINATOR");
  if (canOrgAdmin) available.push("ORGANIZATION_ADMIN");
  if (canPlatformAdmin) available.push("PLATFORM_ADMIN");
  const activeWorkspace = location.pathname.startsWith("/admin") ? "PLATFORM_ADMIN" : location.pathname.startsWith("/org") ? "ORGANIZATION_ADMIN" : location.pathname.startsWith("/placement") && location.pathname !== "/placement/student" ? "PLACEMENT_COORDINATOR" : location.pathname.startsWith("/teach") ? "INSTRUCTOR" : location.search.includes("workspace=student") ? "STUDENT" : preferredWorkspace(available);
  const isWorkspacePicker = location.pathname === "/dashboard" && new URLSearchParams(location.search).get("workspace") === "picker";
  const showSidebar = Boolean(user) && !isWorkspacePicker && !["/", "/about", "/career"].includes(location.pathname);
  const apiDown = session.isError && (session.error as { status?: number | string } | undefined)?.status !== 401;
  async function signOut() { const result = await logout(); if ("data" in result) navigate("/", { replace: true }); }
  useEffect(() => {
    if (!menuOpen || !showSidebar) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    function closeOnEscape(event: KeyboardEvent) {
      if (event.key === "Escape") setMenuOpen(false);
    }
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("keydown", closeOnEscape);
      document.body.style.overflow = previousOverflow;
      if (document.activeElement !== menuToggleRef.current) menuToggleRef.current?.focus();
    };
  }, [menuOpen, showSidebar]);

  return <div className="app-shell">
    <header className={`topbar ${user ? "topbar-authenticated" : ""}`}>
      {user ? <>
        <div className="topbar-left">
          {showSidebar && <button ref={menuToggleRef} className="mobile-menu-toggle" aria-label={menuOpen ? "Close workspace navigation" : "Open workspace navigation"} aria-expanded={menuOpen} aria-controls="workspace-sidebar" onClick={() => setMenuOpen(!menuOpen)}><span/><span/></button>}
          <Link className="brand" to="/"><BrandLogo /></Link>
          {!isWorkspacePicker && <label className="topbar-workspace"><span className="sr-only">{available.length > 1 ? "Switch workspace" : "Current workspace"}</span><select aria-label={available.length > 1 ? "Switch workspace" : "Current workspace"} value={activeWorkspace} onChange={(event) => navigate(workspacePaths[event.target.value as WorkspaceRole])} disabled={available.length < 2}>{available.map((role) => <option key={role} value={role}>{workspaceLabels[role]}</option>)}</select></label>}
        </div>
        <div className="topbar-actions" aria-label="Account actions">
          <Link className="topbar-tool" to="/courses" aria-label="Search courses" title="Search courses"><SearchIcon/></Link>
          <Link className={`topbar-tool ${notifications.data?.data.unreadCount ? "has-notifications" : ""}`} to="/community?tab=notifications" aria-label={notifications.data?.data.unreadCount ? `Notifications, ${notifications.data.data.unreadCount} unread` : "Notifications"} title={notifications.data?.data.unreadCount ? `Notifications (${notifications.data.data.unreadCount} unread)` : "Notifications"}><BellIcon/>{Boolean(notifications.data?.data.unreadCount) && <span className="topbar-notification-dot" aria-hidden="true"/>}</Link>
          <Link className="topbar-tool" to="/settings/security" aria-label="Security settings" title="Security settings"><LockIcon/></Link>
          <details className="topbar-profile-menu">
            <summary className="topbar-profile" aria-label={`Profile menu for ${user.displayName}`}><span className="avatar">{user.displayName.slice(0,1).toUpperCase()}</span><span className="topbar-profile-copy"><strong>{user.displayName}</strong><small>{user.email}</small></span><ChevronIcon/></summary>
            <div className="topbar-profile-popover"><span className="eyebrow">SIGNED IN AS</span><strong>{user.displayName}</strong><small>{user.email}</small><Link to="/profile">View profile</Link></div>
          </details>
          <button className="topbar-signout" onClick={() => void signOut()} disabled={logoutState.isLoading}>{logoutState.isLoading ? "Signing out…" : "Sign out"}</button>
        </div>
      </> : <>
        <button className="mobile-menu-toggle" aria-label={menuOpen ? "Close navigation" : "Open navigation"} aria-expanded={menuOpen} onClick={() => setMenuOpen(!menuOpen)}><span/><span/></button>
        <Link className="brand" to="/"><BrandLogo /></Link>
        <nav className={`main-nav ${menuOpen ? "is-open" : ""}`} aria-label="Public navigation" onClick={() => setMenuOpen(false)}><Link to="/courses">Courses</Link><Link to="/career">Career</Link><Link to="/community">Community</Link><Link to="/about">About</Link></nav>
        <div className="topbar-actions"><Link className="topbar-login" to="/login">Sign in</Link><Link className="button button-dark topbar-cta" to="/register">Get started</Link></div>
      </>}
    </header>
    {apiDown && <div className="api-status" role="status"><span className="api-status-dot"/>Account services are temporarily unavailable. Public course discovery remains open. <button onClick={() => void session.refetch()}>Retry</button><span className="api-status-detail">{message(session.error)}</span></div>}
    {showSidebar ? <div className="workspace-shell">{menuOpen && <button type="button" className="workspace-sidebar-backdrop" aria-label="Dismiss workspace navigation overlay" onClick={() => setMenuOpen(false)}/>}<WorkspaceSidebar mobileOpen={menuOpen} onCloseMobile={() => setMenuOpen(false)} /><div className="workspace-content"><Outlet context={{ user }} /></div></div> : <Outlet context={{ user }} />}
    {location.pathname !== "/" && <footer className="site-footer"><Link to="/" className="brand"><BrandLogo /></Link><span>Make progress, one lesson at a time.</span><div><Link to="/courses">Courses</Link><Link to="/career">Career</Link><Link to="/community">Community</Link><Link to="/about">About</Link></div><small>© {new Date().getFullYear()}</small></footer>}
  </div>;
}

export { message };
function SearchIcon() { return <svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="8.7" cy="8.7" r="5.7"/><path d="m13 13 4 4"/></svg>; }
function BellIcon() { return <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4.5 8a5.5 5.5 0 0 1 11 0c0 6 2 6 2 7h-15c0-1 2-1 2-7ZM8 17h4"/></svg>; }
function LockIcon() { return <svg viewBox="0 0 20 20" aria-hidden="true"><rect x="4" y="9" width="12" height="9" rx="2"/><path d="M6.5 9V6a3.5 3.5 0 0 1 7 0v3M10 12.5v2"/></svg>; }
function ChevronIcon() { return <svg className="profile-chevron" viewBox="0 0 16 16" aria-hidden="true"><path d="m4 6 4 4 4-4"/></svg>; }
