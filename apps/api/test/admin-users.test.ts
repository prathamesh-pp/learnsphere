import assert from "node:assert/strict";
import test from "node:test";
import type { PrismaClient } from "@prisma/client";
import type { AppConfig } from "../src/config/env.js";
import { createApp } from "../src/app.js";
import { sha256 } from "../src/security/auth-crypto.js";
import { PrismaAdminUsersError, PrismaAdminUsersService } from "../src/services/prisma-admin-users.service.js";
import { registrationSchema } from "../src/validators/auth.validators.js";

const ORG_ID = "656565656565656565656501";
const COMPANY_ORG_ID = "656565656565656565656502";
const ADMIN_ID = "656565656565656565656511";
const TARGET_USER_ID = "656565656565656565656512";
const INVITE_ID = "656565656565656565656521";

const testConfig = {
  nodeEnv: "test",
  apiPort: 4000,
  databaseUrl: "postgresql://localhost:5432/test",
  mediaStorageProvider: "unconfigured",
  cloudinaryPrivateDeliveryVerified: false,
  paymentsEnabled: false,
  razorpayMode: "test",
  platformFeeBps: 0,
  webOrigin: "http://localhost:5173",
  sessionIdleTimeoutSeconds: 1800,
  sessionAbsoluteTimeoutSeconds: 1209600,
  platformAdminMfaMaxAgeSeconds: 43200,
  platformAdminSensitiveMfaMaxAgeSeconds: 300,
  mfaEncryptionKey: Buffer.alloc(32, 7),
} as AppConfig;

test("registrationSchema enforces Student-only signup and rejects role escalation fields", () => {
  const valid = registrationSchema.safeParse({
    email: "Student@Example.com",
    displayName: "Ada Lovelace",
    password: "very-strong-password-123",
  });
  assert.equal(valid.success, true);

  for (const field of [
    { accountType: "INSTRUCTOR" },
    { accountType: "RECRUITER" },
    { accountType: "ORGANIZATION" },
    { role: "PLATFORM_ADMIN" },
    { roles: ["INSTRUCTOR"] },
  ]) {
    const attempt = registrationSchema.safeParse({
      email: "attacker@example.com",
      displayName: "Attacker",
      password: "very-strong-password-123",
      ...field,
    });
    assert.equal(attempt.success, false, `Expected schema to reject ${JSON.stringify(field)}`);
  }
});

test("PrismaAdminUsersService issues hashed single-use invitations, enforces expiry/reuse/suspension, and audits actions (mocked PrismaClient)", async () => {
  const state = {
    invitations: [] as Array<{
      id: string;
      tenantId: string;
      emailNormalized: string;
      tokenHash: string;
      invitedBy: string;
      acceptedBy: string | null;
      status: "pending" | "accepted" | "revoked" | "expired";
      expiresAt: Date;
      roles: string[];
    }>,
    users: new Map<string, { id: string; emailNormalized: string; displayName: string; status: "active" | "suspended"; isAdmin?: boolean }>([
      [TARGET_USER_ID, { id: TARGET_USER_ID, emailNormalized: "existing@example.com", displayName: "Existing User", status: "active" }],
    ]),
    memberships: [] as Array<{ id: string; tenantId: string; userId: string; roles: string[] }>,
    revokedSessionsFor: [] as string[],
    auditActions: [] as string[],
  };

  const fakePrisma = {
    $transaction: async (fn: (tx: unknown) => Promise<unknown>) => fn(fakePrisma),
    organization: {
      findFirst: async (args: { where: { id: string } }) =>
        args.where.id === ORG_ID ? { id: ORG_ID, name: "Acme Academy", kind: "institution" } : args.where.id === COMPANY_ORG_ID ? { id: COMPANY_ORG_ID, name: "Legacy Company", kind: "company" } : null,
    },
    organizationInvitation: {
      findFirst: async (args: { where: { tenantId?: string; emailNormalized?: string; status?: string } }) =>
        state.invitations.find(
          (i) =>
            (!args.where.tenantId || i.tenantId === args.where.tenantId) &&
            (!args.where.emailNormalized || i.emailNormalized === args.where.emailNormalized) &&
            (!args.where.status || i.status === args.where.status),
        ) ?? null,
      findUnique: async (args: { where: { tokenHash?: string; id?: string } }) => {
        const found = state.invitations.find(
          (i) => (args.where.tokenHash ? i.tokenHash === args.where.tokenHash : i.id === args.where.id),
        );
        if (!found) return null;
        return {
          ...found,
          organization: { id: found.tenantId, name: "Acme Academy", kind: found.tenantId === COMPANY_ORG_ID ? "company" : "institution", status: "active" },
          roleBindings: found.roles.map((role) => ({ role })),
        };
      },
      create: async (args: { data: { tenantId: string; emailNormalized: string; tokenHash: string; invitedBy: string; expiresAt: Date; roleBindings: { create: { role: string }[] } } }) => {
        const row = {
          id: INVITE_ID,
          tenantId: args.data.tenantId,
          emailNormalized: args.data.emailNormalized,
          tokenHash: args.data.tokenHash,
          invitedBy: args.data.invitedBy,
          acceptedBy: null,
          status: "pending" as const,
          expiresAt: args.data.expiresAt,
          roles: args.data.roleBindings.create.map((r) => r.role),
        };
        state.invitations.push(row);
        return row;
      },
      update: async (args: { where: { id: string }; data: { status?: "accepted" | "revoked" | "expired"; acceptedBy?: string } }) => {
        const inv = state.invitations.find((i) => i.id === args.where.id)!;
        if (args.data.status) inv.status = args.data.status;
        if (args.data.acceptedBy) inv.acceptedBy = args.data.acceptedBy;
        return inv;
      },
      updateMany: async (args: { where: { id: string; status: string }; data: { status: "accepted" } }) => {
        const inv = state.invitations.find((i) => i.id === args.where.id && i.status === args.where.status);
        if (!inv) return { count: 0 };
        inv.status = args.data.status;
        return { count: 1 };
      },
    },
    user: {
      findUnique: async (args: { where: { emailNormalized?: string; id?: string } }) => {
        const found = args.where.id
          ? state.users.get(args.where.id)
          : [...state.users.values()].find((u) => u.emailNormalized === args.where.emailNormalized);
        if (!found) return null;
        return { ...found, platformGrants: found.isAdmin ? [{ id: "g1" }] : [] };
      },
      create: async (args: { data: { emailNormalized: string; displayName: string; status: "active" } }) => {
        const id = "656565656565656565656599";
        const u = { id, emailNormalized: args.data.emailNormalized, displayName: args.data.displayName, status: args.data.status };
        state.users.set(id, u);
        return u;
      },
      update: async (args: { where: { id: string }; data: { status: "active" | "suspended" } }) => {
        const u = state.users.get(args.where.id)!;
        u.status = args.data.status;
        return u;
      },
    },
    authSession: {
      updateMany: async (args: { where: { userId: string } }) => {
        state.revokedSessionsFor.push(args.where.userId);
        return { count: 1 };
      },
    },
    organizationMembership: {
      upsert: async (args: { where: { tenantId_userId: { tenantId: string; userId: string } } }) => {
        const existing = state.memberships.find(
          (m) => m.tenantId === args.where.tenantId_userId.tenantId && m.userId === args.where.tenantId_userId.userId,
        );
        if (existing) return existing;
        const created = { id: "mem-1", tenantId: args.where.tenantId_userId.tenantId, userId: args.where.tenantId_userId.userId, roles: [] };
        state.memberships.push(created);
        return created;
      },
    },
    organizationMembershipRole: {
      upsert: async (args: { where: { membershipId_role: { membershipId: string; role: string } } }) => {
        const m = state.memberships.find((item) => item.id === args.where.membershipId_role.membershipId)!;
        if (!m.roles.includes(args.where.membershipId_role.role)) m.roles.push(args.where.membershipId_role.role);
        return {};
      },
    },
    auditEvent: {
      create: async (args: { data: { action: string } }) => {
        state.auditActions.push(args.data.action);
        return {};
      },
    },
  };

  const service = new PrismaAdminUsersService(fakePrisma as unknown as PrismaClient);
  const created = await service.createInvitation(
    ADMIN_ID,
    { organizationId: ORG_ID, email: "instructor@example.com", roles: ["INSTRUCTOR"] },
    "req-1",
    { isConfigured: false, sendPasswordResetEmail: async () => undefined },
    "http://localhost:5173",
    "test",
  );
  assert.ok(created.devInviteUrl);
  const token = new URL(created.devInviteUrl!).searchParams.get("token")!;
  assert.equal(state.invitations[0]!.tokenHash, sha256(token));
  assert.notEqual(state.invitations[0]!.tokenHash, token);

  const placementInvite = await service.createInvitation(
    ADMIN_ID,
    { organizationId: ORG_ID, email: "placement@example.com", roles: ["PLACEMENT_COORDINATOR"] },
    "req-placement",
    { isConfigured: false, sendPasswordResetEmail: async () => undefined },
    "http://localhost:5173",
    "test",
  );
  assert.ok(placementInvite.devInviteUrl);
  assert.deepEqual(state.invitations[1]!.roles, ["PLACEMENT_COORDINATOR"]);
  await assert.rejects(
    service.createInvitation(ADMIN_ID, { organizationId: COMPANY_ORG_ID, email: "legacy@example.com", roles: ["PLACEMENT_COORDINATOR"] }, "req-company", { isConfigured: false, sendPasswordResetEmail: async () => undefined }, "http://localhost:5173", "test"),
    (err: unknown) => err instanceof PrismaAdminUsersError && err.status === 422 && err.code === "COMPANY_ACCOUNTS_DISABLED",
  );
  for (const role of ["RECRUITER", "COMPANY_ADMIN"] as const) {
    await assert.rejects(
      service.createInvitation(ADMIN_ID, { organizationId: ORG_ID, email: `legacy-${role.toLowerCase()}@example.com`, roles: [role] }, `req-${role}`, { isConfigured: false, sendPasswordResetEmail: async () => undefined }, "http://localhost:5173", "test"),
      (err: unknown) => err instanceof PrismaAdminUsersError && err.status === 422 && err.code === "ROLE_NOT_ASSIGNABLE",
    );
  }

  const preview = await service.getInvitationPreview(token);
  assert.equal(preview.email, "instructor@example.com");
  assert.deepEqual(preview.roles, ["INSTRUCTOR"]);

  // Accepting sets password, creates active user & membership with INSTRUCTOR role
  const accepted = await service.acceptInvitationWithPassword(token, { displayName: "Prof. Ada", password: "very-strong-password-123" }, "req-2");
  assert.equal(accepted.activated, true);
  assert.deepEqual(accepted.roles, ["INSTRUCTOR"]);
  assert.deepEqual(state.memberships[0]!.roles, ["INSTRUCTOR"]);

  const legacyCompanyToken = "legacy-company-invite-token";
  state.invitations.push({
    id: "legacy-company-invite",
    tenantId: COMPANY_ORG_ID,
    emailNormalized: "external-company-user@example.com",
    tokenHash: sha256(legacyCompanyToken),
    invitedBy: ADMIN_ID,
    acceptedBy: null,
    status: "pending",
    expiresAt: new Date(Date.now() + 60_000),
    roles: ["STUDENT"],
  });
  const userCountBeforeLegacyInvite = state.users.size;
  await assert.rejects(
    () => service.acceptInvitationWithPassword(legacyCompanyToken, { displayName: "External User", password: "very-strong-password-123" }, "req-company-accept"),
    (err: unknown) => err instanceof PrismaAdminUsersError && err.status === 410 && err.code === "COMPANY_ACCOUNTS_DISABLED",
  );
  assert.equal(state.users.size, userCountBeforeLegacyInvite);
  assert.equal(state.invitations.at(-1)?.status, "pending");

  const legacyRoleToken = "legacy-recruiter-invite-token";
  state.invitations.push({
    id: "legacy-role-invite",
    tenantId: ORG_ID,
    emailNormalized: "legacy-role-user@example.com",
    tokenHash: sha256(legacyRoleToken),
    invitedBy: ADMIN_ID,
    acceptedBy: null,
    status: "pending",
    expiresAt: new Date(Date.now() + 60_000),
    roles: ["RECRUITER"],
  });
  await assert.rejects(
    () => service.acceptInvitationWithPassword(legacyRoleToken, { displayName: "Legacy User", password: "very-strong-password-123" }, "req-legacy-accept"),
    (err: unknown) => err instanceof PrismaAdminUsersError && err.status === 422 && err.code === "ROLE_NOT_ASSIGNABLE",
  );
  assert.equal(state.users.size, userCountBeforeLegacyInvite);
  assert.equal(state.invitations.at(-1)?.status, "pending");

  // Reuse is rejected with 409 INVITATION_USED
  await assert.rejects(
    () => service.acceptInvitationWithPassword(token, { displayName: "Prof. Ada", password: "very-strong-password-123" }, "req-3"),
    (err: unknown) => err instanceof PrismaAdminUsersError && err.status === 409 && err.code === "INVITATION_USED",
  );

  // Expired invitation is rejected with 410 INVITATION_EXPIRED
  state.invitations[0]!.status = "pending";
  state.invitations[0]!.expiresAt = new Date(Date.now() - 10_000);
  await assert.rejects(
    () => service.acceptInvitationWithPassword(token, { password: "very-strong-password-123" }, "req-4"),
    (err: unknown) => err instanceof PrismaAdminUsersError && err.status === 410 && err.code === "INVITATION_EXPIRED",
  );

  // Suspending a user revokes active sessions and logs audit event
  const suspended = await service.updateUserStatus(ADMIN_ID, TARGET_USER_ID, "suspended", "req-5");
  assert.equal(suspended.status, "suspended");
  assert.deepEqual(state.revokedSessionsFor, [TARGET_USER_ID]);
  assert.ok(state.auditActions.includes("admin.user.suspended"));
});

test("GET /api/v1/admin/overview rejects unauthenticated requests with 401", async () => {
  const app = createApp(testConfig, {
    checkDatabaseReady: async () => true,
    resolveSession: (_req, _res, next) => next(),
  });
  const server = app.listen(0);
  try {
    const address = server.address();
    const port = typeof address === "object" && address ? address.port : 0;
    const response = await fetch(`http://127.0.0.1:${port}/api/v1/admin/overview`);
    assert.equal(response.status, 401);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
