import { useState } from "react";
import { Link, NavLink, useLocation, useNavigate } from "react-router-dom";
import { INSTRUCTOR_ROLES } from "@lms/shared";
import {
  useCurrentUserQuery,
  useLogoutMutation,
  useMyOrganizationsQuery,
  useSocialNotificationsQuery,
} from "../services/api";

export type WorkspaceRole = "STUDENT" | "INSTRUCTOR" | "PLACEMENT_COORDINATOR" | "ORGANIZATION_ADMIN" | "PLATFORM_ADMIN";

interface NavItem {
  label: string;
  to: string;
  icon: string;
  badge?: number;
  end?: boolean;
}

interface NavGroup {
  heading: string;
  items: NavItem[];
}

export function detectWorkspace(pathname: string, available: WorkspaceRole[]): WorkspaceRole {
  if (pathname.startsWith("/admin") && available.includes("PLATFORM_ADMIN")) return "PLATFORM_ADMIN";
  if (pathname.startsWith("/org") && available.includes("ORGANIZATION_ADMIN")) return "ORGANIZATION_ADMIN";
  if (pathname === "/placement" && available.includes("PLACEMENT_COORDINATOR")) return "PLACEMENT_COORDINATOR";
  if (pathname.startsWith("/teach") && available.includes("INSTRUCTOR")) return "INSTRUCTOR";
  return "STUDENT";
}

export function WorkspaceSidebar({
  mobileOpen,
  onCloseMobile,
}: {
  mobileOpen: boolean;
  onCloseMobile: () => void;
}) {
  const [collapsed, setCollapsed] = useState(false);
  const location = useLocation();
  const navigate = useNavigate();

  const session = useCurrentUserQuery();
  const user = session.data?.data.user;
  const orgs = useMyOrganizationsQuery(undefined, { skip: !user });
  const notifications = useSocialNotificationsQuery(undefined, { skip: !user });
  const [logout, logoutState] = useLogoutMutation();

  if (!user) return null;

  const orgList = orgs.data?.data.organizations ?? [];
  const platformPerms = user.platformPermissions ?? [];

  const canTeach = orgList.some((o) => o.kind !== "company" && o.roles.some((r) => INSTRUCTOR_ROLES.includes(r)));
  const canPlace = orgList.some((o) => o.kind === "institution" && o.roles.some((r) => r === "PLACEMENT_COORDINATOR" || r === "ORGANIZATION_ADMIN"));
  const canOrgAdmin = orgList.some((o) => o.kind !== "company" && o.roles.includes("ORGANIZATION_ADMIN"));
  const canPlatformAdmin =
    platformPerms.includes("users.manage") ||
    platformPerms.includes("jobs.listing.moderate") ||
    platformPerms.includes("onboarding.review");

  const available: WorkspaceRole[] = ["STUDENT"];
  if (canTeach) available.push("INSTRUCTOR");
  if (canPlace) available.push("PLACEMENT_COORDINATOR");
  if (canOrgAdmin) available.push("ORGANIZATION_ADMIN");
  if (canPlatformAdmin) available.push("PLATFORM_ADMIN");

  const activeWorkspace = detectWorkspace(location.pathname, available);
  const unreadCount = notifications.data?.data.unreadCount ?? 0;

  const workspaceRoutes: Record<WorkspaceRole, { label: string; to: string }> = {
    STUDENT: { label: "Student", to: "/dashboard?workspace=student" },
    INSTRUCTOR: { label: "Instructor", to: "/teach" },
    PLACEMENT_COORDINATOR: { label: "Placement Coordinator", to: "/placement" },
    ORGANIZATION_ADMIN: { label: "Organization Admin", to: "/org" },
    PLATFORM_ADMIN: { label: "Platform Admin", to: "/admin/users" },
  };

  const groupsByRole: Record<WorkspaceRole, NavGroup[]> = {
    STUDENT: [
      {
        heading: "Learning",
        items: [
          { label: "Overview", to: "/dashboard?workspace=student", icon: "◫", end: true },
          { label: "My learning", to: "/learn", icon: "▤" },
          { label: "Course catalog", to: "/courses", icon: "⌕" },
          { label: "Assignments", to: "/assignments", icon: "✎" },
          { label: "Grades & results", to: "/grades", icon: "✓" },
          { label: "Certificates", to: "/certificates", icon: "✦" },
        ],
      },
      {
        heading: "Career & Orders",
        items: [
          { label: "Institute placements", to: "/placement/student", icon: "🎓" },
          { label: "Job board", to: "/jobs", icon: "◈" },
          { label: "My applications", to: "/applications", icon: "✎" },
          { label: "Saved jobs", to: "/jobs/saved", icon: "★" },
          { label: "Purchases & orders", to: "/purchases", icon: "▣" },
          { label: "Cart", to: "/cart", icon: "⊞" },
        ],
      },
      {
        heading: "Community & Account",
        items: [
          { label: "Community", to: "/community", icon: "◎" },
          { label: "Notifications", to: "/community?tab=notifications", icon: "🔔", badge: unreadCount },
          { label: "Profile & preferences", to: "/profile", icon: "☺" },
          { label: "Career profile", to: "/profile/career", icon: "◈" },
          { label: "Security settings", to: "/settings/security", icon: "⚙" },
        ],
      },
    ],
    INSTRUCTOR: [
      {
        heading: "Teaching",
        items: [
          { label: "Overview & courses", to: "/teach", icon: "◫", end: true },
          { label: "Create course", to: "/teach/courses/new", icon: "＋" },
          { label: "Course catalog", to: "/courses", icon: "⌕" },
        ],
      },
      {
        heading: "Community & Account",
        items: [
          { label: "Community", to: "/community", icon: "◎" },
          { label: "Notifications", to: "/community?tab=notifications", icon: "🔔", badge: unreadCount },
          { label: "Account security", to: "/settings/security", icon: "⚙" },
        ],
      },
    ],
    PLACEMENT_COORDINATOR: [
      {
        heading: "Placements",
        items: [
          { label: "Overview", to: "/placement", icon: "◫", end: true },
          { label: "Companies", to: "/placement?tab=companies", icon: "▣" },
          { label: "Vacancies", to: "/placement?tab=vacancies", icon: "◈" },
          { label: "Placement drives", to: "/placement?tab=drives", icon: "⚑" },
          { label: "Eligible students", to: "/placement?tab=students", icon: "👥" },
          { label: "Applications", to: "/placement?tab=applications", icon: "✎" },
          { label: "Interviews", to: "/placement?tab=interviews", icon: "◷" },
          { label: "Reports", to: "/placement?tab=reports", icon: "▤" },
        ],
      },
      {
        heading: "Account",
        items: [
          { label: "Notifications", to: "/community?tab=notifications", icon: "🔔", badge: unreadCount },
          { label: "Account security", to: "/settings/security", icon: "⚙" },
        ],
      },
    ],
    ORGANIZATION_ADMIN: [
      {
        heading: "Organization",
        items: [
          { label: "Overview", to: "/org", icon: "◫", end: true },
          { label: "Members & roles", to: "/org?tab=members", icon: "👥" },
          { label: "Invitations", to: "/org?tab=invite", icon: "✉" },
          { label: "Courses", to: "/org?tab=courses", icon: "▤" },
          { label: "Placements", to: "/org?tab=placements", icon: "🎓" },
          { label: "Settings", to: "/org?tab=settings", icon: "⚙" },
        ],
      },
      {
        heading: "Connected Workspaces",
        items: [
          ...(canTeach ? [{ label: "Instructor studio", to: "/teach", icon: "✎" }] : []),
          { label: "Notifications", to: "/community?tab=notifications", icon: "🔔", badge: unreadCount },
        ],
      },
    ],
    PLATFORM_ADMIN: [
      {
        heading: "Platform Admin",
        items: [
          ...(platformPerms.includes("users.manage")
            ? [
                { label: "Overview", to: "/admin/users", icon: "◫", end: true },
                { label: "Users & students", to: "/admin/users?tab=users", icon: "👥" },
                { label: "Instructors", to: "/admin/users?tab=instructors", icon: "✎" },
                { label: "Organizations", to: "/admin/users?tab=organizations", icon: "▣" },
                { label: "Invitations", to: "/admin/users?tab=invitations", icon: "✉" },
                { label: "Courses", to: "/admin/users?tab=courses", icon: "▤" },
                { label: "Commerce & reports", to: "/admin/users?tab=commerce", icon: "₹" },
                { label: "Audit logs", to: "/admin/users?tab=audit", icon: "☰" },
              ]
            : []),
          ...(platformPerms.includes("users.manage") ? [{ label: "Plans & subscriptions", to: "/admin/plans", icon: "$" }] : []),
          ...(platformPerms.includes("jobs.listing.moderate")
            ? [{ label: "Job moderation", to: "/admin/jobs", icon: "⚑" }]
            : []),
          ...(platformPerms.includes("onboarding.review")
            ? [{ label: "Onboarding queue", to: "/admin/onboarding", icon: "✓" }]
            : []),
        ],
      },
      {
        heading: "Security",
        items: [
          { label: "Notifications", to: "/community?tab=notifications", icon: "🔔", badge: unreadCount },
          { label: "Account security", to: "/settings/security", icon: "⚙" },
        ],
      },
    ],
  };

  const groups = [...groupsByRole[activeWorkspace], { heading: "Help", items: [{ label: platformPerms.includes("users.manage") ? "Support queue" : "Help & support", to: "/support", icon: "?" }] }];

  async function handleLogout() {
    const res = await logout();
    if ("data" in res) navigate("/", { replace: true });
  }

  return (
    <aside
      className={`workspace-sidebar ${collapsed ? "is-collapsed" : ""} ${mobileOpen ? "is-mobile-open" : ""}`}
      aria-label="Workspace navigation"
    >
      <div className="workspace-sidebar-head">
        <button
          type="button"
          className="sidebar-collapse-btn"
          onClick={() => setCollapsed(!collapsed)}
          aria-expanded={!collapsed}
          aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
        >
          <span>{collapsed ? "→" : "←"}</span>
          {!collapsed && <small>Collapse</small>}
        </button>
        {!collapsed && <span className="eyebrow">{workspaceRoutes[activeWorkspace].label}</span>}
      </div>

      {!collapsed && available.length > 1 && (
        <div className="workspace-switcher">
          <label>
            <span className="eyebrow">WORKSPACE</span>
            <select
              aria-label="Switch workspace"
              value={activeWorkspace}
              onChange={(e) => {
                const next = e.target.value as WorkspaceRole;
                onCloseMobile();
                navigate(workspaceRoutes[next].to);
              }}
            >
              {available.map((role) => (
                <option key={role} value={role}>
                  {workspaceRoutes[role].label}
                </option>
              ))}
            </select>
          </label>
        </div>
      )}

      <div className="workspace-sidebar-groups" onClick={onCloseMobile}>
        {groups.map((group) => (
          <section key={group.heading} className="workspace-nav-group">
            {!collapsed && <span className="workspace-nav-heading">{group.heading}</span>}
            {group.items.map((item) => (
              <NavLink
                key={item.to + item.label}
                to={item.to}
                end={item.end}
                className={({ isActive }) => `workspace-nav-link ${isActive ? "active" : ""}`}
                title={item.label}
              >
                <span className="workspace-nav-icon" aria-hidden="true">{item.icon}</span>
                {!collapsed && <span className="workspace-nav-label">{item.label}</span>}
                {!collapsed && item.badge ? (
                  <span className="workspace-nav-badge" aria-label={`${item.badge} unread`}>
                    {item.badge}
                  </span>
                ) : null}
              </NavLink>
            ))}
          </section>
        ))}
      </div>

      <div className="workspace-sidebar-foot">
        {!collapsed && (
          <Link to="/profile" className="workspace-user-chip" onClick={onCloseMobile}>
            <span className="avatar">{user.displayName.slice(0, 1).toUpperCase()}</span>
            <span>
              <strong>{user.displayName}</strong>
              <small>{user.email}</small>
            </span>
          </Link>
        )}
        <button
          type="button"
          className="button button-outline full"
          disabled={logoutState.isLoading}
          onClick={() => void handleLogout()}
        >
          {collapsed ? "⏻" : logoutState.isLoading ? "Signing out…" : "Sign out"}
        </button>
      </div>
    </aside>
  );
}
