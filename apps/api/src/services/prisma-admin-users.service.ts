import { randomBytes } from "node:crypto";
import { Prisma, type InvitationStatus, type OrganizationRole, type PrismaClient } from "@prisma/client";
import type { EmailProvider } from "./email.service.js";
import { hashPassword } from "./password.service.js";
import { sha256 } from "../security/auth-crypto.js";

const INVITATION_TTL_DAYS = 7;

export class PrismaAdminUsersError extends Error {
  constructor(readonly status: 400 | 403 | 404 | 409 | 410 | 422, readonly code: string, message?: string) {
    super(message ?? code);
    this.name = "PrismaAdminUsersError";
  }
}

export class PrismaAdminUsersService {
  constructor(private readonly prisma: PrismaClient) {}

  async overview() {
    const now = new Date();
    const [totalUsers, suspendedUsers, instructors, recruiters, organizations, pendingInvitations, recentAuditEvents] = await Promise.all([
      this.prisma.user.count(),
      this.prisma.user.count({ where: { status: "suspended" } }),
      this.prisma.organizationMembership.count({
        where: { status: "active", roleBindings: { some: { role: "INSTRUCTOR" } } },
      }),
      this.prisma.organizationMembership.count({
        where: {
          status: "active",
          roleBindings: { some: { role: { in: ["RECRUITER", "HIRING_MANAGER", "RECRUITMENT_ADMIN"] } } },
        },
      }),
      this.prisma.organization.count({ where: { status: "active" } }),
      this.prisma.organizationInvitation.count({ where: { status: "pending", expiresAt: { gt: now } } }),
      this.prisma.auditEvent.count({ where: { occurredAt: { gte: new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000) } } }),
    ]);
    return {
      totalUsers,
      suspendedUsers,
      instructors,
      recruiters,
      organizations,
      pendingInvitations,
      recentAuditEvents,
    };
  }

  async listUsers(filters: { role?: string; status?: "active" | "suspended"; search?: string; limit?: number } = {}) {
    const take = Math.min(Math.max(filters.limit ?? 50, 1), 100);
    const search = filters.search?.trim();
    const roleFilter = filters.role?.trim().toUpperCase();

    const where: Prisma.UserWhereInput = {
      ...(filters.status ? { status: filters.status } : {}),
      ...(search
        ? {
            OR: [
              { displayName: { contains: search, mode: "insensitive" } },
              { emailNormalized: { contains: search, mode: "insensitive" } },
            ],
          }
        : {}),
      ...(roleFilter === "INSTRUCTOR"
        ? { memberships: { some: { status: "active", roleBindings: { some: { role: "INSTRUCTOR" } } } } }
        : roleFilter === "RECRUITER"
          ? {
              memberships: {
                some: {
                  status: "active",
                  roleBindings: { some: { role: { in: ["RECRUITER", "HIRING_MANAGER", "RECRUITMENT_REVIEWER", "RECRUITMENT_ADMIN"] } } },
                },
              },
            }
          : roleFilter === "STUDENT"
            ? {
                platformGrants: { none: { revokedAt: null, expiresAt: { gt: new Date() } } },
                memberships: {
                  none: {
                    status: "active",
                    roleBindings: {
                      some: {
                        role: {
                          in: [
                            "INSTRUCTOR",
                            "RECRUITER",
                            "HIRING_MANAGER",
                            "RECRUITMENT_REVIEWER",
                            "RECRUITMENT_ADMIN",
                            "COMPANY_ADMIN",
                            "ORGANIZATION_ADMIN",
                          ],
                        },
                      },
                    },
                  },
                },
              }
            : {}),
    };

    const users = await this.prisma.user.findMany({
      where,
      select: {
        id: true,
        emailNormalized: true,
        displayName: true,
        status: true,
        createdAt: true,
        memberships: {
          where: { status: "active" },
          select: {
            id: true,
            organization: { select: { id: true, name: true, kind: true } },
            roleBindings: { select: { role: true } },
          },
        },
        platformGrants: {
          where: { revokedAt: null, expiresAt: { gt: new Date() } },
          select: { roleKey: true },
        },
      },
      orderBy: { createdAt: "desc" },
      take,
    });

    return users.map((u) => ({
      id: u.id,
      email: u.emailNormalized,
      displayName: u.displayName,
      status: u.status,
      createdAt: u.createdAt,
      isPlatformAdmin: u.platformGrants.some((g) => g.roleKey === "PLATFORM_ADMIN"),
      memberships: u.memberships.map((m) => ({
        id: m.id,
        organizationId: m.organization.id,
        organizationName: m.organization.name,
        organizationKind: m.organization.kind,
        roles: m.roleBindings.map((r) => r.role),
      })),
    }));
  }

  async updateUserStatus(actorId: string, targetUserId: string, status: "active" | "suspended", requestId: string) {
    if (actorId === targetUserId) {
      throw new PrismaAdminUsersError(409, "SELF_STATUS_CHANGE_FORBIDDEN", "You cannot suspend your own account.");
    }
    return this.prisma.$transaction(async (tx) => {
      const target = await tx.user.findUnique({
        where: { id: targetUserId },
        include: {
          platformGrants: { where: { roleKey: "PLATFORM_ADMIN", revokedAt: null, expiresAt: { gt: new Date() } }, select: { id: true } },
        },
      });
      if (!target) throw new PrismaAdminUsersError(404, "NOT_FOUND", "User not found.");
      if (status === "suspended" && target.platformGrants.length > 0) {
        throw new PrismaAdminUsersError(403, "PLATFORM_ADMIN_PROTECTED", "Platform Admin accounts cannot be suspended from this screen.");
      }
      const updated = await tx.user.update({
        where: { id: targetUserId },
        data: { status },
        select: { id: true, emailNormalized: true, displayName: true, status: true },
      });
      if (status === "suspended") {
        await tx.authSession.updateMany({
          where: { userId: targetUserId, revokedAt: null },
          data: { revokedAt: new Date() },
        });
      }
      await tx.auditEvent.create({
        data: {
          actorId,
          action: status === "suspended" ? "admin.user.suspended" : "admin.user.reactivated",
          resourceType: "user",
          resourceId: targetUserId,
          requestId,
          metadata: { status },
        },
      });
      return { id: updated.id, email: updated.emailNormalized, displayName: updated.displayName, status: updated.status };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  }

  async listOrganizations(limit = 100) {
    const orgs = await this.prisma.organization.findMany({
      include: { _count: { select: { memberships: { where: { status: "active" } } } } },
      orderBy: { createdAt: "desc" },
      take: Math.min(Math.max(limit, 1), 100),
    });
    return orgs.map((o) => ({
      id: o.id,
      name: o.name,
      slug: o.slug,
      kind: o.kind,
      status: o.status,
      activeMembers: o._count.memberships,
      createdAt: o.createdAt,
    }));
  }

  async createOrganization(
    actorId: string,
    input: { name: string; slug: string; kind: "company" | "institution" | "program"; adminEmail?: string },
    requestId: string,
    emailProvider: EmailProvider,
    webOrigin: string,
    nodeEnv: string,
  ) {
    const slug = input.slug.trim().toLowerCase();
    const existing = await this.prisma.organization.findUnique({ where: { slug }, select: { id: true } });
    if (existing) throw new PrismaAdminUsersError(409, "ORGANIZATION_EXISTS", "An organization with this slug already exists.");

    const organization = await this.prisma.$transaction(async (tx) => {
      const created = await tx.organization.create({
        data: {
          name: input.name.trim(),
          slug,
          kind: input.kind,
          status: "active",
          settings: {},
          createdBy: actorId,
        },
      });
      await tx.auditEvent.create({
        data: {
          tenantId: created.id,
          actorId,
          action: "admin.organization.created",
          resourceType: "organization",
          resourceId: created.id,
          requestId,
          metadata: { kind: input.kind, slug },
        },
      });
      return created;
    });

    let adminInvitation: Awaited<ReturnType<PrismaAdminUsersService["createInvitation"]>> | null = null;
    if (input.adminEmail) {
      const role: OrganizationRole = input.kind === "company" ? "COMPANY_ADMIN" : "ORGANIZATION_ADMIN";
      adminInvitation = await this.createInvitation(
        actorId,
        { organizationId: organization.id, email: input.adminEmail, roles: [role] },
        requestId,
        emailProvider,
        webOrigin,
        nodeEnv,
      );
    }

    return {
      organization: {
        id: organization.id,
        name: organization.name,
        slug: organization.slug,
        kind: organization.kind,
        status: organization.status,
      },
      adminInvitation,
    };
  }

  async createInvitation(
    actorId: string,
    input: { organizationId: string; email: string; roles: OrganizationRole[] },
    requestId: string,
    emailProvider: EmailProvider,
    webOrigin: string,
    nodeEnv: string,
  ) {
    const emailNormalized = input.email.trim().toLowerCase();
    const roles = [...new Set(input.roles)];
    const organization = await this.prisma.organization.findFirst({
      where: { id: input.organizationId, status: "active" },
      select: { id: true, name: true },
    });
    if (!organization) throw new PrismaAdminUsersError(404, "ORGANIZATION_NOT_FOUND", "Organization not found.");

    const existingPending = await this.prisma.organizationInvitation.findFirst({
      where: {
        tenantId: organization.id,
        emailNormalized,
        status: "pending",
        expiresAt: { gt: new Date() },
      },
      select: { id: true },
    });
    if (existingPending) {
      throw new PrismaAdminUsersError(409, "DUPLICATE_INVITATION", "A pending invitation already exists for this email and organization.");
    }

    const rawToken = randomBytes(32).toString("base64url");
    const expiresAt = new Date(Date.now() + INVITATION_TTL_DAYS * 24 * 60 * 60 * 1000);

    const invitation = await this.prisma.$transaction(async (tx) => {
      const created = await tx.organizationInvitation.create({
        data: {
          tenantId: organization.id,
          emailNormalized,
          tokenHash: sha256(rawToken),
          invitedBy: actorId,
          status: "pending",
          expiresAt,
          roleBindings: { create: roles.map((role) => ({ role })) },
        },
      });
      await tx.auditEvent.create({
        data: {
          tenantId: organization.id,
          actorId,
          action: "admin.invitation.created",
          resourceType: "organizationInvitation",
          resourceId: created.id,
          requestId,
          metadata: { emailNormalized, roles },
        },
      });
      return created;
    });

    const inviteUrl = `${webOrigin}/accept-invite?token=${encodeURIComponent(rawToken)}`;
    let deliveredByEmail = false;
    if (emailProvider.isConfigured && emailProvider.sendInvitationEmail) {
      await emailProvider.sendInvitationEmail({
        to: emailNormalized,
        inviteUrl,
        organizationName: organization.name,
        roles,
        expiresInDays: INVITATION_TTL_DAYS,
      });
      deliveredByEmail = true;
    }

    return {
      id: invitation.id,
      organizationId: organization.id,
      organizationName: organization.name,
      email: emailNormalized,
      roles,
      status: invitation.status,
      expiresAt: invitation.expiresAt,
      deliveredByEmail,
      // Safe development-only delivery when email is unconfigured; never exposed in production.
      ...(nodeEnv !== "production" && !deliveredByEmail ? { devInviteUrl: inviteUrl } : {}),
    };
  }

  async listInvitations(status?: InvitationStatus, limit = 100) {
    const rows = await this.prisma.organizationInvitation.findMany({
      where: status ? { status } : {},
      include: {
        organization: { select: { id: true, name: true } },
        sender: { select: { displayName: true, emailNormalized: true } },
        roleBindings: { select: { role: true } },
      },
      orderBy: { createdAt: "desc" },
      take: Math.min(Math.max(limit, 1), 100),
    });
    return rows.map((row) => ({
      id: row.id,
      organizationId: row.organization.id,
      organizationName: row.organization.name,
      email: row.emailNormalized,
      roles: row.roleBindings.map((r) => r.role),
      status: row.status,
      invitedBy: row.sender.displayName,
      expiresAt: row.expiresAt,
      acceptedAt: row.acceptedAt,
      createdAt: row.createdAt,
    }));
  }

  async revokeInvitation(actorId: string, invitationId: string, requestId: string) {
    return this.prisma.$transaction(async (tx) => {
      const invite = await tx.organizationInvitation.findUnique({ where: { id: invitationId } });
      if (!invite || invite.status !== "pending") {
        throw new PrismaAdminUsersError(404, "NOT_FOUND", "Pending invitation not found.");
      }
      await tx.organizationInvitation.update({ where: { id: invitationId }, data: { status: "revoked" } });
      await tx.auditEvent.create({
        data: {
          tenantId: invite.tenantId,
          actorId,
          action: "admin.invitation.revoked",
          resourceType: "organizationInvitation",
          resourceId: invitationId,
          requestId,
          metadata: { emailNormalized: invite.emailNormalized },
        },
      });
      return { id: invitationId, status: "revoked" };
    });
  }

  async listCourses(limit = 50) {
    const rows = await this.prisma.course.findMany({
      include: {
        tenant: { select: { id: true, name: true } },
        owner: { select: { displayName: true } },
        _count: { select: { enrollments: true } },
      },
      orderBy: { updatedAt: "desc" },
      take: Math.min(Math.max(limit, 1), 100),
    });
    return rows.map((c) => ({
      id: c.id,
      title: c.title,
      slug: c.slug,
      status: c.status,
      difficulty: c.difficulty,
      category: c.category,
      pricingMode: c.pricingMode,
      pricePaise: Number(c.pricePaise),
      organizationName: c.tenant?.name ?? "Platform",
      instructorName: c.owner.displayName,
      enrollmentsCount: c._count.enrollments,
      updatedAt: c.updatedAt,
    }));
  }

  async commerceSummary() {
    const [ordersCount, capturedPayments, refundsCount, recentOrders] = await Promise.all([
      this.prisma.order.count(),
      this.prisma.payment.aggregate({
        where: { status: "CAPTURED" },
        _count: { _all: true },
        _sum: { amountPaise: true },
      }),
      this.prisma.refund.count(),
      this.prisma.order.findMany({
        include: { user: { select: { displayName: true, emailNormalized: true } } },
        orderBy: { createdAt: "desc" },
        take: 20,
      }),
    ]);
    return {
      ordersCount,
      capturedPaymentsCount: capturedPayments._count._all,
      grossRevenuePaise: Number(capturedPayments._sum.amountPaise ?? 0n),
      refundsCount,
      recentOrders: recentOrders.map((o) => ({
        id: o.id,
        orderNumber: o.orderNumber,
        status: o.status,
        totalPaise: Number(o.totalPaise),
        buyerName: o.user.displayName,
        buyerEmail: o.user.emailNormalized,
        createdAt: o.createdAt,
      })),
    };
  }

  async listAuditLogs(limit = 50) {
    const rows = await this.prisma.auditEvent.findMany({
      include: {
        actor: { select: { displayName: true, emailNormalized: true } },
        tenant: { select: { name: true } },
      },
      orderBy: { occurredAt: "desc" },
      take: Math.min(Math.max(limit, 1), 100),
    });
    return rows.map((row) => ({
      id: row.id,
      action: row.action,
      resourceType: row.resourceType,
      resourceId: row.resourceId,
      actorName: row.actor?.displayName ?? "System",
      organizationName: row.tenant?.name ?? null,
      occurredAt: row.occurredAt,
      metadata: row.metadata,
    }));
  }

  async getInvitationPreview(rawToken: string) {
    const token = rawToken.trim();
    if (token.length < 20) throw new PrismaAdminUsersError(404, "INVITATION_INVALID", "This invitation link is invalid.");
    const invite = await this.prisma.organizationInvitation.findUnique({
      where: { tokenHash: sha256(token) },
      include: {
        organization: { select: { name: true, kind: true } },
        roleBindings: { select: { role: true } },
      },
    });
    if (!invite) throw new PrismaAdminUsersError(404, "INVITATION_INVALID", "This invitation link is invalid.");
    if (invite.status === "accepted") throw new PrismaAdminUsersError(409, "INVITATION_USED", "This invitation has already been used.");
    if (invite.status === "revoked") throw new PrismaAdminUsersError(410, "INVITATION_REVOKED", "This invitation has been revoked by an administrator.");
    if (invite.status === "expired" || invite.expiresAt <= new Date()) {
      throw new PrismaAdminUsersError(410, "INVITATION_EXPIRED", "This invitation has expired. Ask your administrator for a new invitation.");
    }
    const existingUser = await this.prisma.user.findUnique({
      where: { emailNormalized: invite.emailNormalized },
      select: { id: true, status: true },
    });
    return {
      organizationName: invite.organization.name,
      organizationKind: invite.organization.kind,
      email: invite.emailNormalized,
      roles: invite.roleBindings.map((r) => r.role),
      expiresAt: invite.expiresAt,
      existingAccount: Boolean(existingUser),
      accountSuspended: existingUser?.status === "suspended",
    };
  }

  async acceptInvitationWithPassword(
    rawToken: string,
    input: { displayName?: string; password: string },
    requestId: string,
  ) {
    const tokenHash = sha256(rawToken.trim());
    const now = new Date();
    const passwordHash = await hashPassword(input.password);

    return this.prisma.$transaction(async (tx) => {
      const invite = await tx.organizationInvitation.findUnique({
        where: { tokenHash },
        include: {
          organization: { select: { id: true, name: true } },
          roleBindings: { select: { role: true } },
        },
      });
      if (!invite) throw new PrismaAdminUsersError(404, "INVITATION_INVALID", "This invitation link is invalid.");
      if (invite.status === "accepted") throw new PrismaAdminUsersError(409, "INVITATION_USED", "This invitation has already been used.");
      if (invite.status === "revoked") throw new PrismaAdminUsersError(410, "INVITATION_REVOKED", "This invitation has been revoked by an administrator.");
      if (invite.status === "expired" || invite.expiresAt <= now) {
        if (invite.status === "pending") {
          await tx.organizationInvitation.update({ where: { id: invite.id }, data: { status: "expired" } });
        }
        throw new PrismaAdminUsersError(410, "INVITATION_EXPIRED", "This invitation has expired.");
      }

      const claimed = await tx.organizationInvitation.updateMany({
        where: { id: invite.id, status: "pending", expiresAt: { gt: now } },
        data: { status: "accepted", acceptedAt: now },
      });
      if (claimed.count !== 1) throw new PrismaAdminUsersError(409, "INVITATION_USED", "This invitation has already been used.");

      let user = await tx.user.findUnique({
        where: { emailNormalized: invite.emailNormalized },
        select: { id: true, status: true },
      });
      if (user?.status === "suspended") {
        throw new PrismaAdminUsersError(403, "ACCOUNT_SUSPENDED", "This account is suspended. Contact an administrator.");
      }

      if (!user) {
        const displayName = input.displayName?.trim() || invite.emailNormalized.split("@")[0] || "Member";
        user = await tx.user.create({
          data: {
            emailNormalized: invite.emailNormalized,
            displayName,
            status: "active",
            emailVerifiedAt: now,
            credential: {
              create: {
                passwordHash,
                passwordChangedAt: now,
                mfaEnabled: false,
                recoveryCodeHashes: [],
              },
            },
          },
          select: { id: true, status: true },
        });
      }

      await tx.organizationInvitation.update({
        where: { id: invite.id },
        data: { acceptedBy: user.id },
      });

      const roles = invite.roleBindings.map((r) => r.role);
      const membership = await tx.organizationMembership.upsert({
        where: { tenantId_userId: { tenantId: invite.tenantId, userId: user.id } },
        create: {
          tenantId: invite.tenantId,
          userId: user.id,
          status: "active",
          invitedBy: invite.invitedBy,
          joinedAt: now,
        },
        update: { status: "active", joinedAt: now },
      });

      for (const role of roles) {
        await tx.organizationMembershipRole.upsert({
          where: { membershipId_role: { membershipId: membership.id, role } },
          create: { membershipId: membership.id, role },
          update: {},
        });
      }

      await tx.auditEvent.create({
        data: {
          tenantId: invite.tenantId,
          actorId: user.id,
          action: "organization.invitation.accepted",
          resourceType: "organizationInvitation",
          resourceId: invite.id,
          requestId,
          metadata: { roles, membershipId: membership.id },
        },
      });

      return {
        activated: true,
        organizationName: invite.organization.name,
        roles,
      };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  }
}
