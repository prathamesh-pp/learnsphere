import {
  InterviewStatus,
  InterviewType,
  JobApplicationStatus,
  JobEmploymentType,
  JobSizeRange,
  JobStatus,
  OpportunityType,
  Prisma,
  WorkMode,
  type PrismaClient,
} from "@prisma/client";
import { rolesAllow } from "../authorization/organization-policy.js";

export class PrismaJobsError extends Error {
  constructor(readonly status: 400 | 403 | 404 | 409 | 422, readonly code: string) {
    super(code);
    this.name = "PrismaJobsError";
  }
}

const OBJECT_ID_PATTERN = /^[a-f\d]{24}$/i;

type ListingFilters = {
  cursor?: string;
  limit?: number;
  type?: OpportunityType;
  workMode?: WorkMode;
  employmentType?: JobEmploymentType;
  experienceMaximum?: number;
  postedWithinDays?: number;
  location?: string;
  skill?: string;
  company?: string;
  q?: string;
  sort?: "recent" | "deadline";
};

type ListingCursor = { date: Date; id: string; rank?: number };

function assertValidId(value: string, status: 400 | 404 = 404): string {
  if (!OBJECT_ID_PATTERN.test(value)) {
    throw new PrismaJobsError(status, status === 400 ? "VALIDATION_ERROR" : "NOT_FOUND");
  }
  return value;
}

function isUniqueConstraintError(error: unknown): boolean {
  return Boolean(
    error &&
      typeof error === "object" &&
      "code" in error &&
      (error as { code?: unknown }).code === "P2002",
  );
}

function encodeCursor(date: Date, id: string, rank?: number): string {
  return Buffer.from(JSON.stringify({ date: date.toISOString(), id, ...(rank === undefined ? {} : { rank }) })).toString("base64url");
}

function decodeCursor(value?: string): ListingCursor | undefined {
  if (!value) return undefined;
  try {
    const parsed = JSON.parse(Buffer.from(value, "base64url").toString("utf8")) as {
      date?: unknown;
      id?: unknown;
      rank?: unknown;
    };
    if (
      typeof parsed.date !== "string" ||
      !Number.isFinite(Date.parse(parsed.date)) ||
      typeof parsed.id !== "string" ||
      !OBJECT_ID_PATTERN.test(parsed.id) ||
      (parsed.rank !== undefined && (typeof parsed.rank !== "number" || !Number.isFinite(parsed.rank) || parsed.rank < 0))
    ) {
      throw new Error("Invalid cursor");
    }
    return {
      date: new Date(parsed.date),
      id: parsed.id,
      ...(typeof parsed.rank === "number" ? { rank: parsed.rank } : {}),
    };
  } catch {
    throw new PrismaJobsError(400, "INVALID_CURSOR");
  }
}

const LISTING_TRANSITIONS: Record<string, Record<string, JobStatus>> = {
  DRAFT: { submit: "PENDING_REVIEW", archive: "ARCHIVED" },
  REJECTED: { submit: "PENDING_REVIEW", archive: "ARCHIVED" },
  PUBLISHED: { pause: "PAUSED", close: "CLOSED" },
  PAUSED: { resume: "PUBLISHED", close: "CLOSED", archive: "ARCHIVED" },
  CLOSED: { archive: "ARCHIVED" },
};

const APPLICATION_TRANSITIONS: Record<string, readonly JobApplicationStatus[]> = {
  SUBMITTED: ["UNDER_REVIEW", "REJECTED"],
  UNDER_REVIEW: ["SHORTLISTED", "INTERVIEW", "REJECTED"],
  SHORTLISTED: ["INTERVIEW", "SELECTED", "REJECTED"],
  INTERVIEW: ["SELECTED", "OFFERED", "REJECTED"],
  SELECTED: ["OFFERED", "REJECTED"],
  OFFERED: ["HIRED", "REJECTED"],
};

function profileView(profile: {
  headline: string;
  bio: string;
  location: string | null;
  skills: string[];
  education: string[];
  experience: string[];
  visibility: string;
  career: unknown;
} | null) {
  if (!profile) return null;
  const career = (profile.career && typeof profile.career === "object" ? profile.career : {}) as Record<string, unknown>;
  return {
    headline: profile.headline,
    about: profile.bio,
    location: profile.location,
    preferredLocations: (career.preferredLocations as string[] | undefined) ?? [],
    skills: profile.skills ?? [],
    skillLevels: (career.skillLevels as unknown[] | undefined) ?? [],
    education: profile.education ?? [],
    experience: profile.experience ?? [],
    projects: (career.projects as unknown[] | undefined) ?? [],
    certifications: (career.certifications as unknown[] | undefined) ?? [],
    languages: (career.languages as unknown[] | undefined) ?? [],
    employmentStatus: career.employmentStatus,
    yearsExperience: career.yearsExperience,
    jobPreferences: career.jobPreferences,
    availability: career.availability,
    expectedCompensation: career.expectedCompensation,
    recruiterDiscovery: Boolean(career.recruiterDiscovery),
    visibility: profile.visibility,
  };
}

function candidateInterviewView(interview: {
  id: string;
  applicationId: string;
  organizationId: string;
  title: string;
  type: InterviewType;
  startsAt: Date;
  durationMinutes: number;
  timezone: string;
  location: string | null;
  meetingDetails: string | null;
  candidateInstructions: string;
  status: InterviewStatus;
  candidateFeedback: string | null;
  createdAt: Date;
  updatedAt: Date;
}) {
  return {
    id: interview.id,
    applicationId: interview.applicationId,
    organizationId: interview.organizationId,
    title: interview.title,
    type: interview.type,
    startsAt: interview.startsAt,
    durationMinutes: interview.durationMinutes,
    timezone: interview.timezone,
    location: interview.location,
    meetingDetails: interview.meetingDetails,
    candidateInstructions: interview.candidateInstructions,
    status: interview.status,
    candidateFeedback: interview.candidateFeedback,
    createdAt: interview.createdAt,
    updatedAt: interview.updatedAt,
  };
}

const publicListingFields = ["title", "description", "responsibilities", "qualifications", "preferredQualifications", "skills", "employmentType", "opportunityType", "experienceMinimum", "experienceMaximum", "educationRequirements", "location", "locations", "workMode", "openings", "compensation", "benefits", "applicationDeadline", "startDate", "applicationInstructions", "status", "createdAt", "updatedAt"] as const;
function publicListingView(listing: Record<string, any>): { id: string; _id: string; title: string; [key: string]: any } {
  return { id: listing.id, _id: listing.id, title: listing.title, ...Object.fromEntries(publicListingFields.map((field) => [field, listing[field]])), applicationQuestions: (listing.applicationQuestions ?? []).map((question: Record<string, unknown>) => ({ id: question.id, questionKey: question.questionKey, prompt: question.prompt, position: question.position, required: question.required, type: question.type })) };
}

export class PrismaJobsService {
  constructor(private readonly prisma: PrismaClient) {}

  private async authorizeOrganization(
    db: Prisma.TransactionClient | PrismaClient,
    actorId: string,
    organizationId: string,
    permission: string,
  ): Promise<string> {
    assertValidId(actorId);
    assertValidId(organizationId);

    const [organization, membership] = await Promise.all([
      db.organization.findFirst({
        where: { id: organizationId, status: "active" },
        select: { id: true, kind: true },
      }),
      db.organizationMembership.findFirst({
        where: { tenantId: organizationId, userId: actorId, status: "active" },
        include: { roleBindings: { select: { role: true } } },
      }),
    ]);

    if (!organization || !membership) throw new PrismaJobsError(404, "NOT_FOUND");
    const roles = membership.roleBindings.map((r) => r.role);
    if (organization.kind === "institution") {
      const placementPermissionMap: Record<string, string> = {
        "jobs.read": "placement.read",
        "jobs.manage": "placement.manage",
        "applications.read": "placement.applications.read",
        "applications.manage": "placement.applications.manage",
        "interviews.manage": "placement.interviews.manage",
      };
      const mapped = placementPermissionMap[permission];
      if (!mapped) throw new PrismaJobsError(404, "NOT_FOUND");
      if (!rolesAllow(roles, mapped)) throw new PrismaJobsError(403, "FORBIDDEN");
      return organizationId;
    }
    // Placement and recruitment management is institute-owned. Company-kind
    // organizations are retained for historical profile references only.
    throw new PrismaJobsError(404, "NOT_FOUND");
  }

  private async assertPlatformModerator(db: Prisma.TransactionClient | PrismaClient, actorId: string) {
    assertValidId(actorId);
    const now = new Date();
    const grant = await db.platformGrant.findFirst({
      where: {
        userId: actorId,
        revokedAt: null,
        startsAt: { lte: now },
        expiresAt: { gt: now },
        permissions: { has: "jobs.listing.moderate" },
      },
      select: { id: true },
    });
    if (!grant) throw new PrismaJobsError(403, "FORBIDDEN");
  }

  private async notifyUser(
    db: Prisma.TransactionClient | PrismaClient,
    userId: string,
    actorId: string,
    kind: string,
    resourceId: string,
    dedupeKey: string,
  ) {
    const pref = await db.socialNotificationPreference.findUnique({
      where: { userId },
      select: { jobs: true },
    });
    if (pref?.jobs === false) return;
    await db.socialNotification.upsert({
      where: { userId_dedupeKey: { userId, dedupeKey } },
      create: { userId, actorId, kind, resourceId, dedupeKey },
      update: {},
    });
  }

  private async searchListingPage(
    filters: ListingFilters,
    companyOrgIds: string[] | undefined,
    searchQuery: string,
    now: Date,
    limit: number,
    cursor: ListingCursor | undefined,
    sortByDeadline: boolean,
  ) {
    if (cursor && cursor.rank === undefined) throw new PrismaJobsError(400, "INVALID_CURSOR");

    const vector = Prisma.sql`(
      setweight(to_tsvector('simple', coalesce(j."title", '')), 'A') ||
      setweight(to_tsvector('simple', coalesce(public.learnsphere_join_text_array(j."skills", ' '), '')), 'B') ||
      setweight(to_tsvector('simple', coalesce(j."description", '')), 'C')
    )`;
    const conditions: Prisma.Sql[] = [
      Prisma.sql`j."status" = 'PUBLISHED' AND j."placementOnly" = false`,
      Prisma.sql`EXISTS (
        SELECT 1 FROM "organizations" AS o
        WHERE o."id" = j."organizationId" AND o."status" = 'active' AND o."kind" = 'company'
      )`,
      Prisma.sql`${vector} @@ search_query.query`,
    ];

    if (filters.type) conditions.push(Prisma.sql`j."opportunityType" = ${filters.type}::"OpportunityType"`);
    if (filters.workMode) conditions.push(Prisma.sql`j."workMode" = ${filters.workMode}::"WorkMode"`);
    if (filters.employmentType) conditions.push(Prisma.sql`j."employmentType" = ${filters.employmentType}::"JobEmploymentType"`);
    if (filters.experienceMaximum !== undefined) {
      conditions.push(Prisma.sql`j."experienceMinimum" <= ${filters.experienceMaximum}`);
    }
    if (filters.postedWithinDays !== undefined) {
      conditions.push(Prisma.sql`j."createdAt" >= ${new Date(now.getTime() - filters.postedWithinDays * 86_400_000)}`);
    }
    if (filters.skill) conditions.push(Prisma.sql`j."skills" @> ARRAY[${filters.skill.trim()}]::text[]`);
    if (filters.location) {
      const location = filters.location.trim();
      conditions.push(Prisma.sql`(j."locationNormalized" = ${location.toLowerCase()} OR j."locations" @> ARRAY[${location}]::text[])`);
    }
    if (filters.company && companyOrgIds) {
      conditions.push(
        companyOrgIds.length
          ? Prisma.sql`j."organizationId" IN (${Prisma.join(companyOrgIds)})`
          : Prisma.sql`FALSE`,
      );
    }
    conditions.push(
      sortByDeadline
        ? Prisma.sql`j."applicationDeadline" > ${now}`
        : Prisma.sql`(j."applicationDeadline" IS NULL OR j."applicationDeadline" > ${now})`,
    );

    const matched = Prisma.sql`
      WITH search_query AS (
        SELECT plainto_tsquery('simple', ${searchQuery}) AS query
      ),
      matches AS (
        SELECT
          j."id",
          j."createdAt",
          j."applicationDeadline",
          ts_rank_cd(${vector}, search_query.query) AS "rank"
        FROM "joblistings" AS j
        CROSS JOIN search_query
        WHERE ${Prisma.join(conditions, " AND ")}
      )
    `;
    const countRows = await this.prisma.$queryRaw<Array<{ count: number }>>(
      Prisma.sql`${matched} SELECT COUNT(*)::int AS count FROM matches`,
    );
    const cursorCondition = !cursor
      ? Prisma.empty
      : sortByDeadline
        ? Prisma.sql`WHERE (
            "applicationDeadline" > ${cursor.date}
            OR (
              "applicationDeadline" = ${cursor.date}
              AND ("rank" < ${cursor.rank} OR ("rank" = ${cursor.rank} AND "id" > ${cursor.id}))
            )
          )`
        : Prisma.sql`WHERE (
            "rank" < ${cursor.rank}
            OR (
              "rank" = ${cursor.rank}
              AND (
                "createdAt" < ${cursor.date}
                OR ("createdAt" = ${cursor.date} AND "id" < ${cursor.id})
              )
            )
          )`;
    const pageRows = await this.prisma.$queryRaw<Array<{ id: string; rank: number; sortDate: Date }>>(
      Prisma.sql`
        ${matched}
        SELECT
          "id",
          "rank",
          ${sortByDeadline ? Prisma.sql`"applicationDeadline"` : Prisma.sql`"createdAt"`} AS "sortDate"
        FROM matches
        ${cursorCondition}
        ORDER BY ${
          sortByDeadline
            ? Prisma.sql`"applicationDeadline" ASC, "rank" DESC, "id" ASC`
            : Prisma.sql`"rank" DESC, "createdAt" DESC, "id" DESC`
        }
        LIMIT ${limit + 1}
      `,
    );

    return { count: countRows[0]?.count ?? 0, pageRows };
  }

  // --- Career & Company Profiles ---

  async getCareerProfile(userId: string) {
    assertValidId(userId);
    const profile = await this.prisma.socialProfile.findUnique({ where: { userId } });
    return profileView(profile);
  }

  async saveCareerProfile(userId: string, input: Record<string, unknown>) {
    assertValidId(userId);
    const existing = await this.prisma.socialProfile.findUnique({ where: { userId } });
    const career = {
      ...((existing?.career && typeof existing.career === "object" ? existing.career : {}) as Record<string, unknown>),
    };

    const topLevel: Record<string, unknown> = {};
    for (const key of [
      "headline",
      "location",
      "skills",
      "education",
      "experience",
      "visibility",
    ] as const) {
      if (input[key] !== undefined) topLevel[key] = input[key];
    }
    if (input.about !== undefined) topLevel.bio = input.about;

    for (const key of [
      "preferredLocations",
      "skillLevels",
      "projects",
      "certifications",
      "languages",
      "employmentStatus",
      "yearsExperience",
      "jobPreferences",
      "availability",
      "expectedCompensation",
      "recruiterDiscovery",
    ] as const) {
      if (input[key] !== undefined) career[key] = input[key];
    }

    const saved = await this.prisma.socialProfile.upsert({
      where: { userId },
      create: { userId, ...topLevel, career: career as Prisma.InputJsonValue },
      update: { ...topLevel, career: career as Prisma.InputJsonValue },
    });
    return profileView(saved);
  }

  async getCompanyProfile(actorId: string, organizationId: string) {
    await this.authorizeOrganization(this.prisma, actorId, organizationId, "jobs.read");
    const existing = await this.prisma.jobCompanyProfile.findUnique({ where: { organizationId } });
    if (existing) return existing;
    const org = await this.prisma.organization.findUnique({ where: { id: organizationId }, select: { name: true } });
    return {
      organizationId,
      displayName: org?.name ?? "",
      description: "",
      industry: "",
      sizeRange: "undisclosed" as JobSizeRange,
      headquarters: "",
      operatingLocations: [],
      companyType: "",
      public: true,
    };
  }

  async saveCompanyProfile(
    actorId: string,
    organizationId: string,
    input: {
      displayName: string;
      description?: string;
      website?: string | null;
      industry?: string;
      sizeRange?: JobSizeRange;
      headquarters?: string;
      operatingLocations?: string[];
      companyType?: string;
      logoReference?: string | null;
      public?: boolean;
    },
    requestId: string,
  ) {
    return this.prisma.$transaction(async (tx) => {
      await this.authorizeOrganization(tx, actorId, organizationId, "company.profile.manage");
      const profile = await tx.jobCompanyProfile.upsert({
        where: { organizationId },
        create: {
          organizationId,
          displayName: input.displayName,
          description: input.description ?? "",
          website: input.website ?? null,
          industry: input.industry ?? "",
          sizeRange: input.sizeRange ?? "undisclosed",
          headquarters: input.headquarters ?? "",
          operatingLocations: input.operatingLocations ?? [],
          companyType: input.companyType ?? "",
          logoReference: input.logoReference ?? null,
          public: input.public ?? true,
        },
        update: input,
      });

      await tx.auditEvent.create({
        data: {
          tenantId: organizationId,
          actorId,
          action: "jobs.company_profile.updated",
          resourceType: "jobCompanyProfile",
          resourceId: profile.id,
          requestId,
          occurredAt: new Date(),
        },
      });
      return profile;
    });
  }

  // --- Job Listings ---

  async createListing(
    actorId: string,
    organizationId: string,
    input: {
      title: string;
      description: string;
      responsibilities?: string[];
      qualifications?: string[];
      preferredQualifications?: string[];
      skills?: string[];
      employmentType: JobEmploymentType;
      opportunityType: OpportunityType;
      experienceMinimum?: number;
      experienceMaximum?: number;
      educationRequirements?: string[];
      location?: string;
      locations?: string[];
      workMode: WorkMode;
      openings?: number;
      compensation?: Prisma.InputJsonValue | null;
      benefits?: string[];
      applicationDeadline?: string | Date | null;
      startDate?: string | Date | null;
      applicationInstructions?: string;
      applicationQuestions?: Array<{ questionKey: string; prompt: string; required?: boolean; type?: string }>;
    },
    requestId: string,
  ) {
    return this.prisma.$transaction(async (tx) => {
      await this.authorizeOrganization(tx, actorId, organizationId, "jobs.manage");
      const location = input.location ?? "";
      const listing = await tx.jobListing.create({
        data: {
          organizationId,
          createdBy: actorId,
          updatedBy: actorId,
          title: input.title,
          description: input.description,
          responsibilities: input.responsibilities ?? [],
          qualifications: input.qualifications ?? [],
          preferredQualifications: input.preferredQualifications ?? [],
          skills: input.skills ?? [],
          employmentType: input.employmentType,
          opportunityType: input.opportunityType,
          experienceMinimum: input.experienceMinimum ?? 0,
          experienceMaximum: input.experienceMaximum ?? 0,
          educationRequirements: input.educationRequirements ?? [],
          location,
          locationNormalized: location.trim().toLowerCase(),
          locations: input.locations ?? [],
          workMode: input.workMode,
          openings: input.openings ?? 1,
          ...(input.compensation !== undefined ? { compensation: input.compensation ?? Prisma.JsonNull } : {}),
          benefits: input.benefits ?? [],
          applicationDeadline: input.applicationDeadline ? new Date(input.applicationDeadline) : null,
          startDate: input.startDate ? new Date(input.startDate) : null,
          applicationInstructions: input.applicationInstructions ?? "",
          status: "DRAFT",
          ...(input.applicationQuestions?.length
            ? {
                applicationQuestions: {
                  create: input.applicationQuestions.map((q, idx) => ({
                    questionKey: q.questionKey,
                    prompt: q.prompt,
                    position: idx,
                    required: q.required ?? true,
                    type: q.type ?? "text",
                  })),
                },
              }
            : {}),
        },
        include: { applicationQuestions: { orderBy: { position: "asc" } } },
      });

      await tx.auditEvent.create({
        data: {
          tenantId: organizationId,
          actorId,
          action: "jobs.listing.created",
          resourceType: "jobListing",
          resourceId: listing.id,
          requestId,
          occurredAt: new Date(),
          metadata: { opportunityType: listing.opportunityType },
        },
      });
      return listing;
    });
  }

  async updateListing(
    actorId: string,
    organizationId: string,
    listingId: string,
    input: Record<string, unknown>,
    requestId: string,
  ) {
    assertValidId(listingId);
    return this.prisma.$transaction(
      async (tx) => {
        await this.authorizeOrganization(tx, actorId, organizationId, "jobs.manage");
        const existing = await tx.jobListing.findFirst({
          where: { id: listingId, organizationId, status: { in: ["DRAFT", "PAUSED", "REJECTED"] } },
        });
        if (!existing) throw new PrismaJobsError(404, "NOT_FOUND");

        const updated = await tx.jobListing.update({
          where: { id: existing.id },
          data: {
            ...(input.title !== undefined ? { title: String(input.title) } : {}),
            ...(input.description !== undefined ? { description: String(input.description) } : {}),
            ...(input.location !== undefined
              ? {
                  location: String(input.location),
                  locationNormalized: String(input.location).trim().toLowerCase(),
                }
              : {}),
            ...(input.skills !== undefined ? { skills: input.skills as string[] } : {}),
            ...(input.applicationDeadline !== undefined
              ? { applicationDeadline: input.applicationDeadline ? new Date(String(input.applicationDeadline)) : null }
              : {}),
            updatedBy: actorId,
            moderationReason: null,
            mutationVersion: { increment: 1 },
          },
        });

        await tx.auditEvent.create({
          data: {
            tenantId: organizationId,
            actorId,
            action: "jobs.listing.updated",
            resourceType: "jobListing",
            resourceId: updated.id,
            requestId,
            occurredAt: new Date(),
            metadata: { changedFields: Object.keys(input) },
          },
        });
        return updated;
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  }

  async changeListingStatus(
    actorId: string,
    organizationId: string,
    listingId: string,
    action: string,
    requestId: string,
  ) {
    assertValidId(listingId);
    return this.prisma.$transaction(
      async (tx) => {
        await this.authorizeOrganization(tx, actorId, organizationId, "jobs.manage");
        const current = await tx.jobListing.findFirst({
          where: { id: listingId, organizationId },
        });
        if (!current) throw new PrismaJobsError(404, "NOT_FOUND");

        const nextStatus = LISTING_TRANSITIONS[current.status]?.[action];
        if (!nextStatus) throw new PrismaJobsError(409, "INVALID_LISTING_TRANSITION");

        const locked = await tx.jobListing.updateMany({
          where: {
            id: current.id,
            organizationId,
            status: current.status,
            mutationVersion: current.mutationVersion,
          },
          data: {
            status: nextStatus,
            updatedBy: actorId,
            ...(nextStatus === "PUBLISHED" ? { publishedAt: new Date() } : {}),
            mutationVersion: { increment: 1 },
          },
        });
        if (locked.count !== 1) throw new PrismaJobsError(409, "LISTING_CHANGED");

        const updated = await tx.jobListing.findUnique({ where: { id: current.id } });
        await tx.auditEvent.create({
          data: {
            tenantId: organizationId,
            actorId,
            action: `jobs.listing.${action}`,
            resourceType: "jobListing",
            resourceId: current.id,
            requestId,
            occurredAt: new Date(),
            metadata: { status: nextStatus },
          },
        });
        return updated!;
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  }

  async deleteDraftListing(actorId: string, organizationId: string, listingId: string, requestId: string) {
    assertValidId(listingId);
    return this.prisma.$transaction(async (tx) => {
      await this.authorizeOrganization(tx, actorId, organizationId, "jobs.manage");
      const deleted = await tx.jobListing.deleteMany({
        where: { id: listingId, organizationId, status: "DRAFT" },
      });
      if (deleted.count !== 1) throw new PrismaJobsError(404, "NOT_FOUND");
      await tx.auditEvent.create({
        data: {
          tenantId: organizationId,
          actorId,
          action: "jobs.listing.deleted",
          resourceType: "jobListing",
          resourceId: listingId,
          requestId,
          occurredAt: new Date(),
        },
      });
    });
  }

  async duplicateListing(actorId: string, organizationId: string, listingId: string, requestId: string) {
    assertValidId(listingId);
    return this.prisma.$transaction(async (tx) => {
      await this.authorizeOrganization(tx, actorId, organizationId, "jobs.manage");
      const source = await tx.jobListing.findFirst({
        where: {
          id: listingId,
          organizationId,
          status: { in: ["PUBLISHED", "PAUSED", "CLOSED", "ARCHIVED", "REJECTED"] },
        },
        include: { applicationQuestions: { orderBy: { position: "asc" } } },
      });
      if (!source) throw new PrismaJobsError(404, "NOT_FOUND");

      const draft = await tx.jobListing.create({
        data: {
          organizationId,
          createdBy: actorId,
          updatedBy: actorId,
          title: source.title,
          description: source.description,
          responsibilities: source.responsibilities,
          qualifications: source.qualifications,
          preferredQualifications: source.preferredQualifications,
          skills: source.skills,
          employmentType: source.employmentType,
          opportunityType: source.opportunityType,
          experienceMinimum: source.experienceMinimum,
          experienceMaximum: source.experienceMaximum,
          educationRequirements: source.educationRequirements,
          location: source.location,
          locationNormalized: source.locationNormalized,
          locations: source.locations,
          workMode: source.workMode,
          openings: source.openings,
          ...(source.compensation !== null ? { compensation: source.compensation as Prisma.InputJsonValue } : {}),
          benefits: source.benefits,
          applicationDeadline: source.applicationDeadline,
          startDate: source.startDate,
          applicationInstructions: source.applicationInstructions,
          status: "DRAFT",
          mutationVersion: 0,
          ...(source.applicationQuestions.length
            ? {
                applicationQuestions: {
                  create: source.applicationQuestions.map((q) => ({
                    questionKey: q.questionKey,
                    prompt: q.prompt,
                    position: q.position,
                    required: q.required,
                    type: q.type,
                  })),
                },
              }
            : {}),
        },
      });

      await tx.auditEvent.create({
        data: {
          tenantId: organizationId,
          actorId,
          action: "jobs.listing.duplicated",
          resourceType: "jobListing",
          resourceId: draft.id,
          requestId,
          occurredAt: new Date(),
          metadata: { sourceListingId: source.id },
        },
      });
      return draft;
    });
  }

  async listListings(filters: ListingFilters) {
    const cursor = decodeCursor(filters.cursor);
    const now = new Date();
    const sortByDeadline = filters.sort === "deadline";
    const searchQuery = filters.q?.trim();
    const limit = Math.min(50, Math.max(1, Number(filters.limit) || 20));

    let companyOrgIds: string[] | undefined;
    if (filters.company) {
      const companies = await this.prisma.jobCompanyProfile.findMany({
        where: { displayName: { contains: filters.company, mode: "insensitive" }, public: true },
        select: { organizationId: true },
        take: 50,
      });
      companyOrgIds = companies.map((c) => c.organizationId);
    }

    const andFilters: Prisma.JobListingWhereInput[] = [];
    if (sortByDeadline) {
      andFilters.push({ applicationDeadline: { gt: now } });
    } else {
      andFilters.push({
        OR: [{ applicationDeadline: null }, { applicationDeadline: { gt: now } }],
      });
    }
    if (filters.location) {
      const loc = filters.location.trim().toLowerCase();
      andFilters.push({
        OR: [{ locationNormalized: loc }, { locations: { has: filters.location.trim() } }],
      });
    }
    if (cursor && !searchQuery) {
      andFilters.push(
        sortByDeadline
          ? {
              OR: [
                { applicationDeadline: { gt: cursor.date } },
                { applicationDeadline: cursor.date, id: { gt: cursor.id } },
              ],
            }
          : {
              OR: [
                { createdAt: { lt: cursor.date } },
                { createdAt: cursor.date, id: { lt: cursor.id } },
              ],
            },
      );
    }

    const where: Prisma.JobListingWhereInput = {
      status: "PUBLISHED",
      placementOnly: false,
      organization: { status: "active", kind: "company" },
      ...(filters.type ? { opportunityType: filters.type } : {}),
      ...(filters.workMode ? { workMode: filters.workMode } : {}),
      ...(filters.employmentType ? { employmentType: filters.employmentType } : {}),
      ...(filters.experienceMaximum !== undefined ? { experienceMinimum: { lte: filters.experienceMaximum } } : {}),
      ...(filters.postedWithinDays !== undefined
        ? { createdAt: { gte: new Date(Date.now() - filters.postedWithinDays * 86_400_000) } }
        : {}),
      ...(filters.skill ? { skills: { has: filters.skill.trim() } } : {}),
      ...(companyOrgIds !== undefined ? { organizationId: { in: companyOrgIds } } : {}),
      AND: andFilters,
    };

    let rows: Awaited<ReturnType<PrismaClient["jobListing"]["findMany"]>>;
    let count: number;
    let hasMore: boolean;
    let nextCursor: string | null;
    if (searchQuery) {
      const { count: total, pageRows } = await this.searchListingPage(
        filters,
        companyOrgIds,
        searchQuery,
        now,
        limit,
        cursor,
        sortByDeadline,
      );
      const selectedPage = pageRows.slice(0, limit);
      const databaseRows = selectedPage.length
        ? await this.prisma.jobListing.findMany({ where: { id: { in: selectedPage.map((row) => row.id) } }, include: { applicationQuestions: { orderBy: { position: "asc" } } } })
        : [];
      const rowsById = new Map(databaseRows.map((row) => [row.id, row]));
      rows = selectedPage.flatMap((row) => {
        const listing = rowsById.get(row.id);
        return listing ? [listing] : [];
      });
      count = total;
      hasMore = pageRows.length > limit;
      const last = selectedPage.at(-1);
      nextCursor = hasMore && last ? encodeCursor(last.sortDate, last.id, last.rank) : null;
    } else {
      const [allRows, total] = await Promise.all([
        this.prisma.jobListing.findMany({
          where,
          include: { applicationQuestions: { orderBy: { position: "asc" } } },
          orderBy: sortByDeadline
            ? [{ applicationDeadline: "asc" }, { id: "asc" }]
            : [{ createdAt: "desc" }, { id: "desc" }],
          take: limit + 1,
        }),
        this.prisma.jobListing.count({ where }),
      ]);
      hasMore = allRows.length > limit;
      rows = allRows.slice(0, limit);
      count = total;
      const last = rows.at(-1);
      nextCursor = hasMore && last
        ? encodeCursor(sortByDeadline ? last.applicationDeadline! : last.createdAt, last.id)
        : null;
    }

    const items = rows;
    const tenantIds = [...new Set(items.map((r) => r.organizationId))];
    const [companies, organizations] = await Promise.all([
      tenantIds.length
        ? this.prisma.jobCompanyProfile.findMany({
            where: { organizationId: { in: tenantIds }, public: true },
            select: { organizationId: true, displayName: true, industry: true, website: true },
          })
        : [],
      tenantIds.length
        ? this.prisma.organization.findMany({
            where: { id: { in: tenantIds }, status: "active", kind: "company" },
            select: { id: true, name: true },
          })
        : [],
    ]);

    const companyMap = new Map(companies.map((c) => [c.organizationId, c]));
    const orgMap = new Map(organizations.map((o) => [o.id, o.name]));

    return {
      items: items
        .filter((r) => orgMap.has(r.organizationId))
        .map((r) => ({
          ...publicListingView(r),
          company: {
            name: companyMap.get(r.organizationId)?.displayName ?? orgMap.get(r.organizationId)!,
            industry: companyMap.get(r.organizationId)?.industry ?? "",
            website: companyMap.get(r.organizationId)?.website ?? null,
          },
        })),
      count,
      hasMore,
      nextCursor,
    };
  }

  async getPublishedListing(listingId: string) {
    assertValidId(listingId);
    const listing = await this.prisma.jobListing.findFirst({
      where: { id: listingId, status: "PUBLISHED", placementOnly: false },
      include: { applicationQuestions: { orderBy: { position: "asc" } } },
    });
    if (!listing) throw new PrismaJobsError(404, "NOT_FOUND");

    const [company, org] = await Promise.all([
      this.prisma.jobCompanyProfile.findFirst({
        where: { organizationId: listing.organizationId, public: true },
      }),
      this.prisma.organization.findFirst({
        where: { id: listing.organizationId, status: "active", kind: "company" },
        select: { name: true },
      }),
    ]);
    if (!org) throw new PrismaJobsError(404, "NOT_FOUND");

    return {
      ...publicListingView(listing),
      company: {
        name: company?.displayName ?? org.name,
        description: company?.description ?? "",
        industry: company?.industry ?? "",
        website: company?.website ?? null,
        headquarters: company?.headquarters ?? "",
      },
    };
  }

  // --- Saved Jobs ---

  async saveListing(userId: string, listingId: string) {
    assertValidId(userId);
    assertValidId(listingId);
    const listing = await this.prisma.jobListing.findFirst({
      where: { id: listingId, status: "PUBLISHED", placementOnly: false },
      select: { id: true },
    });
    if (!listing) throw new PrismaJobsError(404, "NOT_FOUND");

    await this.prisma.savedJob.upsert({
      where: { userId_listingId: { userId, listingId } },
      create: { userId, listingId },
      update: {},
    });
    return { saved: true };
  }

  async unsaveListing(userId: string, listingId: string) {
    assertValidId(userId);
    assertValidId(listingId);
    await this.prisma.savedJob.deleteMany({ where: { userId, listingId } });
  }

  async listSavedListings(userId: string, limit = 50) {
    assertValidId(userId);
    const saved = await this.prisma.savedJob.findMany({
      where: { userId },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: Math.min(50, Math.max(1, limit)),
      include: { listing: true },
    });
    return saved
      .filter((item) => item.listing.status === "PUBLISHED")
      .map((item) => ({ savedAt: item.createdAt, listing: item.listing }));
  }

  // --- Applications & Recruitment Pipeline ---

  async applyToListing(
    userId: string,
    listingId: string,
    input: {
      coverLetter?: string;
      resumeReference?: string;
      answers?: Array<{ questionId: string; answer: string }>;
    },
    requestId: string,
  ) {
    assertValidId(userId);
    assertValidId(listingId);
    if (input.resumeReference) throw new PrismaJobsError(422, "PRIVATE_RESUME_UNAVAILABLE");

    try {
      const application = await this.prisma.$transaction(
        async (tx) => {
          const now = new Date();
          const listing = await tx.jobListing.findFirst({
            where: {
              id: listingId,
              status: "PUBLISHED",
              OR: [{ applicationDeadline: null }, { applicationDeadline: { gt: now } }],
            },
            include: { applicationQuestions: true, placementEligibility: true },
          });
          if (!listing) throw new PrismaJobsError(404, "NOT_FOUND");

          const ownMember = await tx.organizationMembership.findFirst({
            where: { tenantId: listing.organizationId, userId, status: "active" },
            select: { id: true },
          });
          if (ownMember) {
            if (!listing.placementOnly) throw new PrismaJobsError(403, "OWN_ORGANIZATION_APPLICATION");
            const membership = await tx.organizationMembership.findFirst({
              where: { tenantId: listing.organizationId, userId, status: "active" },
              include: { roleBindings: { select: { role: true } } },
            });
            const student = membership?.roleBindings.some((binding) => binding.role === "STUDENT") ?? false;
            const profile = await tx.studentAcademicProfile.findUnique({ where: { tenantId_studentId: { tenantId: listing.organizationId, studentId: userId } } });
            if (!student || !profile) throw new PrismaJobsError(403, "PLACEMENT_PROFILE_REQUIRED");
            const rule = listing.placementEligibility;
            if (rule && rule.tenantId !== listing.organizationId) throw new PrismaJobsError(404, "NOT_FOUND");
            const batchMemberships = await tx.batchMembership.findMany({ where: { tenantId: listing.organizationId, userId, role: "STUDENT" }, include: { batch: { include: { courses: { select: { courseId: true } } } } } });
            const batchIds = batchMemberships.map((item) => item.batchId);
            const courseIds = [...new Set(batchMemberships.flatMap((item) => item.batch.courses.map((course) => course.courseId)))];
            const reasons: string[] = [];
            if (rule?.graduationYear != null && profile.graduationYear !== rule.graduationYear) reasons.push("Graduation year does not match.");
            if (rule?.minimumPercentage != null && (profile.percentage == null || profile.percentage < rule.minimumPercentage)) reasons.push(`Minimum percentage is ${rule.minimumPercentage}.`);
            if (rule?.minimumCgpa != null && (profile.cgpa == null || profile.cgpa < rule.minimumCgpa)) reasons.push(`Minimum CGPA is ${rule.minimumCgpa}.`);
            if (rule?.maximumBacklogs != null && profile.activeBacklogs > rule.maximumBacklogs) reasons.push(`Maximum active backlogs allowed: ${rule.maximumBacklogs}.`);
            if (profile.experienceYears < (rule?.minimumExperienceYears ?? 0)) reasons.push(`Minimum experience is ${rule!.minimumExperienceYears} years.`);
            if (rule?.eligibleBatchIds.length && !rule.eligibleBatchIds.some((id) => batchIds.includes(id))) reasons.push("Your batch is not eligible.");
            if (rule?.eligibleCourseIds.length && !rule.eligibleCourseIds.some((id) => courseIds.includes(id))) reasons.push("Your course is not eligible.");
            if (rule?.requiredSkills.length && !rule.requiredSkills.every((skill) => profile.skills.some((own) => own.toLocaleLowerCase() === skill.toLocaleLowerCase()))) reasons.push("Your profile is missing required skills.");
            if (reasons.length) throw new PrismaJobsError(422, "PLACEMENT_INELIGIBLE");
          } else if (listing.placementOnly) {
            throw new PrismaJobsError(403, "PLACEMENT_MEMBERSHIP_REQUIRED");
          }

          const questions = listing.applicationQuestions;
          const supplied = new Map((input.answers ?? []).map((a) => [a.questionId, a.answer]));
          const hasUnknown = (input.answers ?? []).some(
            (a) => !questions.some((q) => q.id === a.questionId || q.questionKey === a.questionId),
          );
          const missingRequired = questions.some(
            (q) => q.required && !String(supplied.get(q.id) ?? supplied.get(q.questionKey) ?? "").trim(),
          );
          if (hasUnknown || missingRequired) throw new PrismaJobsError(422, "APPLICATION_ANSWERS_REQUIRED");

          const existing = await tx.jobApplication.findUnique({
            where: { listingId_candidateId: { listingId: listing.id, candidateId: userId } },
            select: { id: true },
          });
          if (existing) throw new PrismaJobsError(409, "ALREADY_APPLIED");

          const created = await tx.jobApplication.create({
            data: {
              listingId: listing.id,
              organizationId: listing.organizationId,
              candidateId: userId,
              coverLetter: input.coverLetter ?? "",
              status: "SUBMITTED",
              ...(input.answers?.length
                ? {
                    answers: {
                      create: input.answers.map((a) => {
                        const q = questions.find((item) => item.id === a.questionId || item.questionKey === a.questionId)!;
                        return { questionId: q.id, answer: a.answer };
                      }),
                    },
                  }
                : {}),
            },
          });

          if (listing.placementOnly) {
            const linkedDrives = await tx.placementDriveVacancy.findMany({ where: { tenantId: listing.organizationId, listingId: listing.id, drive: { tenantId: listing.organizationId, status: "OPEN" } }, select: { driveId: true } });
            if (linkedDrives.length) await tx.placementDriveApplication.createMany({ data: linkedDrives.map(({ driveId }) => ({ tenantId: listing.organizationId, driveId, applicationId: created.id })), skipDuplicates: true });
          }

          await tx.jobApplicationEvent.create({
            data: {
              applicationId: created.id,
              organizationId: listing.organizationId,
              actorId: userId,
              kind: "submitted",
              toStatus: "SUBMITTED",
              candidateVisible: true,
            },
          });

          await tx.auditEvent.create({
            data: {
              tenantId: listing.organizationId,
              actorId: userId,
              action: "jobs.application.submitted",
              resourceType: "jobApplication",
              resourceId: created.id,
              requestId,
              occurredAt: new Date(),
              metadata: { listingId: listing.id },
            },
          });

          await this.notifyUser(
            tx,
            listing.createdBy,
            userId,
            "job_application",
            created.id,
            `job-application:${created.id}`,
          );
          return created;
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
      );

      return application;
    } catch (error) {
      if (isUniqueConstraintError(error)) throw new PrismaJobsError(409, "ALREADY_APPLIED");
      throw error;
    }
  }

  async listMyApplications(userId: string, limit = 50) {
    assertValidId(userId);
    const rows = await this.prisma.jobApplication.findMany({
      where: { candidateId: userId },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: Math.min(50, Math.max(1, limit)),
      include: {
        listing: {
          select: {
            id: true,
            title: true,
            opportunityType: true,
            location: true,
            workMode: true,
            organizationId: true,
          },
        },
      },
    });
    const orgIds = [...new Set(rows.map((r) => r.listing.organizationId))];
    const [companies, orgs] = await Promise.all([
      orgIds.length
        ? this.prisma.jobCompanyProfile.findMany({
            where: { organizationId: { in: orgIds }, public: true },
            select: { organizationId: true, displayName: true },
          })
        : [],
      orgIds.length
        ? this.prisma.organization.findMany({
            where: { id: { in: orgIds } },
            select: { id: true, name: true },
          })
        : [],
    ]);
    const names = new Map<string, string>([
      ...orgs.map((o) => [o.id, o.name] as const),
      ...companies.map((c) => [c.organizationId, c.displayName] as const),
    ]);

    return rows.map((r) => ({
      ...r,
      listing: {
        ...r.listing,
        companyName: names.get(r.listing.organizationId) ?? "",
      },
    }));
  }

  async withdrawApplication(userId: string, applicationId: string, requestId: string) {
    assertValidId(userId);
    assertValidId(applicationId);

    return this.prisma.$transaction(
      async (tx) => {
        const app = await tx.jobApplication.findFirst({
          where: {
            id: applicationId,
            candidateId: userId,
            status: { in: ["SUBMITTED", "UNDER_REVIEW", "SHORTLISTED"] },
          },
        });
        if (!app) throw new PrismaJobsError(404, "NOT_FOUND");

        const locked = await tx.jobApplication.updateMany({
          where: {
            id: app.id,
            candidateId: userId,
            status: app.status,
            version: app.version,
          },
          data: {
            status: "WITHDRAWN",
            withdrawnAt: new Date(),
            version: { increment: 1 },
          },
        });
        if (locked.count !== 1) throw new PrismaJobsError(409, "APPLICATION_CHANGED");

        const updated = await tx.jobApplication.findUnique({ where: { id: app.id } });
        await tx.jobApplicationEvent.create({
          data: {
            applicationId: app.id,
            organizationId: app.organizationId,
            actorId: userId,
            fromStatus: app.status,
            toStatus: "WITHDRAWN",
            kind: "withdrawn",
            candidateVisible: true,
          },
        });
        await tx.auditEvent.create({
          data: {
            tenantId: app.organizationId,
            actorId: userId,
            action: "jobs.application.withdrawn",
            resourceType: "jobApplication",
            resourceId: app.id,
            requestId,
            occurredAt: new Date(),
          },
        });
        return updated!;
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  }

  async listOrganizationListings(actorId: string, organizationId: string, limit = 50) {
    await this.authorizeOrganization(this.prisma, actorId, organizationId, "jobs.read");
    return this.prisma.jobListing.findMany({
      where: { organizationId },
      orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
      take: Math.min(50, Math.max(1, limit)),
    });
  }

  async listListingApplications(actorId: string, organizationId: string, listingId: string, limit = 50) {
    assertValidId(listingId);
    await this.authorizeOrganization(this.prisma, actorId, organizationId, "applications.read");

    const listing = await this.prisma.jobListing.findFirst({
      where: { id: listingId, organizationId },
      select: { id: true },
    });
    if (!listing) throw new PrismaJobsError(404, "NOT_FOUND");

    const rows = await this.prisma.jobApplication.findMany({
      where: { listingId, organizationId },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: Math.min(50, Math.max(1, limit)),
    });
    const candidateIds = [...new Set(rows.map((r) => r.candidateId))];
    const [users, profiles] = await Promise.all([
      candidateIds.length
        ? this.prisma.user.findMany({
            where: { id: { in: candidateIds }, status: "active" },
            select: { id: true, displayName: true },
          })
        : [],
      candidateIds.length
        ? this.prisma.socialProfile.findMany({
            where: { userId: { in: candidateIds } },
          })
        : [],
    ]);
    const names = new Map(users.map((u) => [u.id, u.displayName]));
    const profileMap = new Map(profiles.map((p) => [p.userId, p]));

    return rows.map((row) => {
      const profile = profileMap.get(row.candidateId);
      const career = (profile?.career && typeof profile.career === "object" ? profile.career : {}) as Record<
        string,
        unknown
      >;
      const visible = profile?.visibility === "public" || career.recruiterDiscovery === true;
      return {
        ...row,
        candidate: {
          id: row.candidateId,
          displayName: names.get(row.candidateId) ?? "Member",
          ...(visible && profile
            ? {
                headline: profile.headline,
                skills: profile.skills,
                location: profile.location,
                experience: profile.experience,
              }
            : {}),
        },
      };
    });
  }

  async updateApplicationStatus(
    actorId: string,
    organizationId: string,
    applicationId: string,
    input: { status: JobApplicationStatus; version: number },
    requestId: string,
  ) {
    assertValidId(applicationId);
    return this.prisma.$transaction(
      async (tx) => {
        await this.authorizeOrganization(tx, actorId, organizationId, "applications.manage");
        const app = await tx.jobApplication.findFirst({
          where: { id: applicationId, organizationId },
        });
        if (!app) throw new PrismaJobsError(404, "NOT_FOUND");
        if (app.version !== input.version) throw new PrismaJobsError(409, "APPLICATION_CHANGED");
        if (!APPLICATION_TRANSITIONS[app.status]?.includes(input.status)) {
          throw new PrismaJobsError(409, "INVALID_APPLICATION_TRANSITION");
        }

        const locked = await tx.jobApplication.updateMany({
          where: {
            id: app.id,
            organizationId,
            version: input.version,
            status: app.status,
          },
          data: {
            status: input.status,
            version: { increment: 1 },
          },
        });
        if (locked.count !== 1) throw new PrismaJobsError(409, "APPLICATION_CHANGED");

        const changed = await tx.jobApplication.findUnique({ where: { id: app.id } });
        await tx.jobApplicationEvent.create({
          data: {
            applicationId: app.id,
            organizationId,
            actorId,
            kind: "status_changed",
            fromStatus: app.status,
            toStatus: input.status,
            candidateVisible: true,
          },
        });
        await tx.auditEvent.create({
          data: {
            tenantId: organizationId,
            actorId,
            action: "jobs.application.status_changed",
            resourceType: "jobApplication",
            resourceId: app.id,
            requestId,
            occurredAt: new Date(),
            metadata: { from: app.status, to: input.status },
          },
        });
        await this.notifyUser(
          tx,
          app.candidateId,
          actorId,
          "application_status",
          app.id,
          `application-status:${app.id}:${input.status}:${changed!.version}`,
        );
        return changed!;
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  }

  async getApplicationEvents(userId: string, applicationId: string) {
    assertValidId(userId);
    assertValidId(applicationId);
    const app = await this.prisma.jobApplication.findFirst({
      where: { id: applicationId, candidateId: userId },
      select: { id: true },
    });
    if (!app) throw new PrismaJobsError(404, "NOT_FOUND");

    return this.prisma.jobApplicationEvent.findMany({
      where: { applicationId: app.id, candidateVisible: true },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      select: { kind: true, fromStatus: true, toStatus: true, createdAt: true, note: true },
    });
  }

  async listApplicationNotes(actorId: string, organizationId: string, applicationId: string) {
    assertValidId(applicationId);
    await this.authorizeOrganization(this.prisma, actorId, organizationId, "applications.read");
    const exists = await this.prisma.jobApplication.findFirst({
      where: { id: applicationId, organizationId },
      select: { id: true },
    });
    if (!exists) throw new PrismaJobsError(404, "NOT_FOUND");

    return this.prisma.jobApplicationNote.findMany({
      where: { organizationId, applicationId },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: 50,
    });
  }

  async addApplicationNote(
    actorId: string,
    organizationId: string,
    applicationId: string,
    body: string,
    requestId: string,
  ) {
    assertValidId(applicationId);
    return this.prisma.$transaction(async (tx) => {
      await this.authorizeOrganization(tx, actorId, organizationId, "applications.manage");
      const exists = await tx.jobApplication.findFirst({
        where: { id: applicationId, organizationId },
        select: { id: true },
      });
      if (!exists) throw new PrismaJobsError(404, "NOT_FOUND");

      const note = await tx.jobApplicationNote.create({
        data: { applicationId, organizationId, authorId: actorId, body },
      });
      await tx.auditEvent.create({
        data: {
          tenantId: organizationId,
          actorId,
          action: "jobs.application.note_added",
          resourceType: "jobApplication",
          resourceId: applicationId,
          requestId,
          occurredAt: new Date(),
        },
      });
      return note;
    });
  }

  // --- Interviews ---

  async createInterview(
    actorId: string,
    organizationId: string,
    applicationId: string,
    input: {
      title: string;
      type: InterviewType;
      startsAt: string | Date;
      durationMinutes: number;
      timezone: string;
      location?: string | null;
      meetingDetails?: string | null;
      candidateInstructions?: string;
      interviewerIds?: string[];
    },
    requestId: string,
  ) {
    assertValidId(applicationId);
    return this.prisma.$transaction(async (tx) => {
      await this.authorizeOrganization(tx, actorId, organizationId, "interviews.manage");
      const app = await tx.jobApplication.findFirst({
        where: { id: applicationId, organizationId },
      });
      if (!app || !["SHORTLISTED", "INTERVIEW"].includes(app.status)) {
        throw new PrismaJobsError(404, "NOT_FOUND");
      }

      const start = new Date(input.startsAt);
      if (!Number.isFinite(start.getTime()) || start <= new Date()) {
        throw new PrismaJobsError(422, "INVALID_INTERVIEW_TIME");
      }

      const interviewerIds = (input.interviewerIds ?? []).map((id) => assertValidId(id));
      if (interviewerIds.length > 0) {
        const count = await tx.organizationMembership.count({
          where: { tenantId: organizationId, userId: { in: interviewerIds }, status: "active" },
        });
        if (count !== interviewerIds.length) throw new PrismaJobsError(422, "INVALID_INTERVIEWER");
      }

      const interview = await tx.jobInterview.create({
        data: {
          applicationId: app.id,
          organizationId,
          createdBy: actorId,
          title: input.title,
          type: input.type,
          startsAt: start,
          durationMinutes: input.durationMinutes,
          timezone: input.timezone,
          location: input.location ?? null,
          meetingDetails: input.meetingDetails ?? null,
          candidateInstructions: input.candidateInstructions ?? "",
          ...(interviewerIds.length
            ? { interviewers: { create: interviewerIds.map((userId) => ({ userId })) } }
            : {}),
        },
      });

      await this.notifyUser(
        tx,
        app.candidateId,
        actorId,
        "interview_scheduled",
        interview.id,
        `interview:${interview.id}:scheduled`,
      );
      await tx.auditEvent.create({
        data: {
          tenantId: organizationId,
          actorId,
          action: "jobs.interview.scheduled",
          resourceType: "jobInterview",
          resourceId: interview.id,
          requestId,
          occurredAt: new Date(),
          metadata: { applicationId: app.id },
        },
      });
      return candidateInterviewView(interview);
    });
  }

  async candidateInterviews(userId: string, applicationId: string) {
    assertValidId(userId);
    assertValidId(applicationId);
    const app = await this.prisma.jobApplication.findFirst({
      where: { id: applicationId, candidateId: userId },
      select: { id: true },
    });
    if (!app) throw new PrismaJobsError(404, "NOT_FOUND");

    const rows = await this.prisma.jobInterview.findMany({
      where: { applicationId: app.id },
      orderBy: [{ startsAt: "asc" }, { id: "asc" }],
      take: 20,
    });
    return rows.map(candidateInterviewView);
  }

  async recruiterInterviews(actorId: string, organizationId: string, limit = 50) {
    await this.authorizeOrganization(this.prisma, actorId, organizationId, "interviews.manage");
    return this.prisma.jobInterview.findMany({
      where: { organizationId },
      orderBy: [{ startsAt: "asc" }, { id: "asc" }],
      take: Math.min(50, Math.max(1, limit)),
    });
  }

  async updateInterview(actorId: string, organizationId: string, interviewId: string, input: Record<string, any>, requestId: string) {
    assertValidId(interviewId);
    return this.prisma.$transaction(async (tx) => {
      await this.authorizeOrganization(tx, actorId, organizationId, "interviews.manage");
      const current = await tx.jobInterview.findFirst({ where: { id: interviewId, organizationId }, include: { interviewers: { select: { userId: true } } } });
      if (!current) throw new PrismaJobsError(404, "NOT_FOUND");
      const data: Prisma.JobInterviewUpdateInput = {};
      for (const key of ["title", "type", "durationMinutes", "timezone", "location", "meetingDetails", "candidateInstructions", "status", "internalFeedback", "candidateFeedback"] as const) {
        if (input[key] !== undefined) Object.assign(data, { [key]: input[key] });
      }
      if (input.startsAt !== undefined) {
        const startsAt = new Date(input.startsAt);
        if (!Number.isFinite(startsAt.getTime()) || startsAt <= new Date()) throw new PrismaJobsError(422, "INVALID_INTERVIEW_TIME");
        data.startsAt = startsAt;
      }
      if (input.interviewerIds !== undefined) {
        const ids = (input.interviewerIds as string[]).map((id) => assertValidId(id));
        if (new Set(ids).size !== ids.length) throw new PrismaJobsError(422, "INVALID_INTERVIEWER");
        const count = await tx.organizationMembership.count({ where: { tenantId: organizationId, userId: { in: ids }, status: "active" } });
        if (count !== ids.length) throw new PrismaJobsError(422, "INVALID_INTERVIEWER");
        await tx.jobInterviewInterviewer.deleteMany({ where: { interviewId } });
        if (ids.length) await tx.jobInterviewInterviewer.createMany({ data: ids.map((userId) => ({ interviewId, userId })) });
      }
      const updated = await tx.jobInterview.updateMany({ where: { id: interviewId, organizationId, updatedAt: current.updatedAt }, data });
      if (updated.count !== 1) throw new PrismaJobsError(409, "INTERVIEW_CHANGED");
      const interview = await tx.jobInterview.findUniqueOrThrow({ where: { id: interviewId } });
      const app = await tx.jobApplication.findFirst({ where: { id: current.applicationId, organizationId }, select: { candidateId: true } });
      const cancelled = interview.status === "CANCELLED";
      if (app) await this.notifyUser(tx, app.candidateId, actorId, cancelled ? "interview_cancelled" : "interview_rescheduled", interviewId, `interview:${interviewId}:${interview.updatedAt.getTime()}`);
      await tx.auditEvent.create({ data: { tenantId: organizationId, actorId, action: cancelled ? "jobs.interview.cancelled" : "jobs.interview.updated", resourceType: "jobInterview", resourceId: interviewId, requestId, occurredAt: new Date() } });
      return interview;
    });
  }

  // --- Platform Moderation ---

  async pendingModeration(actorId: string, limit = 50) {
    await this.assertPlatformModerator(this.prisma, actorId);
    const [items, count] = await Promise.all([
      this.prisma.jobListing.findMany({
        where: { status: "PENDING_REVIEW" },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        take: Math.min(50, Math.max(1, limit)),
      }),
      this.prisma.jobListing.count({ where: { status: "PENDING_REVIEW" } }),
    ]);
    return { items, count };
  }

  async moderateListing(
    actorId: string,
    listingId: string,
    action: "approve" | "reject",
    reason: string,
    requestId: string,
  ) {
    assertValidId(listingId);
    return this.prisma.$transaction(
      async (tx) => {
        await this.assertPlatformModerator(tx, actorId);
        const current = await tx.jobListing.findFirst({
          where: { id: listingId, status: "PENDING_REVIEW" },
        });
        if (!current) throw new PrismaJobsError(404, "NOT_FOUND");

        const nextStatus: JobStatus = action === "approve" ? "PUBLISHED" : "REJECTED";
        const locked = await tx.jobListing.updateMany({
          where: {
            id: current.id,
            status: "PENDING_REVIEW",
            mutationVersion: current.mutationVersion,
          },
          data: {
            status: nextStatus,
            moderationReason: reason,
            ...(action === "approve" ? { publishedAt: new Date() } : {}),
            mutationVersion: { increment: 1 },
          },
        });
        if (locked.count !== 1) throw new PrismaJobsError(409, "LISTING_CHANGED");

        const updated = await tx.jobListing.findUnique({ where: { id: current.id } });
        await tx.auditEvent.create({
          data: {
            tenantId: current.organizationId,
            actorId,
            action: `jobs.listing.${action === "approve" ? "approved" : "rejected"}`,
            resourceType: "jobListing",
            resourceId: current.id,
            requestId,
            occurredAt: new Date(),
            metadata: { reason },
          },
        });
        await this.notifyUser(
          tx,
          current.createdBy,
          actorId,
          action === "approve" ? "listing_approved" : "listing_rejected",
          current.id,
          `listing-moderation:${current.id}:${nextStatus}`,
        );
        return updated!;
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  }
}
