import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, afterEach, test } from "node:test";
import { Prisma } from "@prisma/client";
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

async function createOrganization(ownerId: string, label = "Postgres Org") {
  const result = await organization.createOrganization(ownerId, {
    name: label,
    slug: `${label.toLowerCase().replace(/[^a-z]+/g, "-")}-${randomUUID()}`,
    kind: "institution",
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
