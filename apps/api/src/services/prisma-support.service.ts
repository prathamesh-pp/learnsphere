import { randomBytes } from "node:crypto";
import type { Prisma, PrismaClient, SupportTicketPriority, SupportTicketStatus } from "@prisma/client";

export class PrismaSupportError extends Error {
  constructor(readonly status: 400 | 403 | 404 | 409, readonly code: string) { super(code); }
}

export class PrismaSupportService {
  constructor(private readonly prisma: PrismaClient) {}

  async list(actorId: string, platformAdmin = false, filters: { status?: SupportTicketStatus; category?: string; search?: string; page?: number; limit?: number } = {}) {
    const memberships = platformAdmin ? [] : await this.prisma.organizationMembership.findMany({
      where: { userId: actorId, status: "active", organization: { status: "active" }, roleBindings: { some: { role: "ORGANIZATION_ADMIN" } } },
      select: { tenantId: true },
    });
    const where: Prisma.SupportTicketWhereInput = {
      ...(platformAdmin ? {} : { OR: [{ requesterId: actorId }, ...(memberships.length ? [{ tenantId: { in: memberships.map((m) => m.tenantId) } }] : [])] }),
      ...(filters.status ? { status: filters.status } : {}), ...(filters.category ? { category: filters.category } : {}),
      ...(filters.search ? { AND: [{ OR: [{ reference: { contains: filters.search, mode: "insensitive" } }, { subject: { contains: filters.search, mode: "insensitive" } }] }] } : {}),
    };
    const page = Math.min(Math.max(filters.page ?? 1, 1), 1000); const take = Math.min(Math.max(filters.limit ?? 25, 1), 100);
    const [tickets, total] = await Promise.all([this.prisma.supportTicket.findMany({
      where,
      include: { organization: { select: { id: true, name: true } }, requester: { select: { id: true, displayName: true } }, assignee: { select: { id: true, displayName: true } }, _count: { select: { replies: true } } },
      orderBy: { updatedAt: "desc" }, take, skip: (page - 1) * take,
    }), this.prisma.supportTicket.count({ where })]);
    return { items: tickets, page, limit: take, total, pages: Math.ceil(total / take) };
  }

  async create(actorId: string, input: { tenantId?: string; subject: string; description: string; category: string; priority?: SupportTicketPriority }) {
    if (input.tenantId) {
      const membership = await this.prisma.organizationMembership.findFirst({ where: { tenantId: input.tenantId, userId: actorId, status: "active", organization: { status: "active" } }, select: { id: true } });
      if (!membership) throw new PrismaSupportError(404, "NOT_FOUND");
    }
    const ticket = await this.prisma.supportTicket.create({ data: {
      reference: `LS-${randomBytes(5).toString("hex").toUpperCase()}`,
      requesterId: actorId, tenantId: input.tenantId ?? null, subject: input.subject,
      description: input.description, category: input.category, priority: input.priority ?? "NORMAL",
      replies: { create: { authorId: actorId, body: input.description } },
    }, include: { replies: true } });
    await this.prisma.auditEvent.create({ data: { ...(input.tenantId ? { tenantId: input.tenantId } : {}), actorId, action: "support.ticket.created", resourceType: "supportTicket", resourceId: ticket.id, requestId: ticket.reference, metadata: { category: ticket.category, priority: ticket.priority } } });
    return ticket;
  }

  private async visible(ticketId: string, actorId: string, platformAdmin: boolean) {
    const ticket = await this.prisma.supportTicket.findUnique({ where: { id: ticketId }, include: { organization: { select: { id: true } } } });
    if (!ticket) throw new PrismaSupportError(404, "NOT_FOUND");
    if (platformAdmin || ticket.requesterId === actorId) return ticket;
    if (ticket.tenantId) {
      const admin = await this.prisma.organizationMembership.findFirst({ where: { tenantId: ticket.tenantId, userId: actorId, status: "active", roleBindings: { some: { role: "ORGANIZATION_ADMIN" } } }, select: { id: true } });
      if (admin) return ticket;
    }
    throw new PrismaSupportError(404, "NOT_FOUND");
  }

  async get(ticketId: string, actorId: string, platformAdmin = false) {
    const ticket = await this.visible(ticketId, actorId, platformAdmin);
    return this.prisma.supportTicket.findUniqueOrThrow({ where: { id: ticket.id }, include: { organization: { select: { id: true, name: true } }, requester: { select: { id: true, displayName: true } }, assignee: { select: { id: true, displayName: true } }, replies: { include: { author: { select: { id: true, displayName: true } } }, orderBy: { createdAt: "asc" } } } });
  }

  async reply(ticketId: string, actorId: string, body: string, platformAdmin = false) {
    const ticket = await this.visible(ticketId, actorId, platformAdmin);
    return this.prisma.$transaction(async (tx) => {
      const reply = await tx.supportTicketReply.create({ data: { ticketId: ticket.id, authorId: actorId, body }, include: { author: { select: { id: true, displayName: true } } } });
      await tx.supportTicket.update({ where: { id: ticket.id }, data: { status: platformAdmin && ticket.status === "OPEN" ? "IN_PROGRESS" : "WAITING_FOR_RESPONSE" } });
      await tx.auditEvent.create({ data: { ...(ticket.tenantId ? { tenantId: ticket.tenantId } : {}), actorId, action: "support.ticket.replied", resourceType: "supportTicket", resourceId: ticket.id, requestId: ticket.reference } });
      return reply;
    });
  }

  async update(actorId: string, ticketId: string, input: { status?: SupportTicketStatus; assignedToId?: string | null; priority?: SupportTicketPriority }, requestId: string) {
    const ticket = await this.prisma.supportTicket.findUnique({ where: { id: ticketId }, select: { id: true, tenantId: true } });
    if (!ticket) throw new PrismaSupportError(404, "NOT_FOUND");
    if (input.assignedToId) {
      const admin = await this.prisma.user.findFirst({ where: { id: input.assignedToId, status: "active", platformGrants: { some: { roleKey: "PLATFORM_ADMIN", revokedAt: null, startsAt: { lte: new Date() }, expiresAt: { gt: new Date() }, permissions: { has: "users.manage" } } } }, select: { id: true } });
      if (!admin) throw new PrismaSupportError(404, "NOT_FOUND");
    }
    return this.prisma.$transaction(async (tx) => {
      const row = await tx.supportTicket.update({ where: { id: ticketId }, data: input, include: { assignee: { select: { id: true, displayName: true } } } });
      await tx.auditEvent.create({ data: { ...(ticket.tenantId ? { tenantId: ticket.tenantId } : {}), actorId, action: "support.ticket.updated", resourceType: "supportTicket", resourceId: ticketId, requestId, metadata: input as Prisma.InputJsonObject } });
      return row;
    });
  }
}
