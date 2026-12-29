import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, afterEach, test } from "node:test";
import { Prisma } from "@prisma/client";
import { sha256 } from "../../src/security/auth-crypto.js";
import {
  PrismaOrganizationError,
  PrismaOrganizationService,
} from "../../src/services/prisma-organization.service.js";
import { createPostgresTestPrisma, uniqueTestEmail } from "./postgres-test-helper.js";

const prisma = createPostgresTestPrisma("PG_ORGANIZATION_TEST_URL");
const organization = new PrismaOrganizationService(prisma);
const runId = randomUUID();
const userIds = new Set<string>();
const organizationIds = new Set<string>();

async function createUser(label: string) {
  const user = await prisma.user.create({
    data: { emailNormalized: uniqueTestEmail(`${label}-${runId}`), displayName: label, status: "active" },
  });
  userIds.add(user.id);
  return user;
}

async function createOrganization(ownerId: string, label = "Postgres Org", kind: "institution" | "company" = "institution") {
  const result = await organization.createOrganization(ownerId, {
    name: label,
    slug: `${label.toLowerCase().replace(/[^a-z]+/g, "-")}-${randomUUID()}`,
    kind,
  }, `req-${runId}`);
  organizationIds.add(result.id);
  return result;
}

afterEach(async () => {
  for (const organizationId of organizationIds) {
    await prisma.auditEvent.deleteMany({ where: { tenantId: organizationId } });
    await prisma.organizationInvitation.deleteMany({ where: { tenantId: organizationId } });
    await prisma.organizationMembership.deleteMany({ where: { tenantId: organizationId } });
    await prisma.organization.deleteMany({ where: { id: organizationId } });
  }
  organizationIds.clear();
  for (const userId of userIds) {
    await prisma.organizationInvitation.deleteMany({ where: { invitedBy: userId } });
    await prisma.organizationMembership.deleteMany({ where: { OR: [{ userId }, { invitedBy: userId }] } });
    await prisma.auditEvent.deleteMany({ where: { actorId: userId } });
    await prisma.user.deleteMany({ where: { id: userId } });
  }
  userIds.clear();
});

after(async () => {
  await prisma.$disconnect();
});

test("organization creation persists owner membership and audit event", async () => {
  const owner = await createUser("Organization Owner");
  const created = await createOrganization(owner.id);

  assert.equal((await organization.listUserOrganizations(owner.id))[0]?.id, created.id);
  assert.deepEqual(await organization.getMembershipRoles(owner.id, created.id), ["ORGANIZATION_ADMIN"]);
  assert.equal(await prisma.auditEvent.count({
    where: { tenantId: created.id, actorId: owner.id, action: "organization.created" },
  }), 1);
});

test("invitation matches account email, accepts once, and rejects duplicates", async () => {
  const owner = await createUser("Invitation Owner");
  const invitee = await createUser("Invitee");
  const created = await createOrganization(owner.id);
  const invitation = await organization.createInvitation(
    owner.id,
    created.id,
    invitee.emailNormalized.toUpperCase(),
    ["STUDENT"],
    `req-${runId}`,
  );

  await assert.rejects(
    organization.createInvitation(owner.id, created.id, invitee.emailNormalized, ["STUDENT"], `req-${runId}`),
    (error: unknown) => error instanceof PrismaOrganizationError && error.code === "DUPLICATE_INVITATION",
  );
  const accepted = await organization.acceptInvitation(invitee.id, invitation.token, `req-${runId}`);
  assert.equal(accepted.organizationId, created.id);
  await assert.rejects(
    organization.acceptInvitation(invitee.id, invitation.token, `req-${runId}`),
    (error: unknown) => error instanceof PrismaOrganizationError && error.code === "INVITATION_INVALID",
  );
  const member = await prisma.organizationMembership.findUnique({
    where: { tenantId_userId: { tenantId: created.id, userId: invitee.id } },
  });
  assert.equal(member?.status, "active");
  assert.equal(await prisma.auditEvent.count({
    where: { tenantId: created.id, action: "organization.invitation.accepted" },
  }), 1);
});

test("organization invitation listing and revocation are tenant scoped and persisted", async () => {
  const owner = await createUser("Invitation Manager");
  const outsider = await createUser("Invitation Outsider");
  const invitee = await createUser("Revoked Invitee");
  const created = await createOrganization(owner.id, "Invitation Tenant");
  const invitation = await organization.createInvitation(owner.id, created.id, invitee.emailNormalized, ["INSTRUCTOR"], `req-${runId}`);
  assert.deepEqual((await organization.listInvitations(owner.id, created.id)).map((row) => ({ id: row.id, status: row.status, roles: row.roles })), [{ id: invitation.id, status: "pending", roles: ["INSTRUCTOR"] }]);
  await assert.rejects(organization.listInvitations(outsider.id, created.id), (error: unknown) => error instanceof PrismaOrganizationError && error.code === "NOT_FOUND");
  await assert.rejects(organization.revokeInvitation(outsider.id, created.id, invitation.id, `req-${runId}`), (error: unknown) => error instanceof PrismaOrganizationError && error.code === "NOT_FOUND");
  await organization.revokeInvitation(owner.id, created.id, invitation.id, `req-${runId}`);
  assert.equal((await prisma.organizationInvitation.findUniqueOrThrow({ where: { id: invitation.id } })).status, "revoked");
  assert.equal((await organization.listInvitations(owner.id, created.id)).find((row) => row.id === invitation.id)?.status, "revoked");
  await assert.rejects(organization.acceptInvitation(invitee.id, invitation.token, `req-${runId}`), (error: unknown) => error instanceof PrismaOrganizationError && error.code === "INVITATION_INVALID");
});

test("placement coordinator can be invited and assigned only in an institute while legacy recruiter membership is preserved", async () => {
  const instituteOwner = await createUser("Placement Institute Owner");
  const coordinator = await createUser("Placement Coordinator");
  const companyOwner = await createUser("Legacy Company Owner");
  const legacyRecruiter = await createUser("Legacy Recruiter");
  const institute = await createOrganization(instituteOwner.id, "Placement Institute");
  const company = await prisma.organization.create({ data: {
    name: "Legacy Company", slug: `legacy-company-${randomUUID()}`, kind: "company", status: "active", createdBy: companyOwner.id,
    memberships: { create: { userId: companyOwner.id, status: "active", roleBindings: { create: [{ role: "COMPANY_ADMIN" }] } } },
  } });
  organizationIds.add(company.id);
  const legacyMembership = await prisma.organizationMembership.create({
    data: { tenantId: company.id, userId: legacyRecruiter.id, status: "active", roleBindings: { create: [{ role: "RECRUITER" }] } },
  });

  const invitation = await organization.createInvitation(
    instituteOwner.id,
    institute.id,
    coordinator.emailNormalized,
    ["PLACEMENT_COORDINATOR"],
    `req-${runId}`,
  );
  const accepted = await organization.acceptInvitation(coordinator.id, invitation.token, `req-${runId}`);
  assert.deepEqual(accepted.roles, ["PLACEMENT_COORDINATOR"]);
  assert.deepEqual(await organization.getMembershipRoles(coordinator.id, institute.id), ["PLACEMENT_COORDINATOR"]);

  await assert.rejects(
    organization.createInvitation(companyOwner.id, company.id, coordinator.emailNormalized, ["PLACEMENT_COORDINATOR"], `req-${runId}`),
    (error: unknown) => error instanceof PrismaOrganizationError && error.code === "NOT_FOUND",
  );
  await assert.rejects(
    organization.updateMemberRoles(companyOwner.id, company.id, legacyRecruiter.id, ["PLACEMENT_COORDINATOR"], `req-${runId}`),
    (error: unknown) => error instanceof PrismaOrganizationError && error.code === "NOT_FOUND",
  );
  await assert.rejects(
    organization.createInvitation(instituteOwner.id, institute.id, legacyRecruiter.emailNormalized, ["RECRUITER"], `req-${runId}`),
    (error: unknown) => error instanceof PrismaOrganizationError && error.code === "ROLE_NOT_ASSIGNABLE",
  );
  const historicalInvite = await prisma.organizationInvitation.create({
    data: {
      tenantId: institute.id,
      emailNormalized: legacyRecruiter.emailNormalized,
      tokenHash: sha256("historical-invite-token"),
      invitedBy: instituteOwner.id,
      status: "pending",
      expiresAt: new Date(Date.now() + 60_000),
      roleBindings: { create: [{ role: "RECRUITER" }] },
    },
  });
  await assert.rejects(
    organization.acceptInvitation(legacyRecruiter.id, "historical-invite-token", `req-${runId}`),
    (error: unknown) => error instanceof PrismaOrganizationError && error.code === "ROLE_NOT_ASSIGNABLE",
  );
  assert.equal((await prisma.organizationInvitation.findUniqueOrThrow({ where: { id: historicalInvite.id } })).status, "pending");
  assert.deepEqual(await organization.getMembershipRoles(legacyRecruiter.id, company.id), ["RECRUITER"]);
  assert.equal(await prisma.organizationMembershipRole.count({ where: { membershipId: legacyMembership.id, role: "RECRUITER" } }), 1);
});

test("expired and mismatched invitations cannot create memberships", async () => {
  const owner = await createUser("Expired Owner");
  const invitee = await createUser("Expired Invitee");
  const outsider = await createUser("Expired Outsider");
  const created = await createOrganization(owner.id);
  const expired = await organization.createInvitation(owner.id, created.id, invitee.emailNormalized, ["STUDENT"], `req-${runId}`);
  await prisma.organizationInvitation.update({
    where: { id: expired.id },
    data: { expiresAt: new Date(Date.now() - 1_000) },
  });
  await assert.rejects(
    organization.acceptInvitation(invitee.id, expired.token, `req-${runId}`),
    (error: unknown) => error instanceof PrismaOrganizationError && error.code === "INVITATION_INVALID",
  );

  const mismatch = await organization.createInvitation(owner.id, created.id, invitee.emailNormalized, ["STUDENT"], `req-${runId}`);
  await assert.rejects(
    organization.acceptInvitation(outsider.id, mismatch.token, `req-${runId}`),
    (error: unknown) => error instanceof PrismaOrganizationError && error.code === "FORBIDDEN",
  );
  assert.equal(await prisma.organizationMembership.count({
    where: { tenantId: created.id, userId: { in: [invitee.id, outsider.id] } },
  }), 0);
});

test("tenant isolation, last-owner protection, and member removal persist safely", async () => {
  const owner = await createUser("Tenant Owner");
  const member = await createUser("Tenant Member");
  const outsider = await createUser("Tenant Outsider");
  const created = await createOrganization(owner.id);
  await organization.createOrganization(outsider.id, {
    name: "Other Tenant",
    slug: `other-${randomUUID()}`,
    kind: "institution",
  }, `req-${runId}`).then((other) => organizationIds.add(other.id));

  await prisma.organizationMembership.create({
    data: {
      tenantId: created.id,
      userId: member.id,
      status: "active",
      roleBindings: { create: [{ role: "STUDENT" }] },
    },
  });
  await organization.updateMemberRoles(owner.id, created.id, member.id, ["STUDENT"], `req-${runId}`);
  await assert.rejects(
    organization.updateMemberRoles(owner.id, created.id, owner.id, ["STUDENT"], `req-${runId}`),
    (error: unknown) => error instanceof PrismaOrganizationError && error.code === "LAST_OWNER",
  );
  await assert.rejects(
    organization.removeMember(outsider.id, created.id, member.id, `req-${runId}`),
    (error: unknown) => error instanceof PrismaOrganizationError && error.code === "FORBIDDEN",
  );
  await organization.removeMember(owner.id, created.id, member.id, `req-${runId}`);
  assert.equal(await organization.getMembershipRoles(member.id, created.id), null);
});

test("concurrent invitation acceptance has exactly one winner", async () => {
  const owner = await createUser("Race Owner");
  const invitee = await createUser("Race Invitee");
  const created = await createOrganization(owner.id);
  const invitation = await organization.createInvitation(owner.id, created.id, invitee.emailNormalized, ["STUDENT"], `req-${runId}`);

  const outcomes = await Promise.allSettled([
    organization.acceptInvitation(invitee.id, invitation.token, `req-${runId}`),
    organization.acceptInvitation(invitee.id, invitation.token, `req-${runId}`),
  ]);
  const winners = outcomes.filter((outcome) => outcome.status === "fulfilled");
  const losers = outcomes.filter((outcome) => outcome.status === "rejected");
  assert.equal(winners.length, 1);
  assert.equal(losers.length, 1);
  const loser = outcomes.find((outcome): outcome is PromiseRejectedResult => outcome.status === "rejected");
  assert.ok(loser, "one concurrent request must lose");
  const loserReason = loser.reason;
  assert.ok(
    (loserReason instanceof PrismaOrganizationError && loserReason.code === "INVITATION_INVALID") ||
    (loserReason instanceof Prisma.PrismaClientKnownRequestError && loserReason.code === "P2034"),
    "the losing request must observe an invalid invitation or a serializable transaction conflict",
  );
  assert.equal(await prisma.organizationMembership.count({
    where: { tenantId: created.id, userId: invitee.id, status: "active" },
  }), 1);
  const acceptedInvitation = await prisma.organizationInvitation.findUnique({ where: { id: invitation.id } });
  assert.equal(acceptedInvitation?.status, "accepted");
  assert.equal(acceptedInvitation?.acceptedBy, invitee.id);
});
