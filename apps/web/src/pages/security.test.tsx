import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { SecuritySettingsPage } from "./security";
import { ForgotPasswordPage, ResetPasswordPage } from "./auth";

const mocks = vi.hoisted(() => ({
  mfaStatus: { data: { data: { enabled: false } }, isLoading: false, isError: false, refetch: vi.fn() } as unknown,
  beginSetup: vi.fn(),
  confirmSetup: vi.fn(),
  disableMfa: vi.fn(),
  rotateSession: vi.fn(),
  requestRecovery: vi.fn(),
  confirmRecovery: vi.fn(),
}));

vi.mock("../services/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../services/api")>();
  return {
    ...actual,
    useCurrentUserQuery: () => ({ data: { data: { user: { id: "u1", email: "ada@example.com", displayName: "Ada" } } }, isLoading: false, isError: false, refetch: vi.fn() }),
    useMfaStatusQuery: () => mocks.mfaStatus,
    useBeginMfaSetupMutation: () => [mocks.beginSetup, { isLoading: false }],
    useConfirmMfaSetupMutation: () => [mocks.confirmSetup, { isLoading: false }],
    useDisableMfaMutation: () => [mocks.disableMfa, { isLoading: false }],
    useRotateSessionMutation: () => [mocks.rotateSession, { isLoading: false }],
    useRequestAccountRecoveryMutation: () => [mocks.requestRecovery, { isLoading: false, isError: false }],
    useConfirmAccountRecoveryMutation: () => [mocks.confirmRecovery, { isLoading: false, isError: false }],
  };
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("security settings and password recovery", () => {
  it("initiates and confirms TOTP MFA setup and rotates session", async () => {
    mocks.beginSetup.mockReturnValue({ unwrap: () => Promise.resolve({ data: { secret: "JBSWY3DPEHPK3PXP", otpauthUri: "otpauth://totp/LearnSphere:ada@example.com?secret=JBSWY3DPEHPK3PXP" } }) });
    mocks.confirmSetup.mockReturnValue({ unwrap: () => Promise.resolve({ data: { enabled: true, recoveryCodes: ["CODE-1111", "CODE-2222"] } }) });
    mocks.rotateSession.mockReturnValue({ unwrap: () => Promise.resolve(undefined) });

    render(<MemoryRouter><SecuritySettingsPage /></MemoryRouter>);
    expect(screen.getByText("MFA disabled")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Set up authenticator app" }));
    expect(await screen.findByText("JBSWY3DPEHPK3PXP")).toBeTruthy();

    fireEvent.change(screen.getByLabelText("6-digit verification code"), { target: { value: "123456" } });
    fireEvent.click(screen.getByRole("button", { name: "Confirm and enable MFA" }));
    expect(await screen.findByText("CODE-1111")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Sign in with MFA" })).toBeTruthy();

    cleanup();
    render(<MemoryRouter><SecuritySettingsPage /></MemoryRouter>);
    fireEvent.click(screen.getByRole("button", { name: "Rotate session" }));
    await waitFor(() => expect(mocks.rotateSession).toHaveBeenCalledOnce());
    expect(await screen.findByText("Your active session token has been rotated.")).toBeTruthy();
  });

  it("shows error when TOTP confirmation fails", async () => {
    mocks.beginSetup.mockReturnValue({ unwrap: () => Promise.resolve({ data: { secret: "SECRET", otpauthUri: "otpauth://totp/LearnSphere" } }) });
    mocks.confirmSetup.mockReturnValue({ unwrap: () => Promise.reject({ data: { error: { message: "The MFA setup could not be confirmed." } } }) });

    render(<MemoryRouter><SecuritySettingsPage /></MemoryRouter>);
    fireEvent.click(screen.getByRole("button", { name: "Set up authenticator app" }));
    await screen.findByText("SECRET");
    fireEvent.change(screen.getByLabelText("6-digit verification code"), { target: { value: "000000" } });
    fireEvent.click(screen.getByRole("button", { name: "Confirm and enable MFA" }));
    expect((await screen.findByRole("alert")).textContent).toContain("The MFA setup could not be confirmed.");
  });

  it("requires password and a valid factor to disable optional MFA", async () => {
    mocks.mfaStatus = { data: { data: { enabled: true, required: false } }, isLoading: false, isError: false, refetch: vi.fn() };
    mocks.disableMfa.mockReturnValue({ unwrap: () => Promise.resolve({ data: { enabled: false, sessionsRevoked: true } }) });
    render(<MemoryRouter initialEntries={["/security"]}><Routes><Route path="/security" element={<SecuritySettingsPage />} /><Route path="/login" element={<p>Sign in again</p>} /></Routes></MemoryRouter>);
    fireEvent.click(screen.getByRole("button", { name: "Disable MFA" }));
    expect(screen.getByLabelText("Password")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "a-long-test-password" } });
    fireEvent.change(screen.getByLabelText("Authenticator code"), { target: { value: "123456" } });
    fireEvent.click(screen.getByRole("button", { name: "Confirm and disable MFA" }));
    await waitFor(() => expect(mocks.disableMfa).toHaveBeenCalledWith({ password: "a-long-test-password", totpCode: "123456" }));
    expect(await screen.findByText("Sign in again")).toBeTruthy();
  });

  it("requests and confirms password recovery via token link", async () => {
    mocks.requestRecovery.mockResolvedValue({ data: { message: "If an account exists for that email, recovery instructions have been sent." } });
    mocks.confirmRecovery.mockResolvedValue({ data: { reset: true } });

    render(<MemoryRouter><ForgotPasswordPage /></MemoryRouter>);
    fireEvent.change(screen.getByLabelText("Email address"), { target: { value: "ada@example.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Request recovery" }));
    expect(await screen.findByText("If an account exists for that email, recovery instructions have been sent.")).toBeTruthy();

    cleanup();
    render(
      <MemoryRouter initialEntries={["/reset-password?token=valid_token_1234567890"]}>
        <Routes><Route path="/reset-password" element={<ResetPasswordPage />} /></Routes>
      </MemoryRouter>,
    );
    fireEvent.change(screen.getByLabelText(/New password/i), { target: { value: "new-strong-password-123" } });
    fireEvent.click(screen.getByRole("button", { name: "Reset password" }));
    expect(await screen.findByRole("heading", { name: "Password updated" })).toBeTruthy();
  });
});
