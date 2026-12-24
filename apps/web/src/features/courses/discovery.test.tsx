import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { CourseDiscoveryPage } from "./discovery";

const mocks = vi.hoisted(() => ({
  discover: vi.fn(),
  result: { data: { data: { items: [], total: 0, pages: 0 } }, isLoading: false, isError: false } as unknown,
}));

vi.mock("../../services/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../services/api")>();
  return {
    ...actual,
    useDiscoverCoursesQuery: (query: unknown) => { mocks.discover(query); return mocks.result; },
    usePublishedCourseQuery: () => ({ data: undefined, isLoading: false, isError: false }),
    useAddCartItemMutation: () => [vi.fn(), { isLoading: false, isError: false }],
  };
});

function renderDiscovery() {
  return render(<MemoryRouter><CourseDiscoveryPage /></MemoryRouter>);
}

describe("course discovery", () => {
  beforeEach(() => {
    mocks.discover.mockClear();
    mocks.result = { data: { data: { items: [], total: 0, pages: 0 } }, isLoading: false, isError: false };
  });

  it("requests the initial catalog without empty optional filters and renders its empty state", () => {
    renderDiscovery();

    expect(mocks.discover).toHaveBeenCalledWith({ sort: "newest", page: 1, limit: 12 });
    expect(screen.getByRole("heading", { name: "No courses published yet" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Clear filters" })).toBeNull();
  });

  it("sends populated search and zero-price filters while omitting the other empty fields", () => {
    renderDiscovery();

    fireEvent.change(screen.getByLabelText("Search courses"), { target: { value: "  Python  " } });
    fireEvent.change(screen.getByLabelText("Min price (INR)"), { target: { value: "0" } });

    expect(mocks.discover).toHaveBeenLastCalledWith({ q: "Python", minPricePaise: 0, sort: "newest", page: 1, limit: 12 });
  });

  it("shows a filter-specific empty state with a clear action when filters return no courses", () => {
    renderDiscovery();
    fireEvent.change(screen.getByLabelText("Category"), { target: { value: "Design" } });

    expect(screen.getByRole("heading", { name: "No courses match these filters" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Clear filters" })).toBeTruthy();
  });
});
