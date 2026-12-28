import assert from "node:assert/strict";
import { once } from "node:events";
import type { Server } from "node:http";
import test from "node:test";
import type { PrismaClient } from "@prisma/client";
import { createApp } from "../src/app.js";
import { rolesAllow } from "../src/authorization/organization-policy.js";
import type { AppConfig } from "../src/config/env.js";
import { sha256 } from "../src/security/auth-crypto.js";
import { PrismaJobsError, PrismaJobsService } from "../src/services/prisma-jobs.service.js";
import { PrismaPlacementService } from "../src/services/prisma-placement.service.js";

const ORG_A = "656565656565656565656501";
const ORG_B = "656565656565656565656502";
const COORD_A = "656565656565656565656511";
const INSTRUCTOR_A = "656565656565656565656512";
const STUDENT_1 = "656565656565656565656513";
const STUDENT_2 = "656565656565656565656514";
const COMPANY_1 = "656565656565656565656521";
const LINK_A = "656565656565656565656531";
const LINK_B = "656565656565656565656532";
const LISTING_A = "656565656565656565656541";
const APP_1 = "656565656565656565656561";
const APP_2 = "656565656565656565656562";
const INTERVIEW_1 = "656565656565656565656571";
const BATCH_1 = "656565656565656565656581";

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

test("Placement HTTP routes enforce authentication and 404 on invalid ObjectId params", async () => {
  let activeUserId: string | null = null;
  const app = createApp(testConfig, {
    checkDatabaseReady: async () => true,
    resolveSession: (req, _res, next) => {
      if (activeUserId) {
        req.authContext = {
          userId: activeUserId,
          sessionId: "6565656565656565656565aa",
          csrfTokenHash: sha256("csrf-token"),
          mfaVerified: true,
          mfaVerifiedAt: new Date(),
        };
      }
      next();
    },
  });

  const server = app.listen(0) as Server;
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const baseUrl = `http://127.0.0.1:${address.port}/api/v1`;

  try {
    activeUserId = null;
    const unauth = await fetch(`${baseUrl}/organizations/${ORG_A}/placement/overview`);
    assert.equal(unauth.status, 401);

    const unauthStudent = await fetch(`${baseUrl}/organizations/${ORG_A}/placement/opportunities`);
    assert.equal(unauthStudent.status, 401);

    const unauthApps = await fetch(`${baseUrl}/organizations/${ORG_A}/placement/applications/me`);
    assert.equal(unauthApps.status, 401);

    activeUserId = COORD_A;
    const badOrg = await fetch(`${baseUrl}/organizations/not-an-id/placement/overview`);
    assert.equal(badOrg.status, 404);

    const badStudentOrg = await fetch(`${baseUrl}/organizations/not-an-id/placement/opportunities`);
    assert.equal(badStudentOrg.status, 404);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test("Placement policy and PrismaPlacementService enforce org isolation, role checks, eligibility reasons, interview privacy, and report stats", async () => {
  assert.equal(rolesAllow(["PLACEMENT_COORDINATOR"], "placement.read"), true);
  assert.equal(rolesAllow(["PLACEMENT_COORDINATOR"], "placement.manage"), true);
  assert.equal(rolesAllow(["PLACEMENT_COORDINATOR"], "placement.applications.read"), true);
  assert.equal(rolesAllow(["PLACEMENT_COORDINATOR"], "placement.applications.manage"), true);
  assert.equal(rolesAllow(["PLACEMENT_COORDINATOR"], "placement.interviews.manage"), true);
  assert.equal(rolesAllow(["PLACEMENT_COORDINATOR"], "placement.reports.read"), true);
  assert.equal(rolesAllow(["INSTRUCTOR"], "placement.read"), false);
  assert.equal(rolesAllow(["STUDENT"], "placement.read"), false);

  const companyLinks = [
    {
      id: LINK_A,
      tenantId: ORG_A,
      companyProfileId: COMPANY_1,
      status: "ACTIVE",
      contactName: "Priya HR",
      contactEmail: "priya@acme.test",
      contactPhone: "9999999999",
      internalNotes: "ORG_A private note",
      createdBy: COORD_A,
      createdAt: new Date("2026-12-01T00:00:00Z"),
      updatedAt: new Date("2026-12-01T00:00:00Z"),
      companyProfile: { displayName: "Acme Tech", description: "Tech", industry: "Software", website: "https://acme.test", headquarters: "Bengaluru", operatingLocations: ["Bengaluru"] },
      _count: { vacancies: 1, drives: 1 },
    },
    {
      id: LINK_B,
      tenantId: ORG_B,
      companyProfileId: COMPANY_1,
      status: "ACTIVE",
      contactName: "Other HR",
      contactEmail: "other@acme.test",
      contactPhone: "",
      internalNotes: "ORG_B secret note",
      createdBy: COORD_A,
      createdAt: new Date("2026-12-01T00:00:00Z"),
      updatedAt: new Date("2026-12-01T00:00:00Z"),
      companyProfile: { displayName: "Acme Tech", description: "Tech", industry: "Software", website: "https://acme.test", headquarters: "Bengaluru", operatingLocations: ["Bengaluru"] },
      _count: { vacancies: 0, drives: 0 },
    },
  ];

  const listings = [
    {
      id: LISTING_A,
      organizationId: ORG_A,
      placementCompanyLinkId: LINK_A,
      title: "Graduate SDE",
      description: "Full-stack graduate role",
      employmentType: "full_time",
      opportunityType: "JOB",
      workMode: "hybrid",
      location: "Bengaluru",
      openings: 3,
      skills: ["TypeScript", "SQL"],
      compensation: { min: 1200000, max: 1500000, currency: "INR" },
      status: "PUBLISHED",
      placementOnly: true,
      applicationDeadline: new Date("2027-06-01T00:00:00Z"),
      createdAt: new Date("2026-12-02T00:00:00Z"),
      updatedAt: new Date("2026-12-02T00:00:00Z"),
      placementCompany: { companyProfile: { displayName: "Acme Tech", industry: "Software", website: "https://acme.test", headquarters: "Bengaluru" } },
      placementEligibility: {
        id: "rule-1",
        minimumPercentage: 75,
        minimumCgpa: 7.5,
        maximumBacklogs: 0,
        graduationYear: 2026,
        eligibleBatchIds: [BATCH_1],
        eligibleCourseIds: [],
        requiredSkills: ["TypeScript"],
        minimumExperienceYears: 0,
      },
      applications: [],
    },
  ];

  const academicProfiles = new Map<string, Record<string, unknown>>([
    [
      `${ORG_A}:${STUDENT_1}`,
      {
        id: "acad-1",
        tenantId: ORG_A,
        studentId: STUDENT_1,
        graduationYear: 2026,
        percentage: 86,
        cgpa: 8.6,
        activeBacklogs: 0,
        skills: ["TypeScript", "SQL"],
        experienceYears: 0,
      },
    ],
    [
      `${ORG_A}:${STUDENT_2}`,
      {
        id: "acad-2",
        tenantId: ORG_A,
        studentId: STUDENT_2,
        graduationYear: 2025,
        percentage: 68,
        cgpa: 6.8,
        activeBacklogs: 2,
        skills: [],
        experienceYears: 0,
      },
    ],
  ]);

  const outcomes: Array<{
    id: string;
    tenantId: string;
    applicationId: string;
    recordedBy: string;
    status: string;
    annualPackagePaise: bigint | null;
    internalNotes: string;
    studentVisible: boolean;
  }> = [];

  const applications = [
    {
      id: APP_1,
      organizationId: ORG_A,
      listingId: LISTING_A,
      candidateId: STUDENT_1,
      status: "OFFERED",
      submittedAt: new Date("2026-12-03T00:00:00Z"),
      listing: { id: LISTING_A, title: "Graduate SDE", applicationDeadline: new Date("2027-06-01T00:00:00Z"), placementCompany: { companyProfile: { displayName: "Acme Tech" } } },
      interviews: [
        {
          id: INTERVIEW_1,
          title: "Technical Round 1",
          type: "TECHNICAL",
          startsAt: new Date("2027-01-16T10:00:00Z"),
          durationMinutes: 45,
          timezone: "Asia/Kolkata",
          location: "",
          meetingDetails: "https://meet.example.test/r1",
          candidateInstructions: "Join 5 min early",
          status: "SCHEDULED",
          candidateFeedback: "Strong fundamentals",
        },
      ],
      placementOutcome: null,
      events: [],
    },
    {
      id: APP_2,
      organizationId: ORG_A,
      listingId: LISTING_A,
      candidateId: STUDENT_1,
      status: "OFFERED",
      submittedAt: new Date("2026-12-04T00:00:00Z"),
      listing: { id: LISTING_A, title: "Graduate SDE", applicationDeadline: new Date("2027-06-01T00:00:00Z"), placementCompany: { companyProfile: { displayName: "Acme Tech" } } },
      interviews: [],
      placementOutcome: null,
      events: [],
    },
  ];

  const fakePrisma = {
    $transaction: async (fn: (tx: unknown) => Promise<unknown>) => fn(fakePrisma),
    organizationMembership: {
      findFirst: async (args: { where: { tenantId: string; userId: string } }) => {
        if (args.where.tenantId !== ORG_A) return null;
        if (args.where.userId === COORD_A) return { id: "m-coord", roleBindings: [{ role: "PLACEMENT_COORDINATOR" }] };
        if (args.where.userId === INSTRUCTOR_A) return { id: "m-inst", roleBindings: [{ role: "INSTRUCTOR" }] };
        if (args.where.userId === STUDENT_1 || args.where.userId === STUDENT_2) {
          return { id: `m-${args.where.userId}`, roleBindings: [{ role: "STUDENT" }] };
        }
        return null;
      },
      count: async () => 2,
      findMany: async () => [],
    },
    placementCompanyLink: {
      count: async (args: { where: { tenantId: string } }) =>
        companyLinks.filter((l) => l.tenantId === args.where.tenantId).length,
      findMany: async (args: { where: { tenantId: string } }) =>
        companyLinks.filter((l) => l.tenantId === args.where.tenantId),
      findFirst: async (args: { where: { id?: string; tenantId: string } }) =>
        companyLinks.find((l) => (!args.where.id || l.id === args.where.id) && l.tenantId === args.where.tenantId) ?? null,
      update: async () => companyLinks[0],
    },
    jobListing: {
      count: async (args: { where: { organizationId: string; status?: string } }) =>
        listings.filter((l) => l.organizationId === args.where.organizationId && (!args.where.status || l.status === args.where.status)).length,
      findMany: async (args: { where: { organizationId: string; status?: string } }) =>
        listings.filter((l) => l.organizationId === args.where.organizationId && (!args.where.status || l.status === args.where.status)),
      findFirst: async (args: { where: { id: string; organizationId: string } }) =>
        listings.find((l) => l.id === args.where.id && l.organizationId === args.where.organizationId) ?? null,
    },
    placementDrive: {
      count: async () => 1,
      findMany: async () => [],
      findFirst: async () => null,
    },
    jobApplication: {
      count: async (args: { where: { organizationId: string; status?: string } }) =>
        applications.filter((a) => a.organizationId === args.where.organizationId && (!args.where.status || a.status === args.where.status)).length,
      findMany: async (args: { where: { organizationId?: string; candidateId?: string } }) =>
        applications.filter(
          (a) =>
            (!args.where.organizationId || a.organizationId === args.where.organizationId) &&
            (!args.where.candidateId || a.candidateId === args.where.candidateId),
        ),
      findFirst: async (args: { where: { id: string; organizationId: string } }) =>
        applications.find((a) => a.id === args.where.id && a.organizationId === args.where.organizationId) ?? null,
    },
    placementOutcome: {
      count: async (args: { where: { tenantId: string; status?: string } }) =>
        outcomes.filter((o) => o.tenantId === args.where.tenantId && (!args.where.status || o.status === args.where.status)).length,
      findMany: async (args: { where: { tenantId: string } }) =>
        outcomes.filter((o) => o.tenantId === args.where.tenantId),
      upsert: async (args: {
        create: {
          tenantId: string;
          applicationId: string;
          recordedBy: string;
          status: string;
          annualPackagePaise: bigint | null;
          internalNotes: string;
          studentVisible: boolean;
        };
        update: Record<string, unknown>;
        where: { applicationId: string };
      }) => {
        const existing = outcomes.find((o) => o.applicationId === args.where.applicationId);
        if (existing) {
          Object.assign(existing, args.update);
          return existing;
        }
        const created = { id: `out-${outcomes.length + 1}`, ...args.create };
        outcomes.push(created);
        return created;
      },
    },
    studentAcademicProfile: {
      count: async () => 2,
      findUnique: async (args: { where: { tenantId_studentId: { tenantId: string; studentId: string } } }) =>
        academicProfiles.get(`${args.where.tenantId_studentId.tenantId}:${args.where.tenantId_studentId.studentId}`) ?? null,
      findMany: async () => [...academicProfiles.values()],
    },
    batchMembership: {
      findMany: async (args: { where: { userId?: string } }) =>
        args.where.userId === STUDENT_1 ? [{ batchId: BATCH_1, batch: { courses: [] } }] : [],
    },
    auditEvent: {
      create: async () => ({ id: "audit-1" }),
    },
  } as unknown as PrismaClient;

  const jobsService = new PrismaJobsService(fakePrisma);
  const service = new PrismaPlacementService(fakePrisma, jobsService);

  // Non-coordinator (INSTRUCTOR / STUDENT) and cross-org coordinator rejected
  await assert.rejects(
    () => service.companies(INSTRUCTOR_A, ORG_A),
    (err: unknown) => err instanceof PrismaJobsError && err.status === 403,
  );
  await assert.rejects(
    () => service.companies(COORD_A, ORG_B),
    (err: unknown) => err instanceof PrismaJobsError && err.status === 404,
  );

  // Tenant isolation on company links
  const orgACompanies = await service.companies(COORD_A, ORG_A);
  assert.equal(orgACompanies.length, 1);
  assert.equal(orgACompanies[0]!.internalNotes, "ORG_A private note");
  await assert.rejects(
    () => service.updateCompanyLink(COORD_A, ORG_A, LINK_B, { internalNotes: "Hijack" }),
    (err: unknown) => err instanceof PrismaJobsError && err.status === 404,
  );

  // Eligibility evaluation: STUDENT_1 eligible, STUDENT_2 ineligible with explicit reasons
  const s1Opps = await service.studentOpportunities(STUDENT_1, ORG_A);
  assert.equal(s1Opps[0]!.eligible, true);
  assert.deepEqual(s1Opps[0]!.eligibilityReasons, []);

  const s2Opps = await service.studentOpportunities(STUDENT_2, ORG_A);
  assert.equal(s2Opps[0]!.eligible, false);
  assert.ok(s2Opps[0]!.eligibilityReasons.some((r) => r.includes("Graduation year")));
  assert.ok(s2Opps[0]!.eligibilityReasons.some((r) => r.includes("Minimum CGPA")));
  assert.ok(s2Opps[0]!.eligibilityReasons.some((r) => r.includes("Maximum active backlogs")));
  assert.ok(s2Opps[0]!.eligibilityReasons.some((r) => r.includes("batch")));
  assert.ok(s2Opps[0]!.eligibilityReasons.some((r) => r.includes("required skills")));

  // Student applications never expose internalFeedback
  const s1Apps = await service.studentApplications(STUDENT_1, ORG_A);
  assert.equal(s1Apps.length, 2);
  assert.equal("internalFeedback" in s1Apps[0]!.interviews[0]!, false);

  // Record outcomes and verify packageStats aggregation in report
  await service.recordOutcome(COORD_A, ORG_A, APP_1, { status: "PLACED", annualPackagePaise: 120000000, studentVisible: true });
  await service.recordOutcome(COORD_A, ORG_A, APP_2, { status: "OFFERED", annualPackagePaise: 150000000, studentVisible: true });

  // Cross-org / unknown application ID rejected on recordOutcome
  await assert.rejects(
    () => service.recordOutcome(COORD_A, ORG_A, "656565656565656565656599", { status: "PLACED", studentVisible: false }),
    (err: unknown) => err instanceof PrismaJobsError && err.status === 404,
  );

  const report = await service.report(COORD_A, ORG_A);
  assert.equal(report.totalStudents, 2);
  assert.equal(report.placed, 1);
  assert.equal(report.placementRate, 50);
  assert.equal(report.packageStats.offersWithPackage, 2);
  assert.equal(report.packageStats.minPaise, 120000000);
  assert.equal(report.packageStats.maxPaise, 150000000);
  assert.equal(report.packageStats.avgPaise, 135000000);
});

test("PrismaPlacementService.scheduleInterview validates placementRoundId matches org, drive, vacancy, and application", async () => {
  const ROUND_VALID = "6565656565656565656565a1";
  const ROUND_OTHER_ORG = "6565656565656565656565a2";
  const ROUND_WRONG_VACANCY = "6565656565656565656565a3";
  const ROUND_WRONG_DRIVE = "6565656565656565656565a4";
  const DRIVE_VALID = "6565656565656565656565b1";
  const DRIVE_OTHER_VACANCY = "6565656565656565656565b2";
  const DRIVE_UNLINKED_APP = "6565656565656565656565b3";
  const LISTING_OTHER = "656565656565656565656542";

  const rounds = [
    {
      id: ROUND_VALID,
      tenantId: ORG_A,
      driveId: DRIVE_VALID,
      drive: {
        tenantId: ORG_A,
        vacancies: [{ tenantId: ORG_A, listingId: LISTING_A }],
        applications: [{ tenantId: ORG_A, applicationId: APP_1 }],
      },
    },
    {
      id: ROUND_OTHER_ORG,
      tenantId: ORG_B,
      driveId: DRIVE_VALID,
      drive: {
        tenantId: ORG_B,
        vacancies: [{ tenantId: ORG_B, listingId: LISTING_A }],
        applications: [{ tenantId: ORG_B, applicationId: APP_1 }],
      },
    },
    {
      id: ROUND_WRONG_VACANCY,
      tenantId: ORG_A,
      driveId: DRIVE_OTHER_VACANCY,
      drive: {
        tenantId: ORG_A,
        vacancies: [{ tenantId: ORG_A, listingId: LISTING_OTHER }],
        applications: [{ tenantId: ORG_A, applicationId: APP_1 }],
      },
    },
    {
      id: ROUND_WRONG_DRIVE,
      tenantId: ORG_A,
      driveId: DRIVE_UNLINKED_APP,
      drive: {
        tenantId: ORG_A,
        vacancies: [{ tenantId: ORG_A, listingId: LISTING_A }],
        applications: [{ tenantId: ORG_A, applicationId: APP_2 }],
      },
    },
  ];

  let linkedRoundId: string | null = null;
  const fakePrisma = {
    organizationMembership: {
      findFirst: async (args: { where: { tenantId: string; userId: string } }) =>
        args.where.tenantId === ORG_A && args.where.userId === COORD_A
          ? { id: "m-coord", roleBindings: [{ role: "PLACEMENT_COORDINATOR" }] }
          : null,
    },
    jobApplication: {
      findFirst: async (args: { where: { id: string; organizationId: string } }) =>
        args.where.id === APP_1 && args.where.organizationId === ORG_A
          ? { id: APP_1, listingId: LISTING_A }
          : null,
    },
    placementRound: {
      findFirst: async (args: {
        where: {
          id: string;
          tenantId: string;
          drive: {
            tenantId: string;
            vacancies: { some: { tenantId: string; listingId: string } };
            applications: { some: { tenantId: string; applicationId: string } };
          };
        };
      }) => {
        const w = args.where;
        return (
          rounds.find(
            (r) =>
              r.id === w.id &&
              r.tenantId === w.tenantId &&
              r.drive.tenantId === w.drive.tenantId &&
              r.drive.vacancies.some(
                (v) => v.tenantId === w.drive.vacancies.some.tenantId && v.listingId === w.drive.vacancies.some.listingId,
              ) &&
              r.drive.applications.some(
                (a) =>
                  a.tenantId === w.drive.applications.some.tenantId &&
                  a.applicationId === w.drive.applications.some.applicationId,
              ),
          ) ?? null
        );
      },
    },
    jobInterview: {
      update: async (args: { data: { placementRoundId: string } }) => {
        linkedRoundId = args.data.placementRoundId;
        return { id: INTERVIEW_1, placementRoundId: linkedRoundId };
      },
    },
  } as unknown as PrismaClient;

  const fakeJobs = {
    createInterview: async () => ({ id: INTERVIEW_1 }),
  } as unknown as PrismaJobsService;

  const service = new PrismaPlacementService(fakePrisma, fakeJobs);
  const baseInput = {
    title: "Technical Round 1",
    type: "online" as const,
    startsAt: "2027-01-16T10:00:00.000Z",
    durationMinutes: 45,
    timezone: "Asia/Kolkata",
  };

  for (const [label, roundId] of [
    ["wrong organization", ROUND_OTHER_ORG],
    ["wrong vacancy", ROUND_WRONG_VACANCY],
    ["wrong drive / unlinked application", ROUND_WRONG_DRIVE],
  ] as const) {
    await assert.rejects(
      () => service.scheduleInterview(COORD_A, ORG_A, APP_1, { ...baseInput, placementRoundId: roundId }, "req-bad"),
      (err: unknown) => err instanceof PrismaJobsError && err.status === 404,
      `Expected 404 for ${label}`,
    );
  }
  assert.equal(linkedRoundId, null);

  const valid = await service.scheduleInterview(COORD_A, ORG_A, APP_1, { ...baseInput, placementRoundId: ROUND_VALID }, "req-ok");
  assert.equal(valid.id, INTERVIEW_1);
  assert.equal(linkedRoundId, ROUND_VALID);
});
