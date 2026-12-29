import { randomBytes } from "node:crypto";
import { Prisma, type PrismaClient } from "@prisma/client";
import { ASSIGNABLE_ORGANIZATION_ROLES, type OrganizationRole } from "@lms/shared";
import { rolesAllow } from "../authorization/organization-policy.js";
import { sha256 } from "../security/auth-crypto.js";
import { PrismaSubscriptionError } from "./prisma-subscription.service.js";

const ALL_ROLES: readonly OrganizationRole[] = ASSIGNABLE_ORGANIZATION_ROLES;

export class PrismaOrganizationError extends Error {
  constructor(readonly status: 403 | 404 | 409 | 422, readonly code: string) {
    super(code);
    this.name = "PrismaOrganizationError";
  }
}

export class PrismaOrganizationService {
  constructor(private readonly prisma: PrismaClient, private readonly assertEntitlement?: (tx: Prisma.TransactionClient, tenantId: string, kind: "STUDENT" | "INSTRUCTOR", excludeUserId?: string) => Promise<void>) {}

  async getOrganization(actorId: string, organizationId: string) {
    const membership = await this.prisma.organizationMembership.findFirst({ where: { tenantId: organizationId, userId: actorId, status: "active", organization: { status: "active" } }, select: { id: true } });
    if (!membership) throw new PrismaOrganizationError(404, "NOT_FOUND");
    const organization = await this.prisma.organization.findFirst({ where: { id: organizationId, status: "active" } });
    if (!organization) throw new PrismaOrganizationError(404, "NOT_FOUND");
    return organization;
  }

  async updateOrganization(actorId: string, organizationId: string, input: { name?: string; settings?: unknown }, requestId: string) {
    if (input.name !== undefined && (!input.name.trim() || input.name.trim().length > 120)) throw new PrismaOrganizationError(422, "VALIDATION_ERROR");
    if (input.settings !== undefined) {
      if (!input.settings || typeof input.settings !== "object" || Array.isArray(input.settings) || Object.keys(input.settings).length > 20) throw new PrismaOrganizationError(422, "VALIDATION_ERROR");
      const serialized = JSON.stringify(input.settings);
      if (serialized.length > 4096 || /secret|token|password|credential|key/i.test(serialized)) throw new PrismaOrganizationError(422, "VALIDATION_ERROR");
    }
    return this.prisma.$transaction(async (tx) => {
      const organization = await tx.organization.findFirst({ where: { id: organizationId, status: "active" }, select: { kind: true } });
      if (!organization || organization.kind === "company") throw new PrismaOrganizationError(404, "NOT_FOUND");
      const member = await tx.organizationMembership.findFirst({ where: { tenantId: organizationId, userId: actorId, status: "active" }, include: { roleBindings: { select: { role: true } } } });
      if (!member || !rolesAllow(member.roleBindings.map((r) => r.role), "organization.manage")) throw new PrismaOrganizationError(403, "FORBIDDEN");
      const updated = await tx.organization.updateMany({ where: { id: organizationId, status: "active" }, data: { ...(input.name !== undefined ? { name: input.name.trim() } : {}), ...(input.settings !== undefined ? { settings: input.settings as Prisma.InputJsonValue } : {}) } });
      if (updated.count !== 1) throw new PrismaOrganizationError(404, "NOT_FOUND");
      await tx.auditEvent.create({ data: { tenantId: organizationId, actorId, action: "organization.settings.changed", resourceType: "organization", resourceId: organizationId, requestId, metadata: { changedFields: Object.keys(input) } } });
      return tx.organization.findUniqueOrThrow({ where: { id: organizationId } });
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  }

  async listUserOrganizations(userId: string) {
    const memberships = await this.prisma.organizationMembership.findMany({
      where: { userId, status: "active", organization: { status: "active" } },
      include: {
        organization: { select: { id: true, name: true, slug: true, kind: true } },
        roleBindings: { select: { role: true } },
      },
      orderBy: { joinedAt: "asc" },
    });
    return memberships.map((item) => ({
      id: item.organization.id,
      name: item.organization.name,
      slug: item.organization.slug,
      kind: item.organization.kind,
      roles: item.roleBindings.map((r) => r.role as OrganizationRole),
      joinedAt: item.joinedAt,
    }));
  }

  async getMembershipRoles(userId: string, organizationId: string): Promise<OrganizationRole[] | null> {
    const membership = await this.prisma.organizationMembership.findFirst({
      where: { userId, tenantId: organizationId, status: "active", organization: { status: "active" } },
      include: { roleBindings: { select: { role: true } } },
    });
    return membership ? membership.roleBindings.map((r) => r.role as OrganizationRole) : null;
  }

  async createOrganization(
    actorId: string,
    input: { name: string; slug: string; kind: "institution" | "company" | "program"; settings?: Record<string, unknown> },
    requestId: string,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const organization = await tx.organization.create({
        data: {
          name: input.name.trim(),
          slug: input.slug.trim().toLowerCase(),
          kind: input.kind,
          status: "active",
          settings: (input.settings ?? {}) as Prisma.InputJsonValue,
          createdBy: actorId,
        },
      });
      const membership = input.kind === "company" ? null : await tx.organizationMembership.create({
        data: { tenantId: organization.id, userId: actorId, status: "active", roleBindings: { create: [{ role: "ORGANIZATION_ADMIN" }] } },
      });
      await tx.auditEvent.create({
        data: {
          tenantId: organization.id,
          actorId,
          action: "organization.created",
          resourceType: "organization",
          resourceId: organization.id,
          requestId,
          metadata: { kind: input.kind, ...(membership ? { membershipId: membership.id } : {}) },
        },
      });
      return organization;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  }

  async updateMemberRoles(
    actorId: string,
    organizationId: string,
    targetUserId: string,
    roles: readonly OrganizationRole[],
    requestId: string,
  ) {
    const uniqueRoles = [...new Set(roles)];
    if (uniqueRoles.some((role) => !ALL_ROLES.includes(role))) throw new PrismaOrganizationError(422, "ROLE_NOT_ASSIGNABLE");
    return this.prisma.$transaction(async (tx) => {
      const organization = await tx.organization.findFirst({ where: { id: organizationId, status: "active" }, select: { kind: true } });
      if (!organization || organization.kind === "company") throw new PrismaOrganizationError(404, "NOT_FOUND");
      const actorMember = await tx.organizationMembership.findFirst({
        where: { tenantId: organizationId, userId: actorId, status: "active" },
        include: { roleBindings: { select: { role: true } } },
      });
      const actorRoles = actorMember?.roleBindings.map((r) => r.role) ?? [];
      if (
        !actorMember ||
        !rolesAllow(actorRoles, "member.manage") ||
        uniqueRoles.some((role) => role === "ORGANIZATION_ADMIN" && !actorRoles.includes("ORGANIZATION_ADMIN"))
      ) {
        throw new PrismaOrganizationError(403, "FORBIDDEN");
      }
      if (uniqueRoles.includes("PLACEMENT_COORDINATOR")) {
        if (organization.kind !== "institution") throw new PrismaOrganizationError(422, "PLACEMENT_COORDINATOR_REQUIRES_INSTITUTION");
      }

      const targetMember = await tx.organizationMembership.findFirst({
        where: { tenantId: organizationId, userId: targetUserId, status: "active" },
        include: { roleBindings: { select: { role: true } } },
      });
      if (!targetMember) throw new PrismaOrganizationError(404, "NOT_FOUND");
      const previous = targetMember.roleBindings.map((r) => r.role);
      try {
        if (this.assertEntitlement && uniqueRoles.includes("STUDENT") && !previous.includes("STUDENT")) await this.assertEntitlement(tx, organizationId, "STUDENT", targetUserId);
        if (this.assertEntitlement && uniqueRoles.includes("INSTRUCTOR") && !previous.includes("INSTRUCTOR")) await this.assertEntitlement(tx, organizationId, "INSTRUCTOR", targetUserId);
      } catch (error) { if (error instanceof PrismaSubscriptionError) throw new PrismaOrganizationError(409, error.code); throw error; }
      const ownerRole = "ORGANIZATION_ADMIN";
      if (previous.includes(ownerRole) && !uniqueRoles.includes(ownerRole)) {
        const otherOwners = await tx.organizationMembership.count({
          where: {
            tenantId: organizationId,
            status: "active",
            id: { not: targetMember.id },
            roleBindings: { some: { role: ownerRole } },
          },
        });
        if (otherOwners < 1) throw new PrismaOrganizationError(409, "LAST_OWNER");
      }

      await tx.organizationMembershipRole.deleteMany({ where: { membershipId: targetMember.id } });
      await tx.organizationMembershipRole.createMany({
        data: uniqueRoles.map((role) => ({ membershipId: targetMember.id, role })),
      });
      await tx.auditEvent.create({
        data: {
          tenantId: organizationId,
          actorId,
          action: "organization.member.roles_changed",
          resourceType: "organizationMembership",
          resourceId: targetMember.id,
          requestId,
          metadata: { targetUserId, previousRoles: previous, roles: uniqueRoles },
        },
      });
      return { id: targetMember.id, userId: targetUserId, roles: uniqueRoles };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  }

  async createInvitation(
    actorId: string,
    organizationId: string,
    email: string,
    roles: readonly OrganizationRole[],
    requestId: string,
  ) {
    const emailNormalized = email.trim().toLowerCase();
    const requestedRoles = [...new Set(roles)];
    if (!emailNormalized || requestedRoles.length === 0 || requestedRoles.some((role) => !ALL_ROLES.includes(role))) {
      throw new PrismaOrganizationError(422, requestedRoles.some((role) => !ALL_ROLES.includes(role)) ? "ROLE_NOT_ASSIGNABLE" : "VALIDATION_ERROR");
    }
    const rawToken = randomBytes(32).toString("base64url");
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    const invitation = await this.prisma.$transaction(async (tx) => {
      const organization = await tx.organization.findFirst({ where: { id: organizationId, status: "active" }, select: { kind: true } });
      if (!organization || organization.kind === "company") throw new PrismaOrganizationError(404, "NOT_FOUND");
      const actorMember = await tx.organizationMembership.findFirst({
        where: { tenantId: organizationId, userId: actorId, status: "active" },
        include: { roleBindings: { select: { role: true } } },
      });
      const actorRoles = actorMember?.roleBindings.map((r) => r.role) ?? [];
      if (!actorMember || !rolesAllow(actorRoles, "member.invite") || requestedRoles.some((role) => role === "ORGANIZATION_ADMIN" && !actorRoles.includes("ORGANIZATION_ADMIN"))) {
        throw new PrismaOrganizationError(403, "FORBIDDEN");
      }
      if (requestedRoles.includes("PLACEMENT_COORDINATOR")) {
        if (organization.kind !== "institution") throw new PrismaOrganizationError(422, "PLACEMENT_COORDINATOR_REQUIRES_INSTITUTION");
      }
      try {
        if (this.assertEntitlement && requestedRoles.includes("STUDENT")) await this.assertEntitlement(tx, organizationId, "STUDENT");
        if (this.assertEntitlement && requestedRoles.includes("INSTRUCTOR")) await this.assertEntitlement(tx, organizationId, "INSTRUCTOR");
      } catch (error) {
        if (error instanceof PrismaSubscriptionError) throw new PrismaOrganizationError(409, error.code);
        throw error;
      }
      const existingPending = await tx.organizationInvitation.findFirst({
        where: {
          tenantId: organizationId,
          emailNormalized,
          status: "pending",
          expiresAt: { gt: new Date() },
        },
        select: { id: true },
      });
      if (existingPending) {
        throw new PrismaOrganizationError(409, "DUPLICATE_INVITATION");
      }
      const created = await tx.organizationInvitation.create({
        data: {
          tenantId: organizationId,
          emailNormalized,
          tokenHash: sha256(rawToken),
          invitedBy: actorId,
          status: "pending",
          expiresAt,
          roleBindings: { create: requestedRoles.map((role) => ({ role })) },
        },
      });
      await tx.auditEvent.create({
        data: {
          tenantId: organizationId,
          actorId,
          action: "organization.invitation.created",
          resourceType: "organizationInvitation",
          resourceId: created.id,
          requestId,
          metadata: { emailNormalized, roles: requestedRoles },
        },
      });
      return created;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    return { id: invitation.id, token: rawToken, expiresAt };
  }

  async listInvitations(actorId: string, organizationId: string) {
    const member = await this.prisma.organizationMembership.findFirst({
      where: { tenantId: organizationId, userId: actorId, status: "active", organization: { status: "active", kind: { not: "company" } } },
      include: { roleBindings: { select: { role: true } } },
    });
    if (!member || !rolesAllow(member.roleBindings.map((binding) => binding.role), "member.invite")) {
      throw new PrismaOrganizationError(404, "NOT_FOUND");
    }
    const now = new Date();
    await this.prisma.organizationInvitation.updateMany({ where: { tenantId: organizationId, status: "pending", expiresAt: { lte: now } }, data: { status: "expired" } });
    const invitations = await this.prisma.organizationInvitation.findMany({
      where: { tenantId: organizationId },
      include: { roleBindings: { select: { role: true } } },
      orderBy: { createdAt: "desc" },
      take: 100,
    });
    return invitations.map((invitation) => ({ id: invitation.id, email: invitation.emailNormalized, roles: invitation.roleBindings.map((binding) => binding.role), status: invitation.status, expiresAt: invitation.expiresAt, createdAt: invitation.createdAt }));
  }

  async revokeInvitation(actorId: string, organizationId: string, invitationId: string, requestId: string) {
    return this.prisma.$transaction(async (tx) => {
      const member = await tx.organizationMembership.findFirst({
        where: { tenantId: organizationId, userId: actorId, status: "active", organization: { status: "active", kind: { not: "company" } } },
        include: { roleBindings: { select: { role: true } } },
      });
      if (!member || !rolesAllow(member.roleBindings.map((binding) => binding.role), "member.invite")) throw new PrismaOrganizationError(404, "NOT_FOUND");
      const updated = await tx.organizationInvitation.updateMany({ where: { id: invitationId, tenantId: organizationId, status: "pending", expiresAt: { gt: new Date() } }, data: { status: "revoked" } });
      if (updated.count !== 1) throw new PrismaOrganizationError(404, "INVITATION_NOT_PENDING");
      await tx.auditEvent.create({ data: { tenantId: organizationId, actorId, action: "organization.invitation.revoked", resourceType: "organizationInvitation", resourceId: invitationId, requestId, metadata: {} } });
      return { id: invitationId, status: "revoked" };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  }

  async listMembers(organizationId: string, cursor?: string, limit = 25) {
    const take = Math.min(Math.max(limit, 1), 100);
    const rows = await this.prisma.organizationMembership.findMany({
      where: {
        tenantId: organizationId,
        status: "active",
        ...(cursor ? { id: { gt: cursor } } : {}),
      },
      include: { roleBindings: { select: { role: true } } },
      orderBy: { id: "asc" },
      take: take + 1,
    });
    const hasMore = rows.length > take;
    const items = rows.slice(0, take).map((row) => ({
      id: row.id,
      userId: row.userId,
      roles: row.roleBindings.map((r) => r.role as OrganizationRole),
      joinedAt: row.joinedAt,
    }));
    return { items, hasMore, nextCursor: hasMore ? items.at(-1)?.id ?? null : null };
  }

  async acceptInvitation(actorId: string, rawToken: string, requestId: string) {
    const now = new Date();
    const tokenHash = sha256(rawToken);
    return this.prisma.$transaction(async (tx) => {
      const invite = await tx.organizationInvitation.findUnique({
        where: { tokenHash },
        include: { roleBindings: { select: { role: true } } },
      });
      if (!invite || invite.status !== "pending" || invite.expiresAt <= now) {
        if (invite && invite.status === "pending" && invite.expiresAt <= now) {
          await tx.organizationInvitation.update({ where: { id: invite.id }, data: { status: "expired" } });
        }
        throw new PrismaOrganizationError(404, "INVITATION_INVALID");
      }
      const user = await tx.user.findFirst({ where: { id: actorId, status: "active" }, select: { emailNormalized: true } });
      if (!user || user.emailNormalized !== invite.emailNormalized) {
        throw new PrismaOrganizationError(403, "FORBIDDEN");
      }
      const claimed = await tx.organizationInvitation.updateMany({
        where: { id: invite.id, status: "pending", expiresAt: { gt: now } },
        data: { status: "accepted", acceptedAt: now, acceptedBy: actorId },
      });
      if (claimed.count !== 1) throw new PrismaOrganizationError(404, "INVITATION_INVALID");

      const roles = invite.roleBindings.map((r) => r.role as OrganizationRole);
      if (roles.some((role) => !ALL_ROLES.includes(role))) throw new PrismaOrganizationError(422, "ROLE_NOT_ASSIGNABLE");
      const organization = await tx.organization.findFirst({ where: { id: invite.tenantId, status: "active" }, select: { kind: true } });
      if (!organization || organization.kind === "company") throw new PrismaOrganizationError(404, "NOT_FOUND");
      const priorMembership = this.assertEntitlement ? await tx.organizationMembership.findUnique({ where: { tenantId_userId: { tenantId: invite.tenantId, userId: actorId } }, include: { roleBindings: { select: { role: true } } } }) : null;
      try {
        if (this.assertEntitlement && roles.includes("STUDENT") && !priorMembership?.roleBindings.some((r) => r.role === "STUDENT")) await this.assertEntitlement(tx, invite.tenantId, "STUDENT", actorId);
        if (this.assertEntitlement && roles.includes("INSTRUCTOR") && !priorMembership?.roleBindings.some((r) => r.role === "INSTRUCTOR")) await this.assertEntitlement(tx, invite.tenantId, "INSTRUCTOR", actorId);
      } catch (error) { if (error instanceof PrismaSubscriptionError) throw new PrismaOrganizationError(409, error.code); throw error; }
      const membership = await tx.organizationMembership.upsert({
        where: { tenantId_userId: { tenantId: invite.tenantId, userId: actorId } },
        create: {
          tenantId: invite.tenantId,
          userId: actorId,
          status: "active",
          invitedBy: invite.invitedBy,
          roleBindings: { create: roles.map((role) => ({ role })) },
        },
        update: {
          status: "active",
          joinedAt: now,
        },
      });
      await tx.organizationMembershipRole.deleteMany({ where: { membershipId: membership.id } });
      await tx.organizationMembershipRole.createMany({
        data: roles.map((role) => ({ membershipId: membership.id, role })),
      });
      await tx.auditEvent.create({
        data: {
          tenantId: invite.tenantId,
          actorId,
          action: "organization.invitation.accepted",
          resourceType: "organizationInvitation",
          resourceId: invite.id,
          requestId,
          metadata: { membershipId: membership.id, roles },
        },
      });
      return { organizationId: invite.tenantId, membershipId: membership.id, roles };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  }

  async removeMember(actorId: string, organizationId: string, targetUserId: string, requestId: string) {
    return this.prisma.$transaction(async (tx) => {
      const organization = await tx.organization.findFirst({ where: { id: organizationId, status: "active" }, select: { kind: true } });
      if (!organization || organization.kind === "company") throw new PrismaOrganizationError(404, "NOT_FOUND");
      const actorMember = await tx.organizationMembership.findFirst({
        where: { tenantId: organizationId, userId: actorId, status: "active" },
        include: { roleBindings: { select: { role: true } } },
      });
      const actorRoles = actorMember?.roleBindings.map((r) => r.role) ?? [];
      if (!actorMember || !rolesAllow(actorRoles, "member.manage")) {
        throw new PrismaOrganizationError(403, "FORBIDDEN");
      }
      const target = await tx.organizationMembership.findFirst({
        where: { tenantId: organizationId, userId: targetUserId, status: "active" },
        include: { roleBindings: { select: { role: true } } },
      });
      if (!target) throw new PrismaOrganizationError(404, "NOT_FOUND");
      const targetRoles = target.roleBindings.map((r) => r.role);
      const ownerRole = "ORGANIZATION_ADMIN";
      if (targetRoles.includes(ownerRole)) {
        const owners = await tx.organizationMembership.count({
          where: {
            tenantId: organizationId,
            status: "active",
            roleBindings: { some: { role: ownerRole } },
          },
        });
        if (owners <= 1) throw new PrismaOrganizationError(409, "LAST_OWNER");
      }
      await tx.organizationMembership.update({ where: { id: target.id }, data: { status: "left" } });
      await tx.auditEvent.create({
        data: {
          tenantId: organizationId,
          actorId,
          action: "organization.member.removed",
          resourceType: "organizationMembership",
          resourceId: target.id,
          requestId,
          metadata: { targetUserId },
        },
      });
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  }
}
