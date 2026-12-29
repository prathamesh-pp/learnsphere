import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { Provider } from "react-redux";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { store } from "../store";
import { PlacementDashboardPage, StudentPlacementPage } from "./placement";

const mocks = vi.hoisted(() => ({
  organizations: [
    { id: "org1", name: "LearnSphere Institute", kind: "institution", slug: "ls-inst", roles: ["PLACEMENT_COORDINATOR"] },
  ] as Array<{ id: string; name: string; kind: string; slug: string; roles: string[] }>,
  overview: {
    companies: 3,
    activeVacancies: 4,
    activeDrives: 1,
    applications: 6,
    selected: 2,
    placed: 1,
    eligibleStudents: 15,
    totalStudents: 20,
    placementRate: 5,
  },
  report: {
    companies: 3,
    activeVacancies: 4,
    activeDrives: 1,
    applications: 6,
    selected: 2,
    placed: 1,
    eligibleStudents: 15,
    totalStudents: 20,
    placementRate: 5,
    shortlisted: 4,
    interviewed: 3,
    packageStats: { offersWithPackage: 1, minPaise: 120000000, maxPaise: 120000000, avgPaise: 120000000 },
  },
  opportunities: [
    {
      id: "vac-1",
      title: "Graduate Engineer",
      description: "Entry-level role",
      employmentType: "full_time",
      opportunityType: "JOB",
      location: "Bengaluru",
      workMode: "hybrid",
      skills: ["TypeScript"],
      applicationDeadline: null,
      company: { displayName: "Acme Tech", industry: "Software", website: null, headquarters: "Bengaluru" },
      eligible: true,
      eligibilityReasons: [],
      application: null,
    },
    {
      id: "vac-2",
      title: "Data Analyst",
      description: "Analytics role",
      employmentType: "full_time",
      opportunityType: "JOB",
      location: "Pune",
      workMode: "onsite",
      skills: ["SQL"],
      applicationDeadline: null,
      company: { displayName: "Beta Corp", industry: "Analytics", website: null, headquarters: "Pune" },
      eligible: false,
      eligibilityReasons: ["Minimum CGPA: 8."],
      application: null,
    },
  ],
  applySpy: vi.fn(async (_payload: unknown) => ({ data: { id: "app-1" } })),
  companyCreateSpy: vi.fn(async (_payload: unknown) => ({ data: { id: "company-1" } })),
}));

vi.mock("../services/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../services/api")>();
  const noopMutation = () => [vi.fn(async () => ({ data: {} })), { isLoading: false }] as const;
  return {
    ...actual,
    useMyOrganizationsQuery: () => ({ data: { data: { organizations: mocks.organizations } }, isLoading: false, isError: false, refetch: vi.fn() }),
    usePlacementOverviewQuery: () => ({ data: { data: mocks.overview }, isLoading: false, isError: false, refetch: vi.fn() }),
    usePlacementReportQuery: () => ({ data: { data: mocks.report }, isLoading: false, isError: false, refetch: vi.fn() }),
    usePlacementCompaniesQuery: () => ({ data: { data: [] }, isLoading: false, isError: false }),
    usePlacementVacanciesQuery: () => ({ data: { data: [] }, isLoading: false, isError: false }),
    usePlacementDrivesQuery: () => ({ data: { data: [] }, isLoading: false, isError: false }),
    usePlacementStudentsQuery: () => ({ data: { data: [{ studentId: "s1", displayName: "Asha Rao", email: "asha@inst.test", academicProfile: { graduationYear: 2026, cgpa: 8.5, percentage: 85, activeBacklogs: 0, skills: ["TypeScript"] }, batches: [] }] }, isLoading: false, isError: false }),
    usePlacementCoordinatorApplicationsQuery: () => ({ data: { data: [] }, isLoading: false, isError: false }),
    usePlacementInterviewsQuery: () => ({ data: { data: [] }, isLoading: false, isError: false }),
    usePlacementOpportunitiesQuery: () => ({ data: { data: mocks.opportunities }, isLoading: false, isError: false, refetch: vi.fn() }),
    usePlacementApplicationsQuery: () => ({ data: { data: [] }, isLoading: false, isError: false, refetch: vi.fn() }),
    useCreatePlacementCompanyMutation: () => [(payload: unknown) => ({ unwrap: () => mocks.companyCreateSpy(payload) }), { isLoading: false }],
    useUpdatePlacementCompanyLinkMutation: noopMutation,
    useCreatePlacementVacancyMutation: noopMutation,
    usePlacementVacancyActionMutation: noopMutation,
    useCreatePlacementDriveMutation: noopMutation,
    useUpdatePlacementDriveStatusMutation: noopMutation,
    useUpdatePlacementApplicationStatusMutation: noopMutation,
    useRecordPlacementOutcomeMutation: noopMutation,
    useSchedulePlacementInterviewMutation: noopMutation,
    useUpdatePlacementInterviewMutation: noopMutation,
    useSavePlacementProfileMutation: noopMutation,
    useApplyToJobMutation: () => [
      (payload: unknown) => ({ unwrap: () => mocks.applySpy(payload) }),
      { isLoading: false },
    ],
  };
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("PlacementDashboardPage", () => {
  it("renders placement KPIs and switches across coordinator tabs", () => {
    mocks.organizations = [
      { id: "org1", name: "LearnSphere Institute", kind: "institution", slug: "ls-inst", roles: ["PLACEMENT_COORDINATOR"] },
    ];
    render(
      <Provider store={store}>
        <MemoryRouter initialEntries={["/placement"]}>
          <PlacementDashboardPage />
        </MemoryRouter>
      </Provider>,
    );

    expect(screen.getByRole("heading", { name: "Placement management" })).toBeTruthy();
    expect(screen.getByText("Active vacancies")).toBeTruthy();
    cleanup();
    render(<Provider store={store}><MemoryRouter initialEntries={["/placement?tab=students"]}><PlacementDashboardPage /></MemoryRouter></Provider>);
    expect(screen.getByText(/Asha Rao/)).toBeTruthy();
    cleanup();
    render(<Provider store={store}><MemoryRouter initialEntries={["/placement?tab=reports"]}><PlacementDashboardPage /></MemoryRouter></Provider>);
    expect(screen.getByRole("heading", { name: "Placement outcomes & package report" })).toBeTruthy();
  });

  it("shows no-access state when user has no coordinator or org admin institution role", () => {
    mocks.organizations = [
      { id: "org1", name: "LearnSphere Institute", kind: "institution", slug: "ls-inst", roles: ["STUDENT"] },
    ];
    render(
      <Provider store={store}>
        <MemoryRouter initialEntries={["/placement"]}>
          <PlacementDashboardPage />
        </MemoryRouter>
      </Provider>,
    );

    expect(screen.getByRole("heading", { name: "Placement workspace unavailable" })).toBeTruthy();
  });

  it("creates an institute-owned company profile without a company account", async () => {
    mocks.organizations = [
      { id: "org1", name: "LearnSphere Institute", kind: "institution", slug: "ls-inst", roles: ["PLACEMENT_COORDINATOR"] },
    ];
    render(<Provider store={store}><MemoryRouter initialEntries={["/placement?tab=companies"]}><PlacementDashboardPage /></MemoryRouter></Provider>);
    fireEvent.change(screen.getByLabelText("Company name"), { target: { value: "Northstar Labs" } });
    fireEvent.change(screen.getByLabelText("Industry"), { target: { value: "Software" } });
    fireEvent.click(screen.getByRole("button", { name: "Add company" }));
    expect(mocks.companyCreateSpy).toHaveBeenCalledWith(expect.objectContaining({
      organizationId: "org1",
      body: expect.objectContaining({ companyName: "Northstar Labs", industry: "Software" }),
    }));
    expect(mocks.companyCreateSpy.mock.calls[0]?.[0]).not.toHaveProperty("companyProfileId");
  });
});

describe("StudentPlacementPage", () => {
  it("renders eligible and ineligible opportunities with reasons and submits eligible applications", async () => {
    mocks.organizations = [
      { id: "org1", name: "LearnSphere Institute", kind: "institution", slug: "ls-inst", roles: ["STUDENT"] },
    ];
    render(
      <Provider store={store}>
        <MemoryRouter initialEntries={["/placement/student"]}>
          <StudentPlacementPage />
        </MemoryRouter>
      </Provider>,
    );

    expect(screen.getByText("Graduate Engineer")).toBeTruthy();
    expect(screen.getByText("Eligible to apply")).toBeTruthy();
    expect(screen.getByText("Data Analyst")).toBeTruthy();
    expect(screen.getByText("Minimum CGPA: 8.")).toBeTruthy();

    const applyButtons = screen.getAllByRole("button", { name: "Apply" });
    expect(applyButtons[0]!.hasAttribute("disabled")).toBe(false);
    expect(applyButtons[1]!.hasAttribute("disabled")).toBe(true);

    fireEvent.click(applyButtons[0]!);
    expect(mocks.applySpy).toHaveBeenCalledWith({ jobId: "vac-1", coverLetter: "", answers: [] });
  });
});
