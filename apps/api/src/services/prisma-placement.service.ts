import type {
  InterviewStatus,
  InterviewType,
  JobApplicationStatus,
  PlacementDriveStatus,
  PlacementOutcomeStatus,
  PlacementRoundType,
  PrismaClient,
} from "@prisma/client";
import { rolesAllow } from "../authorization/organization-policy.js";
import { PrismaJobsError, PrismaJobsService } from "./prisma-jobs.service.js";

const validId = (id: string) => /^[a-f\d]{24}$/i.test(id);

export class PrismaPlacementService {
  constructor(private readonly prisma: PrismaClient, private readonly jobs: PrismaJobsService) {}

  private async authorize(actorId: string, tenantId: string, permission = "placement.read") {
    if (!validId(actorId) || !validId(tenantId)) throw new PrismaJobsError(404, "NOT_FOUND");
    const member = await this.prisma.organizationMembership.findFirst({
      where: { tenantId, userId: actorId, status: "active", organization: { status: "active", kind: "institution" } },
      include: { roleBindings: { select: { role: true } } },
    });
    if (!member) throw new PrismaJobsError(404, "NOT_FOUND");
    if (!rolesAllow(member.roleBindings.map((item) => item.role), permission)) throw new PrismaJobsError(403, "FORBIDDEN");
    return tenantId;
  }

  async overview(actorId: string, tenantId: string) {
    await this.authorize(actorId, tenantId);
    const [companies, vacancies, drives, applications, selected, placed, eligibleStudents, totalStudents] = await Promise.all([
      this.prisma.placementCompanyLink.count({ where: { tenantId } }),
      this.prisma.jobListing.count({ where: { organizationId: tenantId, placementOnly: true, status: { in: ["DRAFT", "PUBLISHED", "PAUSED"] } } }),
      this.prisma.placementDrive.count({ where: { tenantId, status: { in: ["OPEN", "IN_PROGRESS"] } } }),
      this.prisma.jobApplication.count({ where: { organizationId: tenantId, listing: { placementOnly: true } } }),
      this.prisma.placementOutcome.count({ where: { tenantId, status: { in: ["SELECTED", "OFFERED", "PLACED"] } } }),
      this.prisma.placementOutcome.count({ where: { tenantId, status: "PLACED" } }),
      this.prisma.studentAcademicProfile.count({
        where: { tenantId, student: { memberships: { some: { tenantId, status: "active", roleBindings: { some: { role: "STUDENT" } } } } } },
      }),
      this.prisma.organizationMembership.count({
        where: { tenantId, status: "active", roleBindings: { some: { role: "STUDENT" } } },
      }),
    ]);
    return {
      companies,
      activeVacancies: vacancies,
      activeDrives: drives,
      applications,
      selected,
      placed,
      eligibleStudents,
      totalStudents,
      placementRate: totalStudents ? Math.round((placed / totalStudents) * 10000) / 100 : 0,
    };
  }

  async companies(actorId: string, tenantId: string, search = "") {
    await this.authorize(actorId, tenantId);
    const query = search.trim().slice(0, 120);
    return this.prisma.placementCompanyLink.findMany({
      where: { tenantId, ...(query ? { OR: [
        { companyName: { contains: query, mode: "insensitive" } },
        { industry: { contains: query, mode: "insensitive" } },
        { companyProfile: { displayName: { contains: query, mode: "insensitive" } } },
      ] } : {}) },
      include: {
        companyProfile: { select: { displayName: true, description: true, industry: true, website: true, headquarters: true, operatingLocations: true } },
        _count: { select: { vacancies: true, drives: true } },
      },
      orderBy: { updatedAt: "desc" },
    });
  }

  async createCompany(actorId: string, tenantId: string, input: {
    companyName: string; industry?: string; website?: string; address?: string; description?: string;
    contactName?: string; contactEmail?: string; contactPhone?: string; internalNotes?: string;
  }) {
    await this.authorize(actorId, tenantId, "placement.manage");
    const companyName = input.companyName.trim();
    if (!companyName || companyName.length > 120) throw new PrismaJobsError(400, "VALIDATION_ERROR");
    try {
      return await this.prisma.placementCompanyLink.create({
        data: {
          tenantId,
          companyName,
          companyNameNormalized: companyName.toLocaleLowerCase(),
          industry: input.industry?.trim() ?? "",
          website: input.website?.trim() || null,
          address: input.address?.trim() ?? "",
          description: input.description?.trim() ?? "",
          contactName: input.contactName?.trim() ?? "",
          contactEmail: input.contactEmail?.trim().toLowerCase() ?? "",
          contactPhone: input.contactPhone?.trim() ?? "",
          internalNotes: input.internalNotes?.trim() ?? "",
        },
        include: { companyProfile: true, _count: { select: { vacancies: true, drives: true } } },
      });
    } catch (error) {
      if (error && typeof error === "object" && "code" in error && error.code === "P2002") throw new PrismaJobsError(409, "COMPANY_ALREADY_LINKED");
      throw error;
    }
  }

  async linkCompany(
    actorId: string,
    tenantId: string,
    input: { companyProfileId: string; contactName?: string; contactEmail?: string; contactPhone?: string; internalNotes?: string },
  ) {
    await this.authorize(actorId, tenantId, "placement.manage");
    if (!validId(input.companyProfileId)) throw new PrismaJobsError(404, "NOT_FOUND");
    const profile = await this.prisma.jobCompanyProfile.findFirst({
      where: { id: input.companyProfileId, organization: { kind: "company", status: "active" } },
      select: { id: true },
    });
    if (!profile) throw new PrismaJobsError(404, "NOT_FOUND");
    try {
      return await this.prisma.placementCompanyLink.create({
        data: {
          tenantId,
          companyProfileId: profile.id,
          contactName: input.contactName ?? "",
          contactEmail: input.contactEmail ?? "",
          contactPhone: input.contactPhone ?? "",
          internalNotes: input.internalNotes ?? "",
        },
        include: { companyProfile: true },
      });
    } catch (error) {
      if (error && typeof error === "object" && "code" in error && error.code === "P2002") {
        throw new PrismaJobsError(409, "COMPANY_ALREADY_LINKED");
      }
      throw error;
    }
  }

  async updateCompanyLink(
    actorId: string,
    tenantId: string,
    linkId: string,
    input: { companyName?: string; industry?: string; website?: string | null; address?: string; description?: string; contactName?: string; contactEmail?: string; contactPhone?: string; internalNotes?: string },
  ) {
    await this.authorize(actorId, tenantId, "placement.manage");
    if (!validId(linkId)) throw new PrismaJobsError(404, "NOT_FOUND");
    const existing = await this.prisma.placementCompanyLink.findFirst({ where: { id: linkId, tenantId }, select: { id: true } });
    if (!existing) throw new PrismaJobsError(404, "NOT_FOUND");
    const companyName = input.companyName?.trim();
    if (input.companyName !== undefined && (!companyName || companyName.length > 120)) throw new PrismaJobsError(400, "VALIDATION_ERROR");
    try {
      return await this.prisma.placementCompanyLink.update({
        where: { id: existing.id },
        data: {
        ...(companyName !== undefined ? { companyName, companyNameNormalized: companyName.toLocaleLowerCase() } : {}),
        ...(input.industry !== undefined ? { industry: input.industry.trim() } : {}),
        ...(input.website !== undefined ? { website: input.website?.trim() || null } : {}),
        ...(input.address !== undefined ? { address: input.address.trim() } : {}),
        ...(input.description !== undefined ? { description: input.description.trim() } : {}),
        ...(input.contactName !== undefined ? { contactName: input.contactName } : {}),
        ...(input.contactEmail !== undefined ? { contactEmail: input.contactEmail } : {}),
        ...(input.contactPhone !== undefined ? { contactPhone: input.contactPhone } : {}),
        ...(input.internalNotes !== undefined ? { internalNotes: input.internalNotes } : {}),
        },
        include: { companyProfile: true, _count: { select: { vacancies: true, drives: true } } },
      });
    } catch (error) {
      if (error && typeof error === "object" && "code" in error && error.code === "P2002") throw new PrismaJobsError(409, "COMPANY_ALREADY_LINKED");
      throw error;
    }
  }

  async vacancies(actorId: string, tenantId: string) {
    await this.authorize(actorId, tenantId);
    return this.prisma.jobListing.findMany({
      where: { organizationId: tenantId, placementOnly: true },
      include: {
        placementCompany: { include: { companyProfile: { select: { displayName: true, industry: true } } } },
        placementEligibility: true,
        _count: { select: { applications: true } },
      },
      orderBy: { updatedAt: "desc" },
    });
  }

  async createVacancy(
    actorId: string,
    tenantId: string,
    input: Parameters<PrismaJobsService["createListing"]>[2] & {
      companyLinkId: string;
      eligibility: {
        minimumPercentage?: number;
        minimumCgpa?: number;
        maximumBacklogs?: number;
        graduationYear?: number;
        eligibleCourseIds: string[];
        eligibleBatchIds: string[];
        requiredSkills: string[];
        minimumExperienceYears: number;
      };
    },
    requestId: string,
  ) {
    await this.authorize(actorId, tenantId, "placement.manage");
    const company = await this.prisma.placementCompanyLink.findFirst({ where: { id: input.companyLinkId, tenantId }, select: { id: true } });
    if (!company) throw new PrismaJobsError(404, "NOT_FOUND");
    for (const batchId of input.eligibility.eligibleBatchIds) {
      if (!(await this.prisma.batch.findFirst({ where: { id: batchId, tenantId }, select: { id: true } }))) {
        throw new PrismaJobsError(404, "NOT_FOUND");
      }
    }
    for (const courseId of input.eligibility.eligibleCourseIds) {
      if (!(await this.prisma.course.findFirst({ where: { id: courseId, tenantId }, select: { id: true } }))) {
        throw new PrismaJobsError(404, "NOT_FOUND");
      }
    }
    const { companyLinkId, eligibility, ...listingInput } = input;
    const listing = await this.jobs.createListing(actorId, tenantId, listingInput, requestId);
    await this.prisma.$transaction(async (tx) => {
      await tx.jobListing.updateMany({
        where: { id: listing.id, organizationId: tenantId },
        data: { placementOnly: true, placementCompanyId: companyLinkId },
      });
      await tx.placementEligibilityRule.create({ data: { tenantId, listingId: listing.id, ...eligibility } });
    });
    return this.prisma.jobListing.findUniqueOrThrow({
      where: { id: listing.id },
      include: { placementCompany: { include: { companyProfile: true } }, placementEligibility: true },
    });
  }

  async vacancyAction(actorId: string, tenantId: string, listingId: string, action: "publish" | "close" | "archive") {
    await this.authorize(actorId, tenantId, "placement.manage");
    if (!validId(listingId)) throw new PrismaJobsError(404, "NOT_FOUND");
    const current = await this.prisma.jobListing.findFirst({
      where: { id: listingId, organizationId: tenantId, placementOnly: true },
      select: { status: true },
    });
    if (!current) throw new PrismaJobsError(404, "NOT_FOUND");
    const next =
      action === "publish" && current.status === "DRAFT"
        ? "PUBLISHED"
        : action === "close" && ["PUBLISHED", "PAUSED"].includes(current.status)
          ? "CLOSED"
          : action === "archive" && ["CLOSED", "DRAFT"].includes(current.status)
            ? "ARCHIVED"
            : null;
    if (!next) throw new PrismaJobsError(409, "INVALID_STATUS_TRANSITION");
    await this.prisma.jobListing.updateMany({
      where: { id: listingId, organizationId: tenantId, placementOnly: true, status: current.status },
      data: { status: next, ...(next === "PUBLISHED" ? { publishedAt: new Date() } : {}) },
    });
    return this.prisma.jobListing.findFirst({ where: { id: listingId, organizationId: tenantId, placementOnly: true } });
  }

  // --- Placement Drives ---

  async drives(actorId: string, tenantId: string) {
    await this.authorize(actorId, tenantId);
    return this.prisma.placementDrive.findMany({
      where: { tenantId },
      include: {
        company: { include: { companyProfile: { select: { displayName: true, industry: true } } } },
        rounds: { orderBy: { position: "asc" } },
        vacancies: { include: { listing: { select: { id: true, title: true, status: true } } } },
        _count: { select: { applications: true } },
      },
      orderBy: { createdAt: "desc" },
    });
  }

  async createDrive(
    actorId: string,
    tenantId: string,
    input: {
      companyLinkId: string;
      name: string;
      description?: string;
      registrationDeadline?: string;
      applicationDeadline?: string;
      startsAt?: string;
      endsAt?: string;
      location?: string;
      meetingDetails?: string;
      vacancyIds?: string[];
      rounds?: Array<{ name: string; type: PlacementRoundType; description?: string }>;
    },
    requestId: string,
  ) {
    await this.authorize(actorId, tenantId, "placement.manage");
    if (!validId(input.companyLinkId)) throw new PrismaJobsError(404, "NOT_FOUND");
    const company = await this.prisma.placementCompanyLink.findFirst({
      where: { id: input.companyLinkId, tenantId },
      select: { id: true },
    });
    if (!company) throw new PrismaJobsError(404, "NOT_FOUND");

    const vacancyIds = [...new Set(input.vacancyIds ?? [])];
    for (const listingId of vacancyIds) {
      if (
        !validId(listingId) ||
        !(await this.prisma.jobListing.findFirst({
          where: { id: listingId, organizationId: tenantId, placementOnly: true },
          select: { id: true },
        }))
      ) {
        throw new PrismaJobsError(404, "NOT_FOUND");
      }
    }

    return this.prisma.$transaction(async (tx) => {
      const drive = await tx.placementDrive.create({
        data: {
          tenantId,
          companyLinkId: input.companyLinkId,
          name: input.name,
          description: input.description ?? "",
          status: "OPEN",
          registrationDeadline: input.registrationDeadline ? new Date(input.registrationDeadline) : null,
          applicationDeadline: input.applicationDeadline ? new Date(input.applicationDeadline) : null,
          startsAt: input.startsAt ? new Date(input.startsAt) : null,
          endsAt: input.endsAt ? new Date(input.endsAt) : null,
          location: input.location ?? "",
          meetingDetails: input.meetingDetails ?? "",
          createdBy: actorId,
          ...(input.rounds?.length
            ? {
                rounds: {
                  create: input.rounds.map((r, position) => ({
                    name: r.name,
                    type: r.type,
                    position,
                    description: r.description ?? "",
                  })),
                },
              }
            : {}),
          ...(vacancyIds.length
            ? {
                vacancies: {
                  create: vacancyIds.map((listingId) => ({ listing: { connect: { id: listingId } } })),
                },
              }
            : {}),
        },
        include: {
          company: { include: { companyProfile: { select: { displayName: true } } } },
          rounds: { orderBy: { position: "asc" } },
          vacancies: { include: { listing: { select: { id: true, title: true } } } },
        },
      });

      await tx.auditEvent.create({
        data: {
          tenantId,
          actorId,
          action: "placement.drive.created",
          resourceType: "placementDrive",
          resourceId: drive.id,
          requestId,
          metadata: { name: drive.name, roundsCount: drive.rounds.length },
        },
      });
      return drive;
    });
  }

  async updateDriveStatus(actorId: string, tenantId: string, driveId: string, status: PlacementDriveStatus) {
    await this.authorize(actorId, tenantId, "placement.manage");
    if (!validId(driveId)) throw new PrismaJobsError(404, "NOT_FOUND");
    const existing = await this.prisma.placementDrive.findFirst({ where: { id: driveId, tenantId }, select: { id: true } });
    if (!existing) throw new PrismaJobsError(404, "NOT_FOUND");
    return this.prisma.placementDrive.update({
      where: { id: existing.id },
      data: { status },
    });
  }

  // --- Eligible Students, Applications & Interviews ---

  async students(actorId: string, tenantId: string) {
    await this.authorize(actorId, tenantId, "placement.applications.read");
    const members = await this.prisma.organizationMembership.findMany({
      where: { tenantId, status: "active", roleBindings: { some: { role: "STUDENT" } } },
      include: {
        user: {
          select: {
            id: true,
            displayName: true,
            emailNormalized: true,
          },
        },
      },
      orderBy: { joinedAt: "desc" },
      take: 100,
    });
    const studentIds = members.map((m) => m.user.id);
    const [profiles, batchMemberships] = studentIds.length
      ? await Promise.all([
          this.prisma.studentAcademicProfile.findMany({ where: { tenantId, studentId: { in: studentIds } } }),
          this.prisma.batchMembership.findMany({
            where: { tenantId, role: "STUDENT", userId: { in: studentIds } },
            include: { batch: { select: { id: true, name: true, code: true } } },
          }),
        ])
      : [[], []];
    const profileByStudent = new Map(profiles.map((p) => [p.studentId, p]));
    const batchesByStudent = new Map<string, Array<{ id: string; name: string; code: string }>>();
    for (const bm of batchMemberships) {
      const list = batchesByStudent.get(bm.userId) ?? [];
      list.push(bm.batch);
      batchesByStudent.set(bm.userId, list);
    }
    return members.map((m) => ({
      studentId: m.user.id,
      displayName: m.user.displayName,
      email: m.user.emailNormalized,
      academicProfile: profileByStudent.get(m.user.id) ?? null,
      batches: batchesByStudent.get(m.user.id) ?? [],
    }));
  }

  async applications(actorId: string, tenantId: string, listingId?: string) {
    await this.authorize(actorId, tenantId, "placement.applications.read");
    if (listingId && !validId(listingId)) throw new PrismaJobsError(404, "NOT_FOUND");
    return this.prisma.jobApplication.findMany({
      where: {
        organizationId: tenantId,
        listing: { placementOnly: true },
        ...(listingId ? { listingId } : {}),
      },
      include: {
        candidate: { select: { id: true, displayName: true, emailNormalized: true } },
        listing: { select: { id: true, title: true, placementCompany: { select: { companyName: true, companyProfile: { select: { displayName: true } } } } } },
        interviews: {
          include: { placementRound: { select: { id: true, name: true, type: true } } },
          orderBy: { startsAt: "asc" },
        },
        placementOutcome: true,
      },
      orderBy: { submittedAt: "desc" },
      take: 100,
    });
  }

  async updateApplicationStatus(
    actorId: string,
    tenantId: string,
    applicationId: string,
    input: { status: JobApplicationStatus; version: number },
    requestId: string,
  ) {
    await this.authorize(actorId, tenantId, "placement.applications.manage");
    if (!validId(applicationId)) throw new PrismaJobsError(404, "NOT_FOUND");
    const app = await this.prisma.jobApplication.findFirst({
      where: { id: applicationId, organizationId: tenantId, listing: { placementOnly: true } },
      select: { id: true },
    });
    if (!app) throw new PrismaJobsError(404, "NOT_FOUND");
    return this.jobs.updateApplicationStatus(actorId, tenantId, applicationId, input, requestId);
  }

  async interviews(actorId: string, tenantId: string) {
    await this.authorize(actorId, tenantId, "placement.interviews.manage");
    return this.prisma.jobInterview.findMany({
      where: { organizationId: tenantId, application: { listing: { placementOnly: true } } },
      include: {
        application: {
          select: {
            id: true,
            candidate: { select: { id: true, displayName: true } },
            listing: { select: { id: true, title: true } },
          },
        },
        placementRound: { select: { id: true, name: true, type: true } },
      },
      orderBy: { startsAt: "asc" },
      take: 100,
    });
  }

  async scheduleInterview(
    actorId: string,
    tenantId: string,
    applicationId: string,
    input: {
      title: string;
      type: InterviewType;
      startsAt: string;
      durationMinutes: number;
      timezone: string;
      location?: string;
      meetingDetails?: string;
      candidateInstructions?: string;
      placementRoundId?: string;
    },
    requestId: string,
  ) {
    await this.authorize(actorId, tenantId, "placement.interviews.manage");
    if (!validId(applicationId)) throw new PrismaJobsError(404, "NOT_FOUND");
    const app = await this.prisma.jobApplication.findFirst({
      where: { id: applicationId, organizationId: tenantId, listing: { placementOnly: true } },
      select: { id: true, listingId: true },
    });
    if (!app) throw new PrismaJobsError(404, "NOT_FOUND");
    if (input.placementRoundId) {
      if (!validId(input.placementRoundId)) throw new PrismaJobsError(404, "NOT_FOUND");
      const round = await this.prisma.placementRound.findFirst({
        where: {
          id: input.placementRoundId,
          tenantId,
          drive: {
            tenantId,
            vacancies: { some: { tenantId, listingId: app.listingId } },
            applications: { some: { tenantId, applicationId: app.id } },
          },
        },
        select: { id: true, driveId: true },
      });
      if (!round) throw new PrismaJobsError(404, "NOT_FOUND");
    }
    const created = await this.jobs.createInterview(actorId, tenantId, applicationId, input, requestId);
    if (input.placementRoundId) {
      await this.prisma.jobInterview.update({
        where: { id: created.id },
        data: { placementRoundId: input.placementRoundId },
      });
    }
    return created;
  }

  async updateInterview(
    actorId: string,
    tenantId: string,
    interviewId: string,
    input: {
      status?: InterviewStatus;
      startsAt?: string;
      internalFeedback?: string;
      candidateFeedback?: string;
      location?: string;
      meetingDetails?: string;
    },
    requestId: string,
  ) {
    await this.authorize(actorId, tenantId, "placement.interviews.manage");
    if (!validId(interviewId)) throw new PrismaJobsError(404, "NOT_FOUND");
    const existing = await this.prisma.jobInterview.findFirst({
      where: { id: interviewId, organizationId: tenantId, application: { listing: { placementOnly: true } } },
      select: { id: true },
    });
    if (!existing) throw new PrismaJobsError(404, "NOT_FOUND");
    return this.jobs.updateInterview(actorId, tenantId, interviewId, input, requestId);
  }

  // --- Student Opportunities & Academic Profile ---

  async studentOpportunities(studentId: string, tenantId: string) {
    if (!validId(studentId) || !validId(tenantId)) throw new PrismaJobsError(404, "NOT_FOUND");
    const member = await this.prisma.organizationMembership.findFirst({
      where: { tenantId, userId: studentId, status: "active", organization: { status: "active", kind: "institution" }, roleBindings: { some: { role: "STUDENT" } } },
      select: { id: true },
    });
    if (!member) throw new PrismaJobsError(404, "NOT_FOUND");
    const listings = await this.prisma.jobListing.findMany({
      where: { organizationId: tenantId, placementOnly: true, status: "PUBLISHED", OR: [{ applicationDeadline: null }, { applicationDeadline: { gt: new Date() } }] },
      include: {
        placementEligibility: true,
        placementCompany: { include: { companyProfile: { select: { displayName: true, description: true, industry: true, website: true, headquarters: true } } } },
        applications: { where: { candidateId: studentId }, select: { id: true, status: true, submittedAt: true } },
      },
      orderBy: { updatedAt: "desc" },
    });
    const [profile, batchMemberships] = await Promise.all([
      this.prisma.studentAcademicProfile.findUnique({ where: { tenantId_studentId: { tenantId, studentId } } }),
      this.prisma.batchMembership.findMany({ where: { tenantId, userId: studentId, role: "STUDENT" }, include: { batch: { include: { courses: { select: { courseId: true } } } } } }),
    ]);
    const batchIds = batchMemberships.map((item) => item.batchId);
    const courseIds = new Set(batchMemberships.flatMap((item) => item.batch.courses.map((course) => course.courseId)));
    return listings.map((listing) => {
      const rule = listing.placementEligibility;
      const reasons: string[] = [];
      if (!profile) reasons.push("Complete your academic placement profile.");
      if (profile && rule?.graduationYear != null && profile.graduationYear !== rule.graduationYear) reasons.push("Graduation year does not match.");
      if (profile && rule?.minimumPercentage != null && (profile.percentage == null || profile.percentage < rule.minimumPercentage)) reasons.push(`Minimum percentage: ${rule.minimumPercentage}.`);
      if (profile && rule?.minimumCgpa != null && (profile.cgpa == null || profile.cgpa < rule.minimumCgpa)) reasons.push(`Minimum CGPA: ${rule.minimumCgpa}.`);
      if (profile && rule?.maximumBacklogs != null && profile.activeBacklogs > rule.maximumBacklogs) reasons.push(`Maximum active backlogs: ${rule.maximumBacklogs}.`);
      if (rule?.eligibleBatchIds.length && !rule.eligibleBatchIds.some((id) => batchIds.includes(id))) reasons.push("Your batch is not eligible.");
      if (rule?.eligibleCourseIds.length && !rule.eligibleCourseIds.some((id) => courseIds.has(id))) reasons.push("Your course is not eligible.");
      if (profile && rule?.requiredSkills.length && !rule.requiredSkills.every((skill) => profile.skills.some((own) => own.toLowerCase() === skill.toLowerCase()))) reasons.push("Your profile is missing required skills.");
      if (profile && rule && profile.experienceYears < rule.minimumExperienceYears) reasons.push(`Minimum experience: ${rule.minimumExperienceYears} years.`);
      const company = listing.placementCompany;
      const safeCompany = reasons.length || !company ? null : {
        displayName: company.companyName || company.companyProfile?.displayName || "",
        industry: company.industry || company.companyProfile?.industry || "",
        website: company.website || company.companyProfile?.website || null,
        address: company.address || company.companyProfile?.headquarters || "",
        description: company.description || company.companyProfile?.description || "",
      };
      return {
        id: listing.id,
        title: listing.title,
        description: listing.description,
        employmentType: listing.employmentType,
        opportunityType: listing.opportunityType,
        location: listing.location,
        workMode: listing.workMode,
        skills: listing.skills,
        compensation: listing.compensation,
        applicationDeadline: listing.applicationDeadline,
        company: safeCompany,
        eligible: reasons.length === 0,
        eligibilityReasons: reasons,
        application: listing.applications[0] ?? null,
      };
    });
  }

  async studentApplications(studentId: string, tenantId: string) {
    if (!validId(studentId) || !validId(tenantId)) throw new PrismaJobsError(404, "NOT_FOUND");
    const member = await this.prisma.organizationMembership.findFirst({
      where: { tenantId, userId: studentId, status: "active", roleBindings: { some: { role: "STUDENT" } } },
      select: { id: true },
    });
    if (!member) throw new PrismaJobsError(404, "NOT_FOUND");
    return this.prisma.jobApplication.findMany({
      where: { candidateId: studentId, organizationId: tenantId, listing: { placementOnly: true } },
      include: {
        listing: { select: { id: true, title: true, applicationDeadline: true, placementCompany: { select: { companyName: true, companyProfile: { select: { displayName: true } } } } } },
        interviews: { select: { id: true, title: true, type: true, startsAt: true, durationMinutes: true, timezone: true, location: true, meetingDetails: true, candidateInstructions: true, status: true, candidateFeedback: true } },
        placementOutcome: { where: { studentVisible: true }, select: { status: true, annualPackagePaise: true, updatedAt: true } },
        events: { where: { candidateVisible: true }, select: { kind: true, fromStatus: true, toStatus: true, createdAt: true }, orderBy: { createdAt: "asc" } },
      },
      orderBy: { submittedAt: "desc" },
    });
  }

  async report(actorId: string, tenantId: string) {
    await this.authorize(actorId, tenantId, "placement.reports.read");
    const [base, shortlisted, interviewed, outcomes] = await Promise.all([
      this.overview(actorId, tenantId),
      this.prisma.jobApplication.count({ where: { organizationId: tenantId, listing: { placementOnly: true }, status: "SHORTLISTED" } }),
      this.prisma.jobApplication.count({ where: { organizationId: tenantId, listing: { placementOnly: true }, interviews: { some: {} } } }),
      this.prisma.placementOutcome.findMany({
        where: { tenantId, status: { in: ["OFFERED", "PLACED"] }, annualPackagePaise: { not: null } },
        select: { annualPackagePaise: true },
      }),
    ]);
    const packages = outcomes.map((o) => Number(o.annualPackagePaise!));
    const packageStats = packages.length
      ? {
          offersWithPackage: packages.length,
          minPaise: Math.min(...packages),
          maxPaise: Math.max(...packages),
          avgPaise: Math.round(packages.reduce((a, b) => a + b, 0) / packages.length),
        }
      : { offersWithPackage: 0, minPaise: 0, maxPaise: 0, avgPaise: 0 };

    return {
      ...base,
      shortlisted,
      interviewed,
      packageStats,
    };
  }

  async saveAcademicProfile(
    studentId: string,
    tenantId: string,
    input: { graduationYear: number; percentage?: number; cgpa?: number; activeBacklogs: number; skills: string[]; experienceYears: number },
  ) {
    if (!validId(studentId) || !validId(tenantId)) throw new PrismaJobsError(404, "NOT_FOUND");
    const member = await this.prisma.organizationMembership.findFirst({
      where: { tenantId, userId: studentId, status: "active", organization: { status: "active", kind: "institution" }, roleBindings: { some: { role: "STUDENT" } } },
      select: { id: true },
    });
    if (!member) throw new PrismaJobsError(404, "NOT_FOUND");
    return this.prisma.studentAcademicProfile.upsert({
      where: { tenantId_studentId: { tenantId, studentId } },
      create: { tenantId, studentId, graduationYear: input.graduationYear, percentage: input.percentage, cgpa: input.cgpa, activeBacklogs: input.activeBacklogs, skills: input.skills, experienceYears: input.experienceYears },
      update: { graduationYear: input.graduationYear, percentage: input.percentage, cgpa: input.cgpa, activeBacklogs: input.activeBacklogs, skills: input.skills, experienceYears: input.experienceYears },
    });
  }

  async recordOutcome(
    actorId: string,
    tenantId: string,
    applicationId: string,
    input: { status: PlacementOutcomeStatus; annualPackagePaise?: number; internalNotes?: string; studentVisible?: boolean },
  ) {
    await this.authorize(actorId, tenantId, "placement.applications.manage");
    if (!validId(applicationId)) throw new PrismaJobsError(404, "NOT_FOUND");
    const application = await this.prisma.jobApplication.findFirst({
      where: { id: applicationId, organizationId: tenantId, listing: { placementOnly: true } },
      select: { id: true },
    });
    if (!application) throw new PrismaJobsError(404, "NOT_FOUND");
    return this.prisma.placementOutcome.upsert({
      where: { applicationId },
      create: {
        tenantId,
        applicationId,
        recordedBy: actorId,
        status: input.status,
        annualPackagePaise: input.annualPackagePaise == null ? null : BigInt(input.annualPackagePaise),
        internalNotes: input.internalNotes ?? "",
        studentVisible: input.studentVisible ?? false,
      },
      update: {
        status: input.status,
        annualPackagePaise: input.annualPackagePaise == null ? null : BigInt(input.annualPackagePaise),
        internalNotes: input.internalNotes ?? "",
        studentVisible: input.studentVisible ?? false,
        recordedBy: actorId,
      },
    });
  }
}
