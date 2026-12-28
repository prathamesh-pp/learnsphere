import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { LoginPage, RegisterPage } from "./auth";

const mocks = vi.hoisted(() => ({ login: vi.fn(), register: vi.fn(), currentUser: vi.fn() }));

vi.mock("../services/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../services/api")>();
  return {
    ...actual,
    useLoginMutation: () => [mocks.login, { isLoading: false, isError: false }],
    useRegisterMutation: () => [mocks.register, { isLoading: false, isError: false }],
    useLazyCurrentUserQuery: () => [mocks.currentUser, { isLoading: false, isError: false }],
  };
});

afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe("password-first login", () => {
  it("does not ask for an authenticator code unless the server confirms MFA is enabled", async () => {
    mocks.login.mockResolvedValueOnce({ error: { data: { error: { code: "MFA_REQUIRED", message: "MFA required" } } } });
    mocks.login.mockResolvedValueOnce({ data: { user: { id: "u1" } } });
    render(<MemoryRouter initialEntries={["/login"]}><Routes><Route path="/login" element={<LoginPage />} /><Route path="/dashboard" element={<p>Dashboard</p>} /></Routes></MemoryRouter>);
    expect(screen.queryByLabelText("Authenticator code")).toBeNull();
    fireEvent.change(screen.getByLabelText("Email address"), { target: { value: "ada@example.test" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "correct-password-123" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    await screen.findByText(/Multi-factor authentication is enabled/);
    expect(mocks.login).toHaveBeenLastCalledWith({ email: "ada@example.test", password: "correct-password-123" });
    fireEvent.change(screen.getByLabelText("Authenticator code"), { target: { value: "123456" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    await waitFor(() => expect(mocks.login).toHaveBeenLastCalledWith({ email: "ada@example.test", password: "correct-password-123", totpCode: "123456" }));
    expect(await screen.findByText("Dashboard")).toBeTruthy();
  });
});

describe("student-only public registration", () => {
  it("collects full name, email, password, confirm password without role selection and redirects to student dashboard", async () => {
    mocks.register.mockResolvedValueOnce({ data: { message: "Accepted" } });
    mocks.currentUser.mockReturnValueOnce({ unwrap: () => Promise.resolve({ data: { user: { id: "u1", email: "grace@example.test", displayName: "Grace Hopper" } } }) });
    render(
      <MemoryRouter initialEntries={["/register"]}>
        <Routes>
          <Route path="/register" element={<RegisterPage />} />
          <Route path="/dashboard" element={<p>Student Dashboard</p>} />
        </Routes>
      </MemoryRouter>,
    );
    expect(screen.queryByRole("radio", { name: /Instructor/i })).toBeNull();
    expect(screen.queryByRole("radio", { name: /Recruiter/i })).toBeNull();
    expect(screen.queryByText(/Platform Admin/i)).toBeNull();
    expect(screen.getByText(/Contact the LearnSphere administration team for authorized access/i)).toBeTruthy();

    fireEvent.change(screen.getByLabelText("Full name"), { target: { value: "Grace Hopper" } });
    fireEvent.change(screen.getByLabelText("Email address"), { target: { value: "grace@example.test" } });
    fireEvent.change(screen.getByLabelText(/^Password/i), { target: { value: "very-strong-password-123" } });
    fireEvent.change(screen.getByLabelText("Confirm password"), { target: { value: "different-password-123" } });
    fireEvent.click(screen.getByRole("button", { name: "Create Student Account" }));
    expect(await screen.findByText("Passwords do not match.")).toBeTruthy();
    expect(mocks.register).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText("Confirm password"), { target: { value: "very-strong-password-123" } });
    fireEvent.click(screen.getByRole("button", { name: "Create Student Account" }));

    await waitFor(() =>
      expect(mocks.register).toHaveBeenCalledWith({
        email: "grace@example.test",
        displayName: "Grace Hopper",
        password: "very-strong-password-123",
      }),
    );
    expect(await screen.findByText("Student Dashboard")).toBeTruthy();
    expect(mocks.currentUser).toHaveBeenCalledOnce();
    expect(mocks.login).not.toHaveBeenCalled();
  });

  it("keeps duplicate registration generic without attempting password login", async () => {
    mocks.register.mockResolvedValueOnce({ data: { message: "Accepted" } });
    mocks.currentUser.mockReturnValueOnce({ unwrap: () => Promise.reject({ status: 401 }) });
    render(
      <MemoryRouter initialEntries={["/register"]}>
        <Routes>
          <Route path="/register" element={<RegisterPage />} />
          <Route path="/login" element={<p>Sign in</p>} />
        </Routes>
      </MemoryRouter>,
    );
    fireEvent.change(screen.getByLabelText("Full name"), { target: { value: "Grace Hopper" } });
    fireEvent.change(screen.getByLabelText("Email address"), { target: { value: "grace@example.test" } });
    fireEvent.change(screen.getByLabelText(/^Password/i), { target: { value: "very-strong-password-123" } });
    fireEvent.change(screen.getByLabelText("Confirm password"), { target: { value: "very-strong-password-123" } });
    fireEvent.click(screen.getByRole("button", { name: "Create Student Account" }));

    expect(await screen.findByRole("heading", { name: "Request received" })).toBeTruthy();
    expect(mocks.login).not.toHaveBeenCalled();
    expect(screen.queryByText("Sign in")).toBeNull();
  });
});
