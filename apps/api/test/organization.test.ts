import assert from "node:assert/strict";
import test from "node:test";
import { rolesAllow } from "../src/authorization/organization-policy.js";
import { acceptInvitationSchema, createOrganizationSchema, invitationSchema, memberRolesSchema } from "../src/validators/organization.validators.js";
import { requirePrivilegedMfa } from "../src/middleware/organization-authorization.middleware.js";
import { loadConfig } from "../src/config/env.js";
import { adminInviteSchema, onboardingSubmitSchema, registrationSchema } from "../src/validators/auth.validators.js";
import { ASSIGNABLE_ORGANIZATION_ROLES } from "@lms/shared";
import { PrismaOrganizationError, PrismaOrganizationService } from "../src/services/prisma-organization.service.js";
import type { PrismaClient } from "@prisma/client";

test("organization permission bundles are scoped and never include platform administration", () => {
  assert.equal(rolesAllow(["STUDENT"], "organization.read"), true);
  assert.equal(rolesAllow(["STUDENT"], "member.invite"), false);
  assert.equal(rolesAllow(["STUDENT"], "organization.members.read"), false);
  assert.equal(rolesAllow(["INSTRUCTOR"], "organization.certificates.read"), false);
  assert.equal(rolesAllow(["ORGANIZATION_ADMIN"], "member.manage"), true);
  assert.equal(rolesAllow(["ORGANIZATION_ADMIN"], "organization.members.read"), true);
  assert.equal(rolesAllow(["ORGANIZATION_ADMIN"], "organization.certificates.read"), true);
  assert.equal(rolesAllow(["ORGANIZATION_ADMIN"], "platform.case.manage"), false);
  assert.equal(rolesAllow(["PLATFORM_ADMIN"], "member.manage"), false);
  assert.equal(rolesAllow(["INSTRUCTOR"], "batch.read"), true);
  assert.equal(rolesAllow(["INSTRUCTOR"], "batch.manage"), false);
  assert.equal(rolesAllow(["STUDENT"], "batch.read"), true);
});

test("legacy recruitment and company roles remain readable but have no active permissions", () => {
  assert.equal(rolesAllow(["RECRUITER"], "applications.manage"), false);
  assert.equal(rolesAllow(["RECRUITER"], "company.profile.manage"), false);
  assert.equal(rolesAllow(["HIRING_MANAGER"], "interviews.manage"), false);
  assert.equal(rolesAllow(["RECRUITMENT_REVIEWER"], "applications.read"), false);
  assert.equal(rolesAllow(["RECRUITMENT_REVIEWER"], "applications.manage"), false);
  assert.equal(rolesAllow(["RECRUITMENT_ADMIN"], "company.profile.manage"), false);
  assert.equal(rolesAllow(["RECRUITMENT_ADMIN"], "jobs.listing.moderate"), false);
  assert.equal(rolesAllow(["COMPANY_ADMIN"], "jobs.manage"), false);
  assert.equal(rolesAllow(["COMPANY_ADMIN"], "placement.manage"), false);
});

test("placement coordinator permissions are institute-scoped and separate from company and platform administration", () => {
  assert.equal(rolesAllow(["PLACEMENT_COORDINATOR"], "placement.manage"), true);
  assert.equal(rolesAllow(["PLACEMENT_COORDINATOR"], "placement.applications.manage"), true);
  assert.equal(rolesAllow(["PLACEMENT_COORDINATOR"], "jobs.manage"), false);
  assert.equal(rolesAllow(["PLACEMENT_COORDINATOR"], "organization.manage"), false);
  assert.equal(rolesAllow(["PLACEMENT_COORDINATOR"], "platform.users.manage"), false);
  assert.equal(rolesAllow(["RECRUITER"], "placement.manage"), false);
  assert.equal(rolesAllow(["ORGANIZATION_ADMIN"], "placement.manage"), true);
});

test("organization creation denies sessions without recent MFA", async () => {
  const middleware = requirePrivilegedMfa(loadConfig({ NODE_ENV: "test", DATABASE_URL: "postgresql://test:test@127.0.0.1:5432/lms_platform_test", MFA_ENCRYPTION_KEY: Buffer.alloc(32, 1).toString("base64url") }));
  let status = 0; let body: unknown;
  await middleware({ authContext: { userId: "user", sessionId: "session", csrfTokenHash: "hash", mfaVerified: false } } as never, { status(value: number) { status = value; return this; }, json(value: unknown) { body = value; return this; } } as never, (() => undefined) as never);
  assert.equal(status, 403);
  assert.deepEqual(body, { error: { code: "MFA_REQUIRED", message: "Recent multi-factor verification is required." } });
  status = 0; body = undefined;
  await middleware({ authContext: { userId: "user", sessionId: "session", csrfTokenHash: "hash", mfaVerified: true, mfaVerifiedAt: new Date(Date.now() - 301_000) } } as never, { status(value: number) { status = value; return this; }, json(value: unknown) { body = value; return this; } } as never, (() => undefined) as never);
  assert.equal(status, 403);
  assert.deepEqual(body, { error: { code: "MFA_REQUIRED", message: "Recent multi-factor verification is required." } });
});

test("organization validators reject client supplied privilege or unknown fields", () => {
  assert.equal(createOrganizationSchema.safeParse({ name: "School", slug: "school", kind: "institution", role: "PLATFORM_ADMIN" }).success, false);
  assert.equal(createOrganizationSchema.safeParse({ name: "School", slug: "school", kind: "institution", tenantId: "attacker" }).success, false);
  assert.equal(invitationSchema.safeParse({ email: "a@example.test", roles: ["PLATFORM_ADMIN"] }).success, false);
  assert.equal(invitationSchema.safeParse({ email: "a@example.test", roles: ["PLACEMENT_COORDINATOR"] }).success, true);
  assert.equal(invitationSchema.safeParse({ email: "a@example.test", roles: ["RECRUITER"] }).success, false);
  assert.equal(invitationSchema.safeParse({ email: "a@example.test", roles: ["COMPANY_ADMIN"] }).success, false);
  assert.equal(memberRolesSchema.safeParse({ roles: ["PLATFORM_ADMIN"] }).success, false);
  assert.equal(memberRolesSchema.safeParse({ roles: ["PLACEMENT_COORDINATOR"] }).success, true);
  assert.equal(acceptInvitationSchema.safeParse({ token: "short" }).success, false);
});

test("public signup and onboarding cannot create legacy recruitment or company roles", () => {
  assert.deepEqual(ASSIGNABLE_ORGANIZATION_ROLES, ["STUDENT", "INSTRUCTOR", "PLACEMENT_COORDINATOR", "ORGANIZATION_ADMIN"]);
  assert.equal(registrationSchema.safeParse({ email: "legacy@example.test", displayName: "Legacy", password: "a-long-test-password", role: "RECRUITER" }).success, false);
  assert.equal(registrationSchema.safeParse({ email: "legacy@example.test", displayName: "Legacy", password: "a-long-test-password", role: "COMPANY_ADMIN" }).success, false);
  const organizationId = "0123456789abcdef01234567";
  assert.equal(adminInviteSchema.safeParse({ organizationId, email: "legacy@example.test", roles: ["RECRUITER"] }).success, false);
  assert.equal(adminInviteSchema.safeParse({ organizationId, email: "legacy@example.test", roles: ["COMPANY_ADMIN"] }).success, false);
  assert.equal(adminInviteSchema.safeParse({ organizationId, email: "active@example.test", roles: ["PLACEMENT_COORDINATOR"] }).success, true);
  assert.equal(onboardingSubmitSchema.safeParse({ type: "RECRUITER", details: {} }).success, false);
  assert.equal(onboardingSubmitSchema.safeParse({ type: "ORGANIZATION", details: { name: "Company", slug: "company", kind: "company" } }).success, false);
});

test("service role assignment rejects legacy roles before persistence", async () => {
  const prisma = { $transaction: async () => { throw new Error("Forbidden roles must be rejected before opening a transaction."); } } as unknown as PrismaClient;
  const service = new PrismaOrganizationService(prisma);
  for (const role of ["RECRUITER", "COMPANY_ADMIN"] as const) {
    await assert.rejects(
      service.createInvitation("actor", "0123456789abcdef01234567", "legacy@example.test", [role], "req-test"),
      (error: unknown) => error instanceof PrismaOrganizationError && error.code === "ROLE_NOT_ASSIGNABLE",
    );
    await assert.rejects(
      service.updateMemberRoles("actor", "0123456789abcdef01234567", "target", [role], "req-test"),
      (error: unknown) => error instanceof PrismaOrganizationError && error.code === "ROLE_NOT_ASSIGNABLE",
    );
  }
});

test("batch validators constrain batch details and member assignments", async () => {
  const { createBatchSchema, assignBatchMemberSchema } = await import("../src/validators/batch.validators.js");
  assert.equal(createBatchSchema.safeParse({ name: "Spring", code: "SPR-2027" }).success, true);
  assert.equal(createBatchSchema.safeParse({ name: "Spring", code: "SPR-2027", tenantId: "attacker" }).success, false);
  assert.equal(createBatchSchema.safeParse({ name: "Spring", code: "bad code" }).success, false);
  assert.equal(assignBatchMemberSchema.safeParse({ role: "INSTRUCTOR" }).success, true);
  assert.equal(assignBatchMemberSchema.safeParse({ role: "ORGANIZATION_ADMIN" }).success, false);
});
