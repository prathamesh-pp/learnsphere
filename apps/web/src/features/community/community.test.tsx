import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Provider } from "react-redux";
import { MemoryRouter } from "react-router-dom";
import { CommunityPage } from "./community";
import { store } from "../../store";

const mocks = vi.hoisted(() => ({
  sendConnection: vi.fn(),
}));

vi.mock("../../services/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../services/api")>();
  return {
    ...actual,
    useCurrentUserQuery: () => ({ data: { data: { user: { id: "self-1", email: "self@example.com", displayName: "Self User" } } }, isLoading: false, isError: false }),
    useSocialFeedQuery: () => ({ data: { data: { items: [], hasMore: false, nextCursor: null } }, isLoading: false, isError: false }),
    useLazySocialFeedQuery: () => [vi.fn(), { isFetching: false }],
    useSocialProfileQuery: () => ({ data: { data: { profile: null } }, isLoading: false, isError: false }),
    useSocialCommunitiesQuery: () => ({ data: { data: [] }, isLoading: false, isError: false }),
    useSocialNotificationsQuery: () => ({ data: { data: { items: [], unreadCount: 0 } }, isLoading: false, isError: false }),
    useSocialNotificationPreferencesQuery: () => ({ data: { data: {} }, isLoading: false, isError: false }),
    useSocialPeopleQuery: () => ({
      data: {
        data: [
          { id: "self-1", displayName: "Self User" },
          { id: "u-new", displayName: "New Peer" },
          { id: "u-pending", displayName: "Pending Peer" },
          { id: "u-connected", displayName: "Connected Peer" },
        ],
      },
      isLoading: false,
      isError: false,
    }),
    useSocialConnectionRequestsQuery: () => ({ data: { data: [] }, isLoading: false, isError: false, refetch: vi.fn() }),
    useSocialConnectionsQuery: () => ({
      data: {
        data: {
          outgoing: [{ id: "req-1", createdAt: "2026-12-01T00:00:00.000Z", user: { id: "u-pending", displayName: "Pending Peer" } }],
          connections: [{ id: "conn-1", createdAt: "2026-12-01T00:00:00.000Z", user: { id: "u-connected", displayName: "Connected Peer" } }],
        },
      },
      isLoading: false,
      isError: false,
      refetch: vi.fn(),
    }),
    useSendSocialConnectionRequestMutation: () => [mocks.sendConnection, { isLoading: false }],
    useRespondSocialConnectionMutation: () => [vi.fn(), { isLoading: false }],
    useRemoveSocialConnectionMutation: () => [vi.fn(), { isLoading: false }],
  };
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("community connection initiation", () => {
  it("shows Connect, Pending, Connected states and sends a connection request", async () => {
    mocks.sendConnection.mockReturnValue({ unwrap: () => Promise.resolve({ data: { id: "req-2", status: "pending" } }) });
    render(<Provider store={store}><MemoryRouter initialEntries={["/community"]}><CommunityPage /></MemoryRouter></Provider>);
    fireEvent.click(screen.getByRole("button", { name: "Connections" }));

    expect(screen.getByRole("heading", { name: "Find people" })).toBeTruthy();
    expect(screen.getAllByText("Pending").length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText("Connected")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Connect" }));
    await waitFor(() => expect(mocks.sendConnection).toHaveBeenCalledWith("u-new"));
    expect(await screen.findByText("Connection request sent.")).toBeTruthy();
  });
});
