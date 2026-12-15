import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { CertificateCollectionPage, PublicCertificateVerificationPage } from "./certificates";

const mocks = vi.hoisted(() => ({
  myCertificates: { data: { data: [] }, isLoading: false, isError: false, refetch: vi.fn() } as unknown,
}));

vi.mock("../../services/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../services/api")>();
  return {
    ...actual,
    useMyCertificatesQuery: () => mocks.myCertificates,
  };
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("certificates", () => {
  it("renders a student's issued certificates with PDF download and verification links", () => {
    mocks.myCertificates = {
      data: {
        data: [
          {
            certificateId: "LS-CERT-1",
            status: "ISSUED",
            studentDisplayName: "Ada Learner",
            courseTitle: "TypeScript Foundations",
            organizationName: "LearnSphere Academy",
            issuerDisplayName: "Academy",
            issuedAt: "2026-12-01T00:00:00.000Z",
            completedAt: "2026-12-01T00:00:00.000Z",
            expiresAt: null,
            revokedAt: null,
            verificationCode: "vcode_123",
          },
        ],
      },
      isLoading: false,
      isError: false,
      refetch: vi.fn(),
    };
    render(<MemoryRouter><CertificateCollectionPage /></MemoryRouter>);
    expect(screen.getByRole("heading", { name: "TypeScript Foundations" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Download PDF" }).getAttribute("href")).toContain("/certificates/LS-CERT-1/pdf");
    expect(screen.getByRole("link", { name: "Verify" }).getAttribute("href")).toBe("/verify/vcode_123");
  });

  it("verifies valid and revoked certificates on the public verification route", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(JSON.stringify({
        data: {
          valid: true,
          status: "ISSUED",
          certificate: {
            certificateId: "LS-CERT-1",
            status: "ISSUED",
            studentDisplayName: "Ada Learner",
            courseTitle: "TypeScript Foundations",
            organizationName: "LearnSphere Academy",
            issuerDisplayName: "Academy",
            issuedAt: "2026-12-01T00:00:00.000Z",
            completedAt: "2026-12-01T00:00:00.000Z",
            expiresAt: null,
            revokedAt: null,
          },
        },
      }), { status: 200 }),
    );
    render(<MemoryRouter initialEntries={["/verify/valid_code"]}><Routes><Route path="/verify/:code" element={<PublicCertificateVerificationPage />} /></Routes></MemoryRouter>);
    expect(await screen.findByText("Authentic certificate · currently valid")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Ada Learner" })).toBeTruthy();

    cleanup();
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(JSON.stringify({
        data: {
          valid: false,
          status: "REVOKED",
          certificate: {
            certificateId: "LS-CERT-2",
            status: "REVOKED",
            studentDisplayName: "Ada Learner",
            courseTitle: "TypeScript Foundations",
            organizationName: "LearnSphere Academy",
            issuerDisplayName: "Academy",
            issuedAt: "2026-12-01T00:00:00.000Z",
            completedAt: "2026-12-01T00:00:00.000Z",
            expiresAt: null,
            revokedAt: "2026-12-02T00:00:00.000Z",
          },
        },
      }), { status: 200 }),
    );
    render(<MemoryRouter initialEntries={["/verify/revoked_code"]}><Routes><Route path="/verify/:code" element={<PublicCertificateVerificationPage />} /></Routes></MemoryRouter>);
    await waitFor(() => expect(screen.getByText("Certificate revoked")).toBeTruthy());
  });
});
