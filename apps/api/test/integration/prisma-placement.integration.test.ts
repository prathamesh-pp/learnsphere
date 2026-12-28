import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, afterEach, test } from "node:test";
import { createPostgresTestPrisma } from "./postgres-test-helper.js";
import { PrismaJobsError, PrismaJobsService } from "../../src/services/prisma-jobs.service.js";
import { PrismaPlacementService } from "../../src/services/prisma-placement.service.js";

const prisma = createPostgresTestPrisma("PG_ORGANIZATION_TEST_URL");
const userIds = new Set<string>();
const orgIds = new Set<string>();

after(async () => prisma.$disconnect());

afterEach(async () => {
  if (userIds.size) {
    await prisma.socialNotification.deleteMany({
      where: { OR: [{ userId: { in: [...userIds] } }, { actorId: { in: [...userIds] } }] },
    });
  }
  const tenants = [...orgIds];
  if (tenants.length) {
    await prisma.jobInterviewInterviewer.deleteMany({ where: { interview: { organizationId: { in: tenants } } } });
    await prisma.jobInterview.deleteMany({ where: { organizationId: { in: tenants } } });
    await prisma.placementOutcome.deleteMany({ where: { tenantId: { in: tenants } } });
    await prisma.placementDriveApplication.deleteMany({ where: { tenantId: { in: tenants } } });
    await prisma.placementRound.deleteMany({ where: { tenantId: { in: tenants } } });
    await prisma.placementDriveVacancy.deleteMany({ where: { tenantId: { in: tenants } } });
    await prisma.placementDrive.deleteMany({ where: { tenantId: { in: tenants } } });
    await prisma.placementEligibilityRule.deleteMany({ where: { tenantId: { in: tenants } } });
    await prisma.jobApplicationNote.deleteMany({ where: { organizationId: { in: tenants } } });
    await prisma.jobApplicationEvent.deleteMany({ where: { organizationId: { in: tenants } } });
    await prisma.jobApplicationAnswer.deleteMany({ where: { application: { organizationId: { in: tenants } } } });
    await prisma.jobApplication.deleteMany({ where: { organizationId: { in: tenants } } });
    await prisma.jobListing.deleteMany({ where: { organizationId: { in: tenants } } });
    await prisma.placementCompanyLink.deleteMany({ where: { tenantId: { in: tenants } } });
    await prisma.jobCompanyProfile.deleteMany({ where: { organizationId: { in: tenants } } });
    await prisma.studentAcademicProfile.deleteMany({ where: { tenantId: { in: tenants } } });
    await prisma.auditEvent.deleteMany({ where: { tenantId: { in: tenants } } });
    await prisma.organizationMembership.deleteMany({ where: { tenantId: { in: tenants } } });
    await prisma.organization.deleteMany({ where: { id: { in: tenants } } });
  }
  orgIds.clear();
  for (const userId of userIds) {
    await prisma.user.deleteMany({ where: { id: userId } });
  }
  userIds.clear();
});

test("PrismaPlacementService enforces end-to-end PostgreSQL lifecycle, round validation, privacy, and tenant isolation", async () => {
  const jobs = new PrismaJobsService(prisma);
  const placements = new PrismaPlacementService(prisma, jobs);
  const runId = randomUUID().slice(0, 8);

  async function makeUser(label: string) {
    const u = await prisma.user.create({
      data: { emailNormalized: `placement-${label}-${runId}@example.test`, displayName: label, status: "active" },
    });
    userIds.add(u.id);
    return u;
  }

  async function makeOrg(ownerId: string, kind: "company" | "institution", label: string, role: "RECRUITER" | "PLACEMENT_COORDINATOR") {
    const org = await prisma.organization.create({
      data: {
        name: `${label} ${runId}`,
        slug: `${label.toLowerCase()}-${runId}`,
        kind,
        status: "active",
        createdBy: ownerId,
        memberships: { create: { userId: ownerId, status: "active", roleBindings: { create: [{ role }] } } },
      },
    });
    orgIds.add(org.id);
    return org;
  }

  const companyOwner = await makeUser("company-owner");
  const coordA = await makeUser("coord-a");
  const coordB = await makeUser("coord-b");
  const instructorA = await makeUser("instructor-a");
  const eligibleStudent = await makeUser("student-eligible");
  const ineligibleStudent = await makeUser("student-ineligible");

  const companyOrg = await makeOrg(companyOwner.id, "company", "PartnerCo", "RECRUITER");
  const instA = await makeOrg(coordA.id, "institution", "InstA", "PLACEMENT_COORDINATOR");
  const instB = await makeOrg(coordB.id, "institution", "InstB", "PLACEMENT_COORDINATOR");

  const companyProfile = await prisma.jobCompanyProfile.create({
    data: { organizationId: companyOrg.id, displayName: `PartnerCo ${runId}`, industry: "Software", public: true },
  });

  for (const [userId, role] of [
    [instructorA.id, "INSTRUCTOR"],
    [eligibleStudent.id, "STUDENT"],
    [ineligibleStudent.id, "STUDENT"],
  ] as const) {
    await prisma.organizationMembership.create({
      data: { tenantId: instA.id, userId, status: "active", roleBindings: { create: [{ role }] } },
    });
  }

  // 1. Company linking & cross-org isolation
  const linkA = await placements.createCompany(coordA.id, instA.id, {
    companyName: `PartnerCo ${runId}`,
    industry: "Software",
    website: "https://partner.example.test",
    address: "Bengaluru",
    description: "Public partner description",
    contactName: "Priya HR",
    contactEmail: "priya@partner.test",
    contactPhone: "9999999999",
    internalNotes: "InstA private HR note",
  });
  const linkB = await placements.createCompany(coordB.id, instB.id, {
    companyName: `PartnerCo ${runId}`,
    contactName: "Other HR",
    internalNotes: "InstB private note",
  });
  assert.equal(linkA.companyProfileId, null);
  assert.equal(linkA.tenantId, instA.id);
  const updatedCompany = await placements.updateCompanyLink(coordA.id, instA.id, linkA.id, { industry: "Software and AI", website: "" });
  assert.equal(updatedCompany.industry, "Software and AI");
  assert.equal(updatedCompany.website, null);
  const persistedCompany = await prisma.placementCompanyLink.findFirstOrThrow({ where: { id: linkA.id, tenantId: instA.id } });
  assert.equal(persistedCompany.contactEmail, "priya@partner.test");
  assert.equal(persistedCompany.internalNotes, "InstA private HR note");
  assert.equal((await placements.companies(coordA.id, instA.id, `PartnerCo ${runId}`)).length, 1);
  await assert.rejects(
    () => placements.createCompany(coordA.id, instA.id, { companyName: `partnerco ${runId}` }),
    (err: unknown) => err instanceof PrismaJobsError && err.status === 409,
  );
  await assert.rejects(
    () => placements.companies(coordA.id, instB.id),
    (err: unknown) => err instanceof PrismaJobsError && err.status === 404,
  );
  await assert.rejects(
    () => placements.updateCompanyLink(coordA.id, instA.id, linkB.id, { internalNotes: "Cross-org hijack" }),
    (err: unknown) => err instanceof PrismaJobsError && err.status === 404,
  );
  await assert.rejects(
    () => placements.companies(instructorA.id, instA.id),
    (err: unknown) => err instanceof PrismaJobsError && err.status === 403,
  );

  // 2. Create & publish two vacancies (main + secondary for wrong-vacancy test)
  const vacancyBase = {
    description: "Graduate software role",
    responsibilities: [],
    qualifications: [],
    preferredQualifications: [],
    skills: ["TypeScript"],
    employmentType: "full_time" as const,
    opportunityType: "JOB" as const,
    educationRequirements: [],
    location: "Bengaluru",
    locations: [],
    workMode: "hybrid" as const,
    openings: 2,
    benefits: [],
    applicationInstructions: "",
    applicationQuestions: [],
  };
  const vacMain = await placements.createVacancy(
    coordA.id,
    instA.id,
    {
      ...vacancyBase,
      title: `Graduate SDE ${runId}`,
      companyLinkId: linkA.id,
      eligibility: {
        minimumCgpa: 7.5,
        maximumBacklogs: 0,
        graduationYear: 2026,
        eligibleCourseIds: [],
        eligibleBatchIds: [],
        requiredSkills: ["TypeScript"],
        minimumExperienceYears: 0,
      },
    },
    `req-vac-main-${runId}`,
  );
  assert.equal(vacMain.placementCompanyId, linkA.id);
  assert.equal((await prisma.jobListing.findFirstOrThrow({ where: { id: vacMain.id, organizationId: instA.id } })).placementCompanyId, linkA.id);
  const vacOther = await placements.createVacancy(
    coordA.id,
    instA.id,
    {
      ...vacancyBase,
      title: `QA Analyst ${runId}`,
      companyLinkId: linkA.id,
      eligibility: {
        minimumCgpa: 6.0,
        maximumBacklogs: 1,
        graduationYear: 2026,
        eligibleCourseIds: [],
        eligibleBatchIds: [],
        requiredSkills: [],
        minimumExperienceYears: 0,
      },
    },
    `req-vac-other-${runId}`,
  );
  await placements.vacancyAction(coordA.id, instA.id, vacMain.id, "publish");
  await placements.vacancyAction(coordA.id, instA.id, vacOther.id, "publish");

  // 3. Create placement drives with rounds
  const driveMain = await placements.createDrive(
    coordA.id,
    instA.id,
    {
      companyLinkId: linkA.id,
      name: `Campus Drive ${runId}`,
      vacancyIds: [vacMain.id],
      rounds: [{ name: "Technical Round 1", type: "TECHNICAL" }],
    },
    `req-drive-main-${runId}`,
  );
  assert.equal(driveMain.companyLinkId, linkA.id);
  assert.equal((await prisma.placementDrive.findFirstOrThrow({ where: { id: driveMain.id, tenantId: instA.id } })).companyLinkId, linkA.id);
  const driveOther = await placements.createDrive(
    coordA.id,
    instA.id,
    {
      companyLinkId: linkA.id,
      name: `Other Drive ${runId}`,
      vacancyIds: [vacOther.id],
      rounds: [{ name: "QA Screening", type: "SCREENING" }],
    },
    `req-drive-other-${runId}`,
  );
  const driveB = await placements.createDrive(
    coordB.id,
    instB.id,
    {
      companyLinkId: linkB.id,
      name: `InstB Drive ${runId}`,
      rounds: [{ name: "InstB Round", type: "HR" }],
    },
    `req-drive-b-${runId}`,
  );

  // 4. Student academic profiles & eligibility checks
  await placements.saveAcademicProfile(eligibleStudent.id, instA.id, {
    graduationYear: 2026,
    percentage: 86,
    cgpa: 8.6,
    activeBacklogs: 0,
    skills: ["TypeScript", "SQL"],
    experienceYears: 0,
  });
  await placements.saveAcademicProfile(ineligibleStudent.id, instA.id, {
    graduationYear: 2025,
    percentage: 65,
    cgpa: 6.5,
    activeBacklogs: 2,
    skills: [],
    experienceYears: 0,
  });

  const s1Opps = await placements.studentOpportunities(eligibleStudent.id, instA.id);
  const s1Main = s1Opps.find((o) => o.id === vacMain.id)!;
  assert.equal(s1Main.eligible, true);
  assert.deepEqual(s1Main.eligibilityReasons, []);
  assert.equal(s1Main.company?.displayName, `PartnerCo ${runId}`);
  assert.equal(s1Main.company?.website, null);
  assert.equal("contactEmail" in (s1Main.company ?? {}), false);
  assert.equal("contactPhone" in (s1Main.company ?? {}), false);
  assert.equal("internalNotes" in (s1Main.company ?? {}), false);

  const s2Opps = await placements.studentOpportunities(ineligibleStudent.id, instA.id);
  const s2Main = s2Opps.find((o) => o.id === vacMain.id)!;
  assert.equal(s2Main.eligible, false);
  assert.ok(s2Main.eligibilityReasons.length >= 3);
  assert.equal(s2Main.company, null);

  // 5. Application creation & ineligible rejection
  const application = await jobs.applyToListing(
    eligibleStudent.id,
    vacMain.id,
    { coverLetter: "Excited to apply", answers: [] },
    `req-apply-${runId}`,
  );
  await assert.rejects(
    () => jobs.applyToListing(ineligibleStudent.id, vacMain.id, { coverLetter: "", answers: [] }, `req-apply-bad-${runId}`),
    (err: unknown) => err instanceof PrismaJobsError,
  );

  // Transition SUBMITTED -> UNDER_REVIEW -> SHORTLISTED before scheduling interviews
  const currentApp = await prisma.jobApplication.findUniqueOrThrow({ where: { id: application.id }, select: { version: true } });
  const reviewed = await placements.updateApplicationStatus(
    coordA.id,
    instA.id,
    application.id,
    { status: "UNDER_REVIEW", version: currentApp.version },
    `req-review-${runId}`,
  );
  await placements.updateApplicationStatus(
    coordA.id,
    instA.id,
    application.id,
    { status: "SHORTLISTED", version: reviewed.version },
    `req-shortlist-${runId}`,
  );

  // 6. Interview scheduling with strict round/drive/vacancy/org validation
  const baseInterview = {
    title: "Technical Interview",
    type: "online" as const,
    startsAt: new Date(Date.now() + 86_400_000).toISOString(),
    durationMinutes: 45,
    timezone: "Asia/Kolkata",
  };
  await assert.rejects(
    () => placements.scheduleInterview(coordA.id, instA.id, application.id, { ...baseInterview, placementRoundId: driveB.rounds[0]!.id }, `req-i-org-${runId}`),
    (err: unknown) => err instanceof PrismaJobsError && err.status === 404,
  );
  await assert.rejects(
    () => placements.scheduleInterview(coordA.id, instA.id, application.id, { ...baseInterview, placementRoundId: driveOther.rounds[0]!.id }, `req-i-vac-${runId}`),
    (err: unknown) => err instanceof PrismaJobsError && err.status === 404,
  );

  const interview = await placements.scheduleInterview(
    coordA.id,
    instA.id,
    application.id,
    { ...baseInterview, placementRoundId: driveMain.rounds[0]!.id },
    `req-i-ok-${runId}`,
  );
  await placements.updateInterview(
    coordA.id,
    instA.id,
    interview.id,
    { internalFeedback: "TOP_SECRET_PANEL_NOTE", candidateFeedback: "Good problem solving" },
    `req-i-upd-${runId}`,
  );

  // Student view must never expose internalFeedback
  const s1Apps = await placements.studentApplications(eligibleStudent.id, instA.id);
  assert.equal(s1Apps.length, 1);
  assert.equal("internalFeedback" in s1Apps[0]!.interviews[0]!, false);
  assert.equal(s1Apps[0]!.interviews[0]!.candidateFeedback, "Good problem solving");

  // 7. Outcome recording & report aggregation
  await placements.recordOutcome(coordA.id, instA.id, application.id, {
    status: "PLACED",
    annualPackagePaise: 120000000,
    internalNotes: "Internal offer memo",
    studentVisible: true,
  });
  const report = await placements.report(coordA.id, instA.id);
  assert.equal(report.companies, 1);
  assert.equal(report.placed, 1);
  assert.equal(report.totalStudents, 2);
  assert.equal(report.placementRate, 50);
  assert.equal(report.packageStats.offersWithPackage, 1);
  assert.equal(report.packageStats.avgPaise, 120000000);
});
