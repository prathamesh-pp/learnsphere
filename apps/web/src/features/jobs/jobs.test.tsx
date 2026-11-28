import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";

const state = vi.hoisted(() => ({ filters: [] as unknown[], search: vi.fn(), lazy: vi.fn() }));
vi.mock("../../services/api", () => ({
  useJobSearchQuery: (filters: unknown) => { state.filters.push(filters); return { data: { data: { items: [], count: 0, hasMore: false, nextCursor: null } }, isLoading: false, isError: false, refetch: vi.fn() }; },
  useLazyJobSearchQuery: () => [state.lazy, { isFetching: false, isError: false }],
}));
import { JobBoardPage } from "./jobs";

afterEach(() => { cleanup(); state.filters.length = 0; state.search.mockClear(); });

describe("job board", () => {
  it("renders a useful empty state and submits bounded filter values to the API query", () => {
    render(<MemoryRouter><JobBoardPage /></MemoryRouter>);
    expect(screen.getByRole("heading", { name: "No matching opportunities" })).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Location"), { target: { value: "Pune" } });
    fireEvent.change(screen.getByLabelText("Work mode"), { target: { value: "remote" } });
    fireEvent.change(screen.getByLabelText("Posted within days"), { target: { value: "30" } });
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    expect(state.filters.at(-1)).toMatchObject({ location: "Pune", workMode: "remote", postedWithinDays: 30, limit: 20 });
  });
});
