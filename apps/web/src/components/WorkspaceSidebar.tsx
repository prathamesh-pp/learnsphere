import { Link, NavLink, useLocation } from "react-router-dom";
import { INSTRUCTOR_ROLES } from "@lms/shared";
import {
  useCurrentUserQuery,
  useMyOrganizationsQuery,
  useSocialNotificationsQuery,
} from "../services/api";

export type WorkspaceRole = "STUDENT" | "INSTRUCTOR" | "PLACEMENT_COORDINATOR" | "ORGANIZATION_ADMIN" | "PLATFORM_ADMIN";

export function preferredWorkspace(available: WorkspaceRole[]): WorkspaceRole {
  return (["PLATFORM_ADMIN", "ORGANIZATION_ADMIN", "PLACEMENT_COORDINATOR", "INSTRUCTOR", "STUDENT"] as const).find((role) => available.includes(role)) ?? "STUDENT";
}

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

export function detectWorkspace(pathname: string, available: WorkspaceRole[], search = ""): WorkspaceRole {
  if (pathname.startsWith("/admin") && available.includes("PLATFORM_ADMIN")) return "PLATFORM_ADMIN";
  if (pathname.startsWith("/org") && available.includes("ORGANIZATION_ADMIN")) return "ORGANIZATION_ADMIN";
  if (pathname === "/placement" && available.includes("PLACEMENT_COORDINATOR")) return "PLACEMENT_COORDINATOR";
  if (pathname.startsWith("/teach") && available.includes("INSTRUCTOR")) return "INSTRUCTOR";
  if (pathname.startsWith("/dashboard")) {
    const requested = new URLSearchParams(search).get("workspace");
    if (requested === "student" && available.includes("STUDENT")) return "STUDENT";
    return preferredWorkspace(available);
  }
  return "STUDENT";
}

export function WorkspaceSidebar({
  mobileOpen,
  onCloseMobile,
}: {
  mobileOpen: boolean;
  onCloseMobile: () => void;
}) {
  const location = useLocation();

  const session = useCurrentUserQuery();
  const user = session.data?.data.user;
  const orgs = useMyOrganizationsQuery(undefined, { skip: !user });
  const notifications = useSocialNotificationsQuery(undefined, { skip: !user });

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

  const activeWorkspace = detectWorkspace(location.pathname, available, location.search);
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
          { label: "Batches", to: "/org?tab=batches", icon: "▦" },
          { label: "Placements", to: "/org?tab=placements", icon: "🎓" },
          { label: "Plan & usage", to: "/org?tab=subscription", icon: "$" },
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
                { label: "Student memberships", to: "/admin/users?tab=students", icon: "♙" },
                { label: "Instructors", to: "/admin/users?tab=instructors", icon: "✎" },
                { label: "Organizations", to: "/admin/users?tab=organizations", icon: "▣" },
                { label: "Invitations", to: "/admin/users?tab=invitations", icon: "✉" },
                { label: "Courses", to: "/admin/users?tab=courses", icon: "▤" },
                { label: "Commerce & reports", to: "/admin/users?tab=commerce", icon: "₹" },
                { label: "Audit logs", to: "/admin/users?tab=audit", icon: "☰" },
                { label: "Settings", to: "/admin/users?tab=settings", icon: "⚙" },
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

  return (
    <aside
      id="workspace-sidebar"
      className={`workspace-sidebar ${mobileOpen ? "is-mobile-open" : ""}`}
      aria-label="Workspace navigation"
    >
      <div className="workspace-sidebar-head"><span className="eyebrow">{workspaceRoutes[activeWorkspace].label}</span></div>

      <div className="workspace-sidebar-groups" onClick={onCloseMobile}>
        {groups.map((group) => (
          <section key={group.heading} className="workspace-nav-group">
            <span className="workspace-nav-heading">{group.heading}</span>
            {group.items.map((item) => (
              <NavLink
                key={item.to + item.label}
                to={item.to}
                end={item.end}
                className={() => {
                  const target = new URL(item.to, window.location.origin);
                  const currentTab = new URLSearchParams(location.search).get("tab");
                  const targetTab = target.searchParams.get("tab");
                  const active = target.pathname === location.pathname && (targetTab ? currentTab === targetTab : !currentTab);
                  return `workspace-nav-link ${active ? "active" : ""}`;
                }}
                title={item.label}
              >
                <span className="workspace-nav-icon" aria-hidden="true"><SidebarIcon label={item.label}/></span>
                <span className="workspace-nav-label">{item.label}</span>
                {item.badge ? (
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
        <Link to="/profile" className="workspace-user-chip" onClick={onCloseMobile}>
          <span className="avatar">{user.displayName.slice(0, 1).toUpperCase()}</span>
          <span><strong>{user.displayName}</strong><small>{user.email}</small></span>
        </Link>
      </div>
    </aside>
  );
}

function SidebarIcon({ label }: { label: string }) {
  const key = label.toLowerCase();
  if (key.includes("notification")) return <svg viewBox="0 0 20 20"><path d="M4.5 8a5.5 5.5 0 0 1 11 0c0 5.2 1.8 6.1 2 7h-15c.2-.9 2-1.8 2-7ZM8 17h4"/></svg>;
  if (key.includes("security") || key.includes("setting")) return <svg viewBox="0 0 20 20"><path d="M10 2.5 16 5v4.4c0 3.6-2.4 6.5-6 8.1-3.6-1.6-6-4.5-6-8.1V5l6-2.5Z"/><path d="m7.5 9.8 1.7 1.7 3.4-3.6"/></svg>;
  if (key.includes("invitation")) return <svg viewBox="0 0 20 20"><rect x="2.8" y="4.5" width="14.4" height="11" rx="1.8"/><path d="m3.5 5.5 6.5 5 6.5-5"/></svg>;
  if (key.includes("member") || key.includes("student") || key.includes("instructor") || key.includes("profile")) return <svg viewBox="0 0 20 20"><circle cx="7.2" cy="6.4" r="3"/><path d="M1.8 16c.3-3 2.2-4.5 5.4-4.5s5.1 1.5 5.4 4.5M13 4.3a2.7 2.7 0 0 1 0 5.2M14 11.6c2.3.4 3.6 1.9 3.9 4.4"/></svg>;
  if (key.includes("course") || key.includes("learning") || key.includes("assignment") || key.includes("certificate") || key.includes("grade")) return <svg viewBox="0 0 20 20"><path d="M3 3.5h9.5A2.5 2.5 0 0 1 15 6v10.5H5.5A2.5 2.5 0 0 0 3 19V3.5Z"/><path d="M3 16.5A2.5 2.5 0 0 1 5.5 14H15M7 7h5M7 10h5"/></svg>;
  if (key.includes("company") || key.includes("vacanc") || key.includes("job") || key.includes("placement") || key.includes("drive") || key.includes("interview")) return <svg viewBox="0 0 20 20"><rect x="2.5" y="6" width="15" height="11" rx="2"/><path d="M7 6V4.5A1.5 1.5 0 0 1 8.5 3h3A1.5 1.5 0 0 1 13 4.5V6M2.5 10h15M8 10v2h4v-2"/></svg>;
  if (key.includes("report") || key.includes("commerce") || key.includes("audit") || key.includes("plan")) return <svg viewBox="0 0 20 20"><path d="M3 17V10M8 17V4M13 17V7M18 17V2"/></svg>;
  if (key.includes("cart") || key.includes("purchase") || key.includes("order")) return <svg viewBox="0 0 20 20"><path d="M2.5 3h2l1.8 9.2h9.9L18 6H5.2M7.5 16.5h.1M14.5 16.5h.1"/><circle cx="7.5" cy="16.5" r="1.2"/><circle cx="14.5" cy="16.5" r="1.2"/></svg>;
  if (key.includes("community")) return <svg viewBox="0 0 20 20"><path d="M3 4h14v10H9l-4.5 3v-3H3z"/><path d="M6 8h8M6 10.5h5"/></svg>;
  if (key.includes("support") || key.includes("help")) return <svg viewBox="0 0 20 20"><circle cx="10" cy="10" r="7.5"/><path d="M7.7 7.5a2.4 2.4 0 1 1 4 1.8c-1 .7-1.7 1-1.7 2.2M10 14.5h.01"/></svg>;
  return <svg viewBox="0 0 20 20"><path d="m2.5 8.5 7.5-6 7.5 6M4.5 7v10h11V7M8 17v-6h4v6"/></svg>;
}
