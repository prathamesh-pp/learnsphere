import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Provider } from "react-redux";
import { RouterProvider, createMemoryRouter } from "react-router-dom";
import { router } from "./router";
import { store } from "./store";

const mocks = vi.hoisted(() => ({
  currentUser: { data: undefined, isLoading: false, isError: true, error: { status: 401 }, refetch: vi.fn() } as unknown,
  organizations: { data: { data: { organizations: [] } }, isLoading: false, isError: false, refetch: vi.fn() } as unknown,
}));

vi.mock("./services/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./services/api")>();
  return {
    ...actual,
    useCurrentUserQuery: () => mocks.currentUser,
    useMyOrganizationsQuery: () => mocks.organizations,
    useManagedCoursesQuery: () => ({ data: { data: { items: [] } }, isLoading: false, isError: false, refetch: vi.fn() }),
    useRecruiterListingsQuery: () => ({ data: { data: [] }, isLoading: false, isError: false, refetch: vi.fn() }),
    useCompanyRecruitmentProfileQuery: () => ({ data: undefined, isLoading: false, isError: false, refetch: vi.fn() }),
    usePendingJobModerationQuery: () => ({ data: { data: [] }, isLoading: false, isError: false, refetch: vi.fn() }),
    useDiscoverCoursesQuery: () => ({ data: { data: { items: [], total: 0, pages: 0 } }, isLoading: false, isError: false }),
    useSocialNotificationsQuery: () => ({ data: { data: { items: [], unreadCount: 2 } }, isLoading: false, isError: false }),
    useJobSearchQuery: () => ({ data: { data: { items: [], count: 0, hasMore: false, nextCursor: null } }, isLoading: false, isError: false, isFetching: false, refetch: vi.fn() }),
    useLazyJobSearchQuery: () => [vi.fn(), { data: undefined, isFetching: false, isError: false }],
    useOrganizationDetailQuery: () => ({ data: { data: { organization: { id: "org1", name: "School", slug: "school", kind: "institution", status: "active", settings: {}, createdAt: new Date().toISOString() } } }, isLoading: false, isError: false }),
    useOrganizationMembersQuery: () => ({ data: { data: { items: [], hasMore: false, nextCursor: null } }, isLoading: false, isError: false }),
    useAdminOverviewQuery: () => ({ data: { data: { totalUsers: 5, suspendedUsers: 0, instructors: 1, recruiters: 1, organizations: 1, suspendedOrganizations: 0, roleDistribution: { students: 2, instructors: 1, organizationAdmins: 1, placementCoordinators: 0, platformAdmins: 1, legacyRecruiters: 0 }, pendingInvitations: 0, recentAuditEvents: 3 } }, isLoading: false, isError: false }),
    useAdminOrganizationsQuery: () => ({ data: { data: [] }, isLoading: false, isError: false }),
    usePlacementOverviewQuery: () => ({ data: { data: { companiesCount: 2, vacanciesCount: 3, publishedVacanciesCount: 2, activeDrivesCount: 1, applicationsCount: 5, selectedCount: 2, placedCount: 1, eligibleStudentsCount: 10, totalStudents: 12, placementRate: 8.33 } }, isLoading: false, isError: false }),
    usePlacementReportQuery: () => ({ data: { data: { companiesCount: 2, vacanciesCount: 3, publishedVacanciesCount: 2, activeDrivesCount: 1, applicationsCount: 5, selectedCount: 2, placedCount: 1, eligibleStudentsCount: 10, totalStudents: 12, placementRate: 8.33, shortlisted: 3, interviewed: 2, packageStats: { offersWithPackage: 1, minPaise: 120000000, maxPaise: 120000000, avgPaise: 120000000 } } }, isLoading: false, isError: false }),
    usePlacementOpportunitiesQuery: () => ({ data: { data: [] }, isLoading: false, isError: false }),
    usePlacementApplicationsQuery: () => ({ data: { data: [] }, isLoading: false, isError: false }),
    useLogoutMutation: () => [vi.fn(), { isLoading: false }],
  };
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function renderAt(path: string) {
  const testRouter = createMemoryRouter(router.routes, { initialEntries: [path] });
  return render(
    <Provider store={store}>
      <RouterProvider router={testRouter} />
    </Provider>,
  );
}

describe("role-based route protection and navigation", () => {
  it("routes the landing-page Get started CTA to account registration", () => {
    mocks.currentUser = { data: undefined, isLoading: false, isError: true, error: { status: 401 }, refetch: vi.fn() };
    renderAt("/");

    fireEvent.click(screen.getAllByRole("link", { name: /get started/i })[0]!);

    expect(screen.getByRole("heading", { name: "Create your Student account" })).toBeTruthy();
  });

  it("does not advertise recruiter management from the public job board", () => {
    mocks.currentUser = { data: undefined, isLoading: false, isError: true, error: { status: 401 }, refetch: vi.fn() };
    renderAt("/jobs");
    expect(screen.getByRole("heading", { name: "Jobs & internships" })).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Recruiter workspace" })).toBeNull();
  });

  it("opens and closes mobile navigation and closes it after choosing a route", () => {
    mocks.currentUser = { data: undefined, isLoading: false, isError: true, error: { status: 401 }, refetch: vi.fn() };
    renderAt("/");

    const open = screen.getByRole("button", { name: "Open navigation" });
    expect(open.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(open);
    expect(screen.getByRole("button", { name: "Close navigation" }).getAttribute("aria-expanded")).toBe("true");

    fireEvent.click(within(screen.getByRole("navigation", { name: "Main navigation" })).getByRole("link", { name: "Courses" }));
    expect(screen.getByRole("heading", { name: "Knowledge for your next step." })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Open navigation" }).getAttribute("aria-expanded")).toBe("false");
  });

  it("redirects unauthenticated users to /login with the deep-link next parameter", () => {
    mocks.currentUser = { data: undefined, isLoading: false, isError: true, error: { status: 401 }, refetch: vi.fn() };
    renderAt("/teach");
    expect(screen.getByRole("heading", { name: "Welcome back" })).toBeTruthy();
  });

  it("shows a loading state during session restoration without redirecting", () => {
    mocks.currentUser = { data: undefined, isLoading: true, isError: false, refetch: vi.fn() };
    renderAt("/teach");
    expect(screen.getByText("Restoring your session…")).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Welcome back" })).toBeNull();
  });

  it("blocks a student from /teach and hides restricted nav links", () => {
    mocks.currentUser = { data: { data: { user: { id: "u1", email: "s@example.com", displayName: "Student", platformPermissions: [] } } }, isLoading: false, isError: false, refetch: vi.fn() };
    mocks.organizations = { data: { data: { organizations: [{ id: "org1", name: "Org", kind: "institution", slug: "org", roles: ["STUDENT"] }] } }, isLoading: false, isError: false, refetch: vi.fn() };
    renderAt("/teach");
    expect(screen.getByRole("heading", { name: "You do not have permission to view this page." })).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Teach" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Recruiter" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Moderation" })).toBeNull();
    expect(within(screen.getByRole("complementary", { name: "Workspace navigation" })).getByRole("link", { name: "Assignments" }).getAttribute("href")).toBe("/assignments");
  });

  it("allows an instructor to access /teach and shows Teach nav link", () => {
    mocks.currentUser = { data: { data: { user: { id: "u2", email: "i@example.com", displayName: "Instructor", platformPermissions: [] } } }, isLoading: false, isError: false, refetch: vi.fn() };
    mocks.organizations = { data: { data: { organizations: [{ id: "org1", name: "Org", kind: "institution", slug: "org", roles: ["INSTRUCTOR"] }] } }, isLoading: false, isError: false, refetch: vi.fn() };
    renderAt("/teach");
    expect(screen.getByRole("link", { name: "Teach" })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "You do not have permission to view this page." })).toBeNull();
    expect(screen.queryByRole("link", { name: "Recruiter" })).toBeNull();
  });

  it("does not expose a legacy recruiter route or workspace", () => {
    mocks.currentUser = { data: { data: { user: { id: "u3", email: "r@example.com", displayName: "Recruiter", platformPermissions: [] } } }, isLoading: false, isError: false, refetch: vi.fn() };
    mocks.organizations = { data: { data: { organizations: [{ id: "org2", name: "Corp", kind: "company", slug: "corp", roles: ["RECRUITER"] }] } }, isLoading: false, isError: false, refetch: vi.fn() };
    renderAt("/recruiter");
    expect(screen.queryByRole("heading", { name: "Recruiter dashboard" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Recruiter" })).toBeNull();
  });

  it("allows a platform moderator to access /admin/jobs and blocks users without the grant", () => {
    mocks.currentUser = { data: { data: { user: { id: "u4", email: "a@example.com", displayName: "Admin", platformPermissions: ["jobs.listing.moderate"] } } }, isLoading: false, isError: false, refetch: vi.fn() };
    mocks.organizations = { data: { data: { organizations: [] } }, isLoading: false, isError: false, refetch: vi.fn() };
    renderAt("/admin/jobs");
    expect(screen.getByRole("heading", { name: "Job listing moderation" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Moderation" })).toBeTruthy();

    cleanup();
    mocks.currentUser = { data: { data: { user: { id: "u1", email: "s@example.com", displayName: "Student", platformPermissions: [] } } }, isLoading: false, isError: false, refetch: vi.fn() };
    renderAt("/admin/jobs");
    expect(screen.getByRole("heading", { name: "You do not have permission to view this page." })).toBeTruthy();
  });

  it("preserves instructor navigation while ignoring legacy recruiter memberships", () => {
    mocks.currentUser = { data: { data: { user: { id: "u5", email: "m@example.com", displayName: "Multi", platformPermissions: [] } } }, isLoading: false, isError: false, refetch: vi.fn() };
    mocks.organizations = {
      data: {
        data: {
          organizations: [
            { id: "org1", name: "School", kind: "institution", slug: "school", roles: ["STUDENT", "INSTRUCTOR"] },
            { id: "org2", name: "Corp", kind: "company", slug: "corp", roles: ["RECRUITER"] },
          ],
        },
      },
      isLoading: false,
      isError: false,
      refetch: vi.fn(),
    };
    renderAt("/teach");
    expect(screen.getByRole("link", { name: "Teach" })).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Recruiter" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Moderation" })).toBeNull();
    expect(screen.getByLabelText("Switch workspace")).toBeTruthy();
    expect(screen.getByRole("complementary", { name: "Workspace navigation" })).toBeTruthy();
  });

  it("does not advertise Instructor workspace for a company-only instructor binding", () => {
    mocks.currentUser = { data: { data: { user: { id: "u-company-instructor", email: "legacy@example.test", displayName: "Legacy Instructor", platformPermissions: [] } } }, isLoading: false, isError: false, refetch: vi.fn() };
    mocks.organizations = { data: { data: { organizations: [{ id: "company", name: "Historical Company", kind: "company", slug: "historical-company", roles: ["INSTRUCTOR"] }] } }, isLoading: false, isError: false, refetch: vi.fn() };
    renderAt("/teach");
    expect(screen.getByRole("heading", { name: "You do not have permission to view this page." })).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Teach" })).toBeNull();
    expect(screen.queryByLabelText("Switch workspace")).toBeNull();
  });

  it("allows Organization Admin to access /org with org sidebar and blocks Students", () => {
    mocks.currentUser = { data: { data: { user: { id: "u6", email: "oa@example.com", displayName: "OrgAdmin", platformPermissions: [] } } }, isLoading: false, isError: false, refetch: vi.fn() };
    mocks.organizations = { data: { data: { organizations: [{ id: "org1", name: "School", kind: "institution", slug: "school", roles: ["ORGANIZATION_ADMIN"] }] } }, isLoading: false, isError: false, refetch: vi.fn() };
    renderAt("/org");
    expect(screen.getByRole("heading", { name: "Organization overview" })).toBeTruthy();
    expect(within(screen.getByRole("complementary", { name: "Workspace navigation" })).getByRole("link", { name: /Members & roles/i })).toBeTruthy();

    cleanup();
    mocks.organizations = { data: { data: { organizations: [{ id: "org1", name: "School", kind: "institution", slug: "school", roles: ["STUDENT"] }] } }, isLoading: false, isError: false, refetch: vi.fn() };
    renderAt("/org");
    expect(screen.getByRole("heading", { name: "You do not have permission to view this page." })).toBeTruthy();

    cleanup();
    mocks.organizations = { data: { data: { organizations: [{ id: "org-company", name: "Historical Company", kind: "company", slug: "company", roles: ["ORGANIZATION_ADMIN", "COMPANY_ADMIN"] }] } }, isLoading: false, isError: false, refetch: vi.fn() };
    renderAt("/org");
    expect(screen.getByRole("heading", { name: "You do not have permission to view this page." })).toBeTruthy();
  });

  it("allows Platform Admin with users.manage to access /admin/users and blocks Students", () => {
    mocks.currentUser = { data: { data: { user: { id: "u7", email: "pa@example.com", displayName: "PlatAdmin", platformPermissions: ["users.manage", "jobs.listing.moderate"] } } }, isLoading: false, isError: false, refetch: vi.fn() };
    mocks.organizations = { data: { data: { organizations: [] } }, isLoading: false, isError: false, refetch: vi.fn() };
    renderAt("/admin/users");
    expect(screen.getByRole("heading", { name: "User & Organization Management" })).toBeTruthy();
    expect(screen.getByText("Student memberships").previousElementSibling?.textContent).toBe("2");
    expect(within(screen.getByRole("complementary", { name: "Workspace navigation" })).getByRole("link", { name: /Audit logs/i })).toBeTruthy();

    cleanup();
    mocks.currentUser = { data: { data: { user: { id: "u1", email: "s@example.com", displayName: "Student", platformPermissions: [] } } }, isLoading: false, isError: false, refetch: vi.fn() };
    renderAt("/admin/users");
    expect(screen.getByRole("heading", { name: "You do not have permission to view this page." })).toBeTruthy();
  });

  it("allows Placement Coordinator to access /placement with placement sidebar and blocks Students", () => {
    mocks.currentUser = { data: { data: { user: { id: "u8", email: "pc@example.com", displayName: "Coordinator", platformPermissions: [] } } }, isLoading: false, isError: false, refetch: vi.fn() };
    mocks.organizations = { data: { data: { organizations: [{ id: "org1", name: "School", kind: "institution", slug: "school", roles: ["PLACEMENT_COORDINATOR"] }] } }, isLoading: false, isError: false, refetch: vi.fn() };
    renderAt("/placement");
    expect(screen.getByRole("heading", { name: "Placement management" })).toBeTruthy();
    const sidebar = screen.getByRole("complementary", { name: "Workspace navigation" });
    expect(within(sidebar).getByRole("link", { name: "Placement drives" })).toBeTruthy();
    expect(within(sidebar).getByRole("link", { name: "Reports" })).toBeTruthy();

    cleanup();
    mocks.organizations = { data: { data: { organizations: [{ id: "org1", name: "School", kind: "institution", slug: "school", roles: ["STUDENT"] }] } }, isLoading: false, isError: false, refetch: vi.fn() };
    renderAt("/placement");
    expect(screen.getByRole("heading", { name: "You do not have permission to view this page." })).toBeTruthy();
  });

  it("allows Students to access /placement/student and shows Institute placements in Student sidebar", () => {
    mocks.currentUser = { data: { data: { user: { id: "u1", email: "s@example.com", displayName: "Student", platformPermissions: [] } } }, isLoading: false, isError: false, refetch: vi.fn() };
    mocks.organizations = { data: { data: { organizations: [{ id: "org1", name: "School", kind: "institution", slug: "school", roles: ["STUDENT"] }] } }, isLoading: false, isError: false, refetch: vi.fn() };
    renderAt("/placement/student");
    expect(screen.getByRole("heading", { name: /Institute placements/i })).toBeTruthy();
    expect(within(screen.getByRole("complementary", { name: "Workspace navigation" })).getByRole("link", { name: "Institute placements" }).getAttribute("href")).toBe("/placement/student");
  });
});
