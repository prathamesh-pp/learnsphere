import { Prisma, type OnboardingRequestType, type OrganizationRole, type PrismaClient } from "@prisma/client";
import { randomUUID } from "node:crypto";

export class PrismaOnboardingError extends Error {
  constructor(readonly status: 403 | 404 | 409 | 422, readonly code: string) { super(code); this.name = "PrismaOnboardingError"; }
}

type RequestDetails = Record<string, unknown>;
const roleForType: Partial<Record<OnboardingRequestType, OrganizationRole>> = { INSTRUCTOR: "INSTRUCTOR", RECRUITER: "RECRUITER" };

export class PrismaOnboardingService {
  constructor(private readonly prisma: PrismaClient) {}

  async submit(userId: string, type: OnboardingRequestType, details: RequestDetails, requestId: string) {
    if (type === "ORGANIZATION") {
      const name = text(details.name, 2, 120); const slug = text(details.slug, 3, 80)?.toLowerCase();
      const kind = details.kind;
      if (!name || !slug || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) || (kind !== "company" && kind !== "institution" && kind !== "program")) throw new PrismaOnboardingError(422, "VALIDATION_ERROR");
      details = { name, slug, kind, description: text(details.description, 0, 1000) };
    } else if (type === "INSTRUCTOR") {
      const organizationName = text(details.organizationName, 2, 120); const profile = text(details.profile, 20, 4000);
      if (!organizationName || !profile) throw new PrismaOnboardingError(422, "VALIDATION_ERROR");
      details = { organizationName, profile };
    } else {
      const companyName = text(details.companyName, 2, 120); const position = text(details.position, 2, 120);
      const purpose = text(details.purpose, 20, 3000); const companyWebsite = optionalHttpsUrl(details.companyWebsite);
      if (!companyName || !position || !purpose || companyWebsite === false) throw new PrismaOnboardingError(422, "VALIDATION_ERROR");
      details = { companyName, position, purpose, ...(companyWebsite ? { companyWebsite } : {}) };
    }
    return this.prisma.$transaction(async (tx) => {
      const account = await tx.user.findFirst({ where: { id: userId, status: "active" }, select: { id: true } });
      if (!account) throw new PrismaOnboardingError(404, "NOT_FOUND");
      const existing = await tx.onboardingRequest.findUnique({ where: { userId_type: { userId, type } } });
      if (existing?.status === "PENDING" || existing?.status === "APPROVED") throw new PrismaOnboardingError(409, "REQUEST_ALREADY_ACTIVE");
      const now = new Date();
      const request = existing
        ? await tx.onboardingRequest.update({ where: { id: existing.id }, data: { details: details as Prisma.InputJsonValue, status: "PENDING", submittedAt: now, reviewedAt: null, reviewedBy: null, reviewNote: null, organizationId: null } })
        : await tx.onboardingRequest.create({ data: { userId, type, details: details as Prisma.InputJsonValue, status: "PENDING", submittedAt: now } });
      await tx.auditEvent.create({ data: { actorId: userId, action: "onboarding.request.submitted", resourceType: "onboardingRequest", resourceId: request.id, requestId, metadata: { type } } });
      return this.publicRequest(request);
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  }

  async mine(userId: string) {
    const rows = await this.prisma.onboardingRequest.findMany({ where: { userId }, orderBy: { updatedAt: "desc" } });
    return rows.map((row) => this.publicRequest(row));
  }

  async pending() {
    const rows = await this.prisma.onboardingRequest.findMany({ where: { status: "PENDING" }, include: { applicant: { select: { id: true, emailNormalized: true, displayName: true } } }, orderBy: { submittedAt: "asc" }, take: 100 });
    return Promise.all(rows.map(async ({ applicant, ...row }) => {
      const details = row.details as { organizationName?: string; companyName?: string };
      const expectedName = row.type === "INSTRUCTOR" ? details.organizationName : row.type === "RECRUITER" ? details.companyName : undefined;
      const organizations = expectedName ? await this.prisma.organization.findMany({ where: { name: { equals: expectedName, mode: "insensitive" }, status: "active", ...(row.type === "RECRUITER" ? { kind: "company" as const } : {}) }, select: { id: true, name: true, kind: true }, take: 10 }) : [];
      return { ...this.publicRequest(row), applicant, organizations };
    }));
  }

  async review(reviewerId: string, requestId: string, decision: "APPROVED" | "REJECTED", input: { organizationId?: string; note?: string }, auditRequestId: string) {
    return this.prisma.$transaction(async (tx) => {
      const request = await tx.onboardingRequest.findFirst({ where: { id: requestId, status: "PENDING" }, include: { applicant: { select: { id: true, status: true, displayName: true } } } });
      if (!request || request.applicant.status !== "active") throw new PrismaOnboardingError(404, "NOT_FOUND");
      const now = new Date();
      let organizationId: string | null = null;
      if (decision === "APPROVED") {
        if (request.type === "ORGANIZATION") {
          const details = request.details as { name: string; slug: string; kind: "company" | "institution" | "program" };
          const organization = await tx.organization.create({ data: { name: details.name, slug: details.slug, kind: details.kind, status: "active", settings: {}, createdBy: request.userId } });
          organizationId = organization.id;
          await tx.organizationMembership.create({ data: { tenantId: organization.id, userId: request.userId, status: "active", invitedBy: reviewerId, roleBindings: { create: [{ role: details.kind === "company" ? "COMPANY_ADMIN" : "ORGANIZATION_ADMIN" }] } } });
        } else {
          const organization = input.organizationId ? await tx.organization.findFirst({ where: { id: input.organizationId, status: "active" } }) : null;
          const details = request.details as { organizationName: string; companyName?: string };
          const expectedName = request.type === "INSTRUCTOR" ? details.organizationName : details.companyName;
          const role = roleForType[request.type];
          if (!organization || !role || organization.name.toLocaleLowerCase() !== expectedName?.toLocaleLowerCase() || (role === "RECRUITER" && organization.kind !== "company")) throw new PrismaOnboardingError(422, "ORGANIZATION_MATCH_REQUIRED");
          organizationId = organization.id;
          const membership = await tx.organizationMembership.findUnique({ where: { tenantId_userId: { tenantId: organization.id, userId: request.userId } }, include: { roleBindings: { select: { role: true } } } });
          if (membership?.status === "suspended") throw new PrismaOnboardingError(409, "MEMBERSHIP_SUSPENDED");
          if (!membership) await tx.organizationMembership.create({ data: { tenantId: organization.id, userId: request.userId, status: "active", invitedBy: reviewerId, roleBindings: { create: [{ role }] } } });
          else {
            if (membership.status === "left") await tx.organizationMembership.update({ where: { id: membership.id }, data: { status: "active", joinedAt: now } });
            if (!membership.roleBindings.some(({ role: existingRole }) => existingRole === role)) await tx.organizationMembershipRole.create({ data: { membershipId: membership.id, role } });
          }
        }
      }
      const updated = await tx.onboardingRequest.update({ where: { id: request.id }, data: { status: decision, organizationId, reviewedBy: reviewerId, reviewedAt: now, reviewNote: input.note?.trim() || null } });
      await tx.socialNotification.upsert({
        where: { userId_dedupeKey: { userId: request.userId, dedupeKey: `onboarding:${request.id}:${decision}:${now.getTime()}` } },
        create: {
          userId: request.userId,
          actorId: reviewerId,
          kind: decision === "APPROVED" ? "onboarding_approved" : "onboarding_rejected",
          resourceId: request.id,
          dedupeKey: `onboarding:${request.id}:${decision}:${now.getTime()}`,
        },
        update: {},
      });
      await tx.auditEvent.create({ data: { tenantId: organizationId, actorId: reviewerId, action: `onboarding.request.${decision.toLowerCase()}`, resourceType: "onboardingRequest", resourceId: request.id, requestId: auditRequestId, metadata: { type: request.type, applicantId: request.userId, ...(organizationId ? { organizationId } : {}), noteProvided: Boolean(input.note?.trim()) } } });
      return this.publicRequest(updated);
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  }

  private publicRequest<T extends { id: string; type: OnboardingRequestType; status: string; details: Prisma.JsonValue; organizationId: string | null; reviewNote: string | null; submittedAt: Date | null; reviewedAt: Date | null; createdAt: Date; updatedAt: Date }>(request: T) {
    return { id: request.id, type: request.type, status: request.status, details: request.details, organizationId: request.organizationId, reviewNote: request.reviewNote, submittedAt: request.submittedAt, reviewedAt: request.reviewedAt, createdAt: request.createdAt, updatedAt: request.updatedAt };
  }
}

function text(value: unknown, min: number, max: number): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length >= min && trimmed.length <= max ? trimmed : undefined;
}
function optionalHttpsUrl(value: unknown): string | undefined | false {
  if (value === undefined || value === "") return undefined;
  if (typeof value !== "string" || value.length > 2048) return false;
  try { const url = new URL(value); return url.protocol === "https:" && url.username === "" && url.password === "" ? url.toString() : false; } catch { return false; }
}

export function createOnboardingRequestId() { return `onboarding-${randomUUID()}`; }
