import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, afterEach, test } from "node:test";
import { createPostgresTestPrisma } from "./postgres-test-helper.js";
import { PrismaJobsError, PrismaJobsService } from "../../src/services/prisma-jobs.service.js";

const prisma = createPostgresTestPrisma("PG_COURSE_TEST_URL");
const runId = randomUUID();
const userIds = new Set<string>();
const organizationIds = new Set<string>();

after(async () => prisma.$disconnect());

afterEach(async () => {
  if (userIds.size) await prisma.socialNotification.deleteMany({ where: { OR: [{ userId: { in: [...userIds] } }, { actorId: { in: [...userIds] } }] } });
  for (const organizationId of organizationIds) {
    await prisma.jobInterviewInterviewer.deleteMany({ where: { interview: { organizationId } } });
    await prisma.jobInterview.deleteMany({ where: { organizationId } });
    await prisma.jobApplicationNote.deleteMany({ where: { organizationId } });
    await prisma.jobApplicationEvent.deleteMany({ where: { organizationId } });
    await prisma.jobApplicationAnswer.deleteMany({ where: { application: { organizationId } } });
    await prisma.jobApplication.deleteMany({ where: { organizationId } });
    await prisma.jobListing.deleteMany({ where: { organizationId } });
    await prisma.jobCompanyProfile.deleteMany({ where: { organizationId } });
    await prisma.auditEvent.deleteMany({ where: { tenantId: organizationId } });
    await prisma.organizationMembership.deleteMany({ where: { tenantId: organizationId } });
    await prisma.organization.deleteMany({ where: { id: organizationId } });
  }
  organizationIds.clear();
  for (const userId of userIds) {
    await prisma.user.deleteMany({ where: { id: userId } });
  }
  userIds.clear();
});

test("two-institute application and interview access is scoped to the owning organization", async () => {
  const jobs = new PrismaJobsService(prisma);
  const runId = randomUUID();
  async function user(label: string) {
    const created = await prisma.user.create({ data: { emailNormalized: `${label}-${runId}@example.test`, displayName: label, status: "active" } });
    userIds.add(created.id);
    return created;
  }
  async function institute(ownerId: string, name: string) {
    const created = await prisma.organization.create({
      data: {
        name: `${name} ${runId}`,
        slug: `${name.toLowerCase()}-${runId}`,
        kind: "institution",
        status: "active",
        createdBy: ownerId,
        memberships: { create: { userId: ownerId, status: "active", roleBindings: { create: [{ role: "PLACEMENT_COORDINATOR" }] } } },
      },
    });
    organizationIds.add(created.id);
    return created;
  }

  const ownerA = await user("CompanyAOwner");
  const ownerB = await user("CompanyBOwner");
  const candidate = await user("Candidate");
  const outsider = await user("OtherCandidate");
  const orgA = await institute(ownerA.id, "institute-a");
  const orgB = await institute(ownerB.id, "institute-b");
  const listing = await jobs.createListing(ownerA.id, orgA.id, {
    title: "Private pipeline role", description: "Integration fixture", employmentType: "full_time", opportunityType: "JOB", workMode: "remote",
  }, `req-${runId}`);
  await prisma.jobListing.update({ where: { id: listing.id }, data: { status: "PUBLISHED", publishedAt: new Date() } });
  const application = await jobs.applyToListing(candidate.id, listing.id, { coverLetter: "Interested" }, `req-${runId}`);

  await assert.rejects(jobs.listListingApplications(ownerB.id, orgB.id, listing.id), (error: unknown) => error instanceof PrismaJobsError && error.status === 404);
  await assert.rejects(jobs.updateApplicationStatus(ownerB.id, orgB.id, application.id, { status: "UNDER_REVIEW", version: application.version }, `req-${runId}`), (error: unknown) => error instanceof PrismaJobsError && error.status === 404);
  await assert.rejects(jobs.listApplicationNotes(ownerB.id, orgB.id, application.id), (error: unknown) => error instanceof PrismaJobsError && error.status === 404);
  await assert.rejects(jobs.addApplicationNote(ownerB.id, orgB.id, application.id, "cross-tenant note", `req-${runId}`), (error: unknown) => error instanceof PrismaJobsError && error.status === 404);
  await assert.rejects(jobs.getApplicationEvents(outsider.id, application.id), (error: unknown) => error instanceof PrismaJobsError && error.status === 404);

  const underReview = await jobs.updateApplicationStatus(ownerA.id, orgA.id, application.id, { status: "UNDER_REVIEW", version: application.version }, `req-${runId}`);
  const shortlisted = await jobs.updateApplicationStatus(ownerA.id, orgA.id, application.id, { status: "SHORTLISTED", version: underReview.version }, `req-${runId}`);
  const interview = await jobs.createInterview(ownerA.id, orgA.id, application.id, {
    title: "First interview", type: "online", startsAt: new Date(Date.now() + 86_400_000), durationMinutes: 30, timezone: "UTC",
  }, `req-${runId}`);
  assert.equal(interview.applicationId, application.id);
  assert.equal((await jobs.listListingApplications(ownerA.id, orgA.id, listing.id)).length, 1);
  assert.equal((await jobs.recruiterInterviews(ownerB.id, orgB.id)).length, 0);
  await assert.rejects(jobs.updateInterview(ownerB.id, orgB.id, interview.id, { internalFeedback: "cross-tenant" }, `req-${runId}`), (error: unknown) => error instanceof PrismaJobsError && error.status === 404);
  await assert.rejects(jobs.createInterview(ownerB.id, orgB.id, application.id, {
    title: "Invalid cross tenant", type: "online", startsAt: new Date(Date.now() + 86_400_000), durationMinutes: 30, timezone: "UTC",
  }, `req-${runId}`), (error: unknown) => error instanceof PrismaJobsError && error.status === 404);
  assert.equal(shortlisted.status, "SHORTLISTED");
});

test("immutable text-array join matches PostgreSQL array_to_string", async () => {
  const rows = await prisma.$queryRaw<Array<{
    case_name: string;
    actual: string | null;
    expected: string | null;
  }>>`
    SELECT
      cases.case_name,
      public.learnsphere_join_text_array(cases.input_values, cases.separator) AS actual,
      array_to_string(cases.input_values, cases.separator) AS expected
    FROM (VALUES
      ('null array', NULL::text[], ' '::text),
      ('empty array', ARRAY[]::text[], ' '::text),
      ('single element', ARRAY['one']::text[], ' '::text),
      ('multiple elements', ARRAY['one', 'two']::text[], ' '::text),
      ('all-null elements', ARRAY[NULL, NULL]::text[], ' '::text),
      ('leading null element', ARRAY[NULL, 'one']::text[], ' '::text),
      ('trailing null element', ARRAY['one', NULL]::text[], ' '::text),
      ('consecutive null elements', ARRAY['one', NULL, NULL, 'two']::text[], ' '::text),
      ('null elements', ARRAY['one', NULL, 'three']::text[], ' '::text),
      ('empty-string element', ARRAY['one', '', 'three']::text[], ' '::text),
      ('empty delimiter', ARRAY['one', 'two']::text[], ''::text),
      ('empty delimiter with null element', ARRAY['one', NULL, 'two']::text[], ''::text),
      ('non-default lower bound', '[0:2]={one,two,three}'::text[], ' / '::text),
      ('null delimiter', ARRAY['one', 'two']::text[], NULL::text)
    ) AS cases(case_name, input_values, separator)
    ORDER BY cases.case_name
  `;

  assert.equal(rows.length, 14);
  for (const row of rows) {
    assert.equal(row.actual, row.expected, row.case_name);
  }
});

test("job listing search index keeps its weighted GIN expression and published predicate", async () => {
  const indexes = await prisma.$queryRaw<Array<{
    access_method: string;
    is_valid: boolean;
    is_ready: boolean;
    definition: string;
    predicate: string;
  }>>`
    SELECT
      access_method.amname AS access_method,
      index_info.indisvalid AS is_valid,
      index_info.indisready AS is_ready,
      pg_get_indexdef(index_info.indexrelid) AS definition,
      pg_get_expr(index_info.indpred, index_info.indrelid) AS predicate
    FROM pg_index AS index_info
    JOIN pg_class AS index_class ON index_class.oid = index_info.indexrelid
    JOIN pg_class AS table_class ON table_class.oid = index_info.indrelid
    JOIN pg_namespace AS table_namespace ON table_namespace.oid = table_class.relnamespace
    JOIN pg_am AS access_method ON access_method.oid = index_class.relam
    WHERE table_namespace.nspname = current_schema()
      AND table_class.relname = 'joblistings'
      AND index_class.relname = 'joblistings_search_idx'
  `;
  const helpers = await prisma.$queryRaw<Array<{ volatility: string }>>`
    SELECT pg_proc.provolatile::text AS volatility
    FROM pg_proc
    WHERE pg_proc.oid = to_regprocedure('public.learnsphere_join_text_array(text[],text)')
  `;

  const index = indexes[0];
  const helper = helpers[0];
  assert.ok(index, "expected the migrated job search index");
  assert.ok(helper, "expected the immutable text-array helper");
  assert.equal(indexes.length, 1);
  assert.equal(helpers.length, 1);
  assert.equal(helper.volatility, "i");

  const definition = index.definition.toLowerCase();
  assert.equal(index.access_method, "gin");
  assert.equal(index.is_valid, true);
  assert.equal(index.is_ready, true);
  assert.ok(definition.includes("to_tsvector('simple'::regconfig"));
  assert.ok(definition.includes("setweight(") && definition.includes("'a'::\"char\""));
  assert.ok(definition.includes("'b'::\"char\""));
  assert.ok(definition.includes("'c'::\"char\""));
  assert.ok(definition.includes("title"));
  assert.ok(definition.includes("learnsphere_join_text_array(skills"));
  assert.ok(definition.includes("description"));
  assert.match(index.predicate.toLowerCase(), /status\s*=\s*'published'/);
});

test("job search ranks title, skill, and description matches and paginates filtered results", async () => {
  const { PrismaJobsService } = await import("../../src/services/prisma-jobs.service.js");
  const service = new PrismaJobsService(prisma);
  const user = await prisma.user.create({
    data: {
      emailNormalized: `job-search-${runId}@example.test`,
      displayName: "Search Test",
      status: "active",
    },
  });
  userIds.add(user.id);
  const organization = await prisma.organization.create({
    data: {
      name: `Job Search ${runId}`,
      slug: `job-search-${runId}`,
      kind: "company",
      status: "active",
      createdBy: user.id,
    },
  });
  organizationIds.add(organization.id);
  await prisma.jobCompanyProfile.create({
    data: { organizationId: organization.id, displayName: `Search Company ${runId}` },
  });

  const titleMatch = await prisma.jobListing.create({
    data: {
      organizationId: organization.id,
      createdBy: user.id,
      updatedBy: user.id,
      title: "PostgreSQL engineer",
      description: "Build reliable services",
      skills: ["database"],
      employmentType: "full_time",
      opportunityType: "JOB",
      workMode: "remote",
      status: "PUBLISHED",
    },
  });
  const skillMatch = await prisma.jobListing.create({
    data: {
      organizationId: organization.id,
      createdBy: user.id,
      updatedBy: user.id,
      title: "Database engineer",
      description: "Build reliable services",
      skills: ["postgresql"],
      employmentType: "full_time",
      opportunityType: "JOB",
      workMode: "remote",
      status: "PUBLISHED",
    },
  });
  const descriptionMatch = await prisma.jobListing.create({
    data: {
      organizationId: organization.id,
      createdBy: user.id,
      updatedBy: user.id,
      title: "Database engineer",
      description: "Work with PostgreSQL",
      skills: ["database"],
      employmentType: "full_time",
      opportunityType: "JOB",
      workMode: "remote",
      status: "PUBLISHED",
    },
  });
  await prisma.jobListing.create({
    data: {
      organizationId: organization.id,
      createdBy: user.id,
      updatedBy: user.id,
      title: "Frontend engineer",
      description: "Build browser applications",
      skills: ["typescript"],
      employmentType: "full_time",
      opportunityType: "JOB",
      workMode: "remote",
      status: "PUBLISHED",
    },
  });

  const firstPage = await service.listListings({ q: "postgresql", limit: 1 });
  assert.equal(firstPage.count, 3);
  assert.equal(firstPage.items[0]?.id, titleMatch.id);
  assert.equal(firstPage.hasMore, true);
  assert.ok(firstPage.nextCursor);

  const secondPage = await service.listListings({ q: "postgresql", limit: 1, cursor: firstPage.nextCursor! });
  assert.equal(secondPage.items[0]?.id, skillMatch.id);
  assert.equal(secondPage.hasMore, true);

  const thirdPage = await service.listListings({ q: "postgresql", limit: 1, cursor: secondPage.nextCursor! });
  assert.equal(thirdPage.items[0]?.id, descriptionMatch.id);
  assert.equal(thirdPage.hasMore, false);

  const filtered = await service.listListings({ q: "postgresql", skill: "postgresql" });
  assert.deepEqual(filtered.items.map((item) => item.id), [skillMatch.id]);
  assert.equal(filtered.count, 1);
});
