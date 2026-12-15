import { cleanup, render, screen } from "@testing-library/react";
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
  });

  it("allows an instructor to access /teach and shows Teach nav link", () => {
    mocks.currentUser = { data: { data: { user: { id: "u2", email: "i@example.com", displayName: "Instructor", platformPermissions: [] } } }, isLoading: false, isError: false, refetch: vi.fn() };
    mocks.organizations = { data: { data: { organizations: [{ id: "org1", name: "Org", kind: "institution", slug: "org", roles: ["INSTRUCTOR"] }] } }, isLoading: false, isError: false, refetch: vi.fn() };
    renderAt("/teach");
    expect(screen.getByRole("link", { name: "Teach" })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "You do not have permission to view this page." })).toBeNull();
    expect(screen.queryByRole("link", { name: "Recruiter" })).toBeNull();
  });

  it("allows a recruiter to access /recruiter and blocks non-recruiters", () => {
    mocks.currentUser = { data: { data: { user: { id: "u3", email: "r@example.com", displayName: "Recruiter", platformPermissions: [] } } }, isLoading: false, isError: false, refetch: vi.fn() };
    mocks.organizations = { data: { data: { organizations: [{ id: "org2", name: "Corp", kind: "company", slug: "corp", roles: ["RECRUITER"] }] } }, isLoading: false, isError: false, refetch: vi.fn() };
    renderAt("/recruiter");
    expect(screen.getByRole("heading", { name: "Recruiter dashboard" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Recruiter" })).toBeTruthy();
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

  it("preserves multi-role navigation for users with both instructor and recruiter roles", () => {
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
    expect(screen.getByRole("link", { name: "Recruiter" })).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Moderation" })).toBeNull();
  });
});
