import assert from "node:assert/strict";
import test from "node:test";
import type { PrismaClient } from "@prisma/client";
import { PrismaJobsError, PrismaJobsService } from "../src/services/prisma-jobs.service.js";

const ORG_1 = "656565656565656565656501";
const ORG_2 = "656565656565656565656502";
const COORDINATOR_ID = "656565656565656565656511";
const CANDIDATE_ID = "656565656565656565656512";
const OTHER_CANDIDATE_ID = "656565656565656565656513";
const MODERATOR_ID = "656565656565656565656514";
const LISTING_PUB = "656565656565656565656521";
const LISTING_DRAFT = "656565656565656565656522";
const LISTING_PENDING = "656565656565656565656523";
const APP_1 = "656565656565656565656531";

function createFakeJobsPrisma() {
  const state = {
    organizationKind: "institution" as "institution" | "company",
    listings: [
      {
        id: LISTING_PUB,
        organizationId: ORG_1,
        createdBy: COORDINATOR_ID,
        updatedBy: COORDINATOR_ID,
        title: "Backend Engineer",
        description: "Node + PostgreSQL",
        status: "PUBLISHED",
        mutationVersion: 1,
        applicationDeadline: null as Date | null,
        createdAt: new Date(1000),
        updatedAt: new Date(1000),
        applicationQuestions: [] as Array<{ id: string; questionKey: string; required: boolean }>,
      },
      {
        id: LISTING_DRAFT,
        organizationId: ORG_1,
        createdBy: COORDINATOR_ID,
        updatedBy: COORDINATOR_ID,
        title: "Draft Role",
        description: "Hidden",
        status: "DRAFT",
        mutationVersion: 0,
        applicationDeadline: null as Date | null,
        createdAt: new Date(2000),
        updatedAt: new Date(2000),
        applicationQuestions: [],
      },
      {
        id: LISTING_PENDING,
        organizationId: ORG_1,
        createdBy: COORDINATOR_ID,
        updatedBy: COORDINATOR_ID,
        title: "Pending Role",
        description: "Needs moderation",
        status: "PENDING_REVIEW",
        mutationVersion: 0,
        applicationDeadline: null as Date | null,
        createdAt: new Date(3000),
        updatedAt: new Date(3000),
        applicationQuestions: [],
      },
    ],
    applications: [] as Array<{
      id: string;
      listingId: string;
      organizationId: string;
      candidateId: string;
      coverLetter: string;
      status: string;
      version: number;
      createdAt: Date;
    }>,
    savedJobs: new Set<string>(),
    auditActions: [] as string[],
    moderatorHasGrant: true,
    rolesByOrgUser: new Map<string, string[]>([
      [`${ORG_1}:${COORDINATOR_ID}`, ["PLACEMENT_COORDINATOR"]],
      [`${ORG_1}:${OTHER_CANDIDATE_ID}`, ["STUDENT"]],
    ]),
  };

  const fakePrisma = {
    $transaction: async (fn: (tx: unknown) => Promise<unknown>) => fn(fakePrisma),
    organization: {
      findFirst: async (args: { where: { id: string } }) =>
        args.where.id === ORG_1 ? { id: ORG_1, name: "Acme Institute", kind: state.organizationKind } : null,
      findMany: async () => [{ id: ORG_1, name: "Acme Institute", kind: state.organizationKind }],
    },
    organizationMembership: {
      findFirst: async (args: { where: { tenantId: string; userId: string } }) => {
        const roles = state.rolesByOrgUser.get(`${args.where.tenantId}:${args.where.userId}`);
        if (!roles) return null;
        return { id: "mem-1", roleBindings: roles.map((role) => ({ role })) };
      },
    },
    platformGrant: {
      findFirst: async (args: { where: { userId: string } }) =>
        state.moderatorHasGrant && args.where.userId === MODERATOR_ID ? { id: "grant-1" } : null,
    },
    jobCompanyProfile: {
      findFirst: async () => ({
        organizationId: ORG_1,
        displayName: "Acme Corp",
        description: "EdTech",
        industry: "Software",
        website: "https://acme.example",
        headquarters: "Bengaluru",
      }),
      findMany: async () => [
        { organizationId: ORG_1, displayName: "Acme Corp", industry: "Software", website: "https://acme.example" },
      ],
    },
    jobListing: {
      findFirst: async (args: { where: { id?: string; organizationId?: string; status?: string | { in?: string[] } } }) =>
        state.listings.find((l) => {
          if (args.where.id && l.id !== args.where.id) return false;
          if (args.where.organizationId && l.organizationId !== args.where.organizationId) return false;
          if (typeof args.where.status === "string" && l.status !== args.where.status) return false;
          return true;
        }) ?? null,
      findUnique: async (args: { where: { id: string } }) =>
        state.listings.find((l) => l.id === args.where.id) ?? null,
      findMany: async (args: { where: { status?: string } }) =>
        state.listings.filter((l) => !args.where.status || l.status === args.where.status),
      count: async (args: { where: { status?: string } }) =>
        state.listings.filter((l) => !args.where.status || l.status === args.where.status).length,
      create: async (args: { data: Record<string, unknown> }) => {
        const row = {
          id: "656565656565656565656529",
          organizationId: String(args.data.organizationId),
          createdBy: String(args.data.createdBy),
          updatedBy: String(args.data.updatedBy),
          title: String(args.data.title),
          description: String(args.data.description),
          status: String(args.data.status ?? "DRAFT"),
          mutationVersion: 0,
          applicationDeadline: null,
          createdAt: new Date(),
          updatedAt: new Date(),
          applicationQuestions: [],
        };
        state.listings.push(row);
        return row;
      },
      updateMany: async (args: {
        where: { id: string; status?: string; mutationVersion?: number };
        data: { status?: string; moderationReason?: string };
      }) => {
        const row = state.listings.find(
          (l) =>
            l.id === args.where.id &&
            (!args.where.status || l.status === args.where.status) &&
            (args.where.mutationVersion === undefined || l.mutationVersion === args.where.mutationVersion),
        );
        if (!row) return { count: 0 };
        if (args.data.status) row.status = args.data.status;
        row.mutationVersion += 1;
        return { count: 1 };
      },
    },
    savedJob: {
      upsert: async (args: { where: { userId_listingId: { userId: string; listingId: string } } }) => {
        state.savedJobs.add(`${args.where.userId_listingId.userId}:${args.where.userId_listingId.listingId}`);
        return {};
      },
    },
    jobApplication: {
      findUnique: async (args: { where: { id?: string; listingId_candidateId?: { listingId: string; candidateId: string } } }) => {
        if (args.where.id) return state.applications.find((a) => a.id === args.where.id) ?? null;
        if (args.where.listingId_candidateId) {
          return (
            state.applications.find(
              (a) =>
                a.listingId === args.where.listingId_candidateId!.listingId &&
                a.candidateId === args.where.listingId_candidateId!.candidateId,
            ) ?? null
          );
        }
        return null;
      },
      findFirst: async (args: { where: { id?: string; candidateId?: string; organizationId?: string } }) =>
        state.applications.find(
          (a) =>
            (!args.where.id || a.id === args.where.id) &&
            (!args.where.candidateId || a.candidateId === args.where.candidateId) &&
            (!args.where.organizationId || a.organizationId === args.where.organizationId),
        ) ?? null,
      findMany: async (args: { where: { listingId?: string; organizationId?: string } }) =>
        state.applications.filter(
          (a) =>
            (!args.where.listingId || a.listingId === args.where.listingId) &&
            (!args.where.organizationId || a.organizationId === args.where.organizationId),
        ),
      create: async (args: { data: { listingId: string; organizationId: string; candidateId: string; coverLetter: string; status: string } }) => {
        const row = {
          id: APP_1,
          listingId: args.data.listingId,
          organizationId: args.data.organizationId,
          candidateId: args.data.candidateId,
          coverLetter: args.data.coverLetter,
          status: args.data.status,
          version: 0,
          createdAt: new Date(),
        };
        state.applications.push(row);
        return row;
      },
      updateMany: async (args: { where: { id: string; version: number; status: string }; data: { status: string } }) => {
        const row = state.applications.find(
          (a) => a.id === args.where.id && a.version === args.where.version && a.status === args.where.status,
        );
        if (!row) return { count: 0 };
        row.status = args.data.status;
        row.version += 1;
        return { count: 1 };
      },
    },
    jobApplicationEvent: {
      create: async () => ({}),
      findMany: async () => [{ kind: "submitted", fromStatus: null, toStatus: "SUBMITTED", createdAt: new Date(), note: null }],
    },
    user: {
      findMany: async () => [{ id: CANDIDATE_ID, displayName: "Jane Candidate" }],
    },
    socialProfile: {
      findMany: async () => [],
    },
    socialNotificationPreference: {
      findUnique: async () => ({ jobs: true }),
    },
    socialNotification: {
      upsert: async () => ({}),
    },
    auditEvent: {
      create: async (args: { data: { action: string } }) => {
        state.auditActions.push(args.data.action);
        return {};
      },
    },
  };

  return { prisma: fakePrisma as unknown as PrismaClient, state };
}

test("PrismaJobsService enforces public listing visibility and organization permission checks (mocked PrismaClient)", async () => {
  const { prisma, state } = createFakeJobsPrisma();
  const service = new PrismaJobsService(prisma);

  const pub = await service.getPublishedListing(LISTING_PUB);
  assert.equal(pub.title, "Backend Engineer");

  // Draft listing must not be visible publicly
  await assert.rejects(
    () => service.getPublishedListing(LISTING_DRAFT),
    (err: unknown) => err instanceof PrismaJobsError && err.status === 404,
  );

  // Student member lacks jobs.manage permission
  await assert.rejects(
    () =>
      service.createListing(
        OTHER_CANDIDATE_ID,
        ORG_1,
        {
          title: "Unauthorized",
          description: "No",
          employmentType: "full_time",
          opportunityType: "JOB",
          workMode: "remote",
        },
        "req-1",
      ),
    (err: unknown) => err instanceof PrismaJobsError && err.status === 403 && err.code === "FORBIDDEN",
  );

  // Non-member or wrong org returns 404
  await assert.rejects(
    () =>
      service.createListing(
        COORDINATOR_ID,
        ORG_2,
        {
          title: "Cross-org",
          description: "No",
          employmentType: "full_time",
          opportunityType: "JOB",
          workMode: "remote",
        },
        "req-2",
      ),
    (err: unknown) => err instanceof PrismaJobsError && err.status === 404,
  );

  // Authorized institute Placement Coordinator creates a draft listing + audit event
  const created = await service.createListing(
    COORDINATOR_ID,
    ORG_1,
    {
      title: "Frontend Engineer",
      description: "React + TS",
      employmentType: "full_time",
      opportunityType: "JOB",
      workMode: "remote",
    },
    "req-3",
  );
  assert.equal(created.status, "DRAFT");
  assert.ok(state.auditActions.includes("jobs.listing.created"));
});

test("PrismaJobsService enforces application uniqueness, candidate ownership, coordinator access, and state transitions (mocked PrismaClient)", async () => {
  const { prisma, state } = createFakeJobsPrisma();
  const service = new PrismaJobsService(prisma);

  // Own-organization member cannot apply
  await assert.rejects(
    () => service.applyToListing(OTHER_CANDIDATE_ID, LISTING_PUB, { coverLetter: "Hi" }, "req-4"),
    (err: unknown) => err instanceof PrismaJobsError && err.status === 403 && err.code === "OWN_ORGANIZATION_APPLICATION",
  );

  // Candidate submits application
  const app = await service.applyToListing(CANDIDATE_ID, LISTING_PUB, { coverLetter: "Excited to apply" }, "req-5");
  assert.equal(app.status, "SUBMITTED");
  assert.ok(state.auditActions.includes("jobs.application.submitted"));

  // Duplicate application rejected
  await assert.rejects(
    () => service.applyToListing(CANDIDATE_ID, LISTING_PUB, { coverLetter: "Again" }, "req-6"),
    (err: unknown) => err instanceof PrismaJobsError && err.status === 409 && err.code === "ALREADY_APPLIED",
  );

  // Candidate ownership: other candidate cannot read events
  await assert.rejects(
    () => service.getApplicationEvents(OTHER_CANDIDATE_ID, APP_1),
    (err: unknown) => err instanceof PrismaJobsError && err.status === 404,
  );
  const events = await service.getApplicationEvents(CANDIDATE_ID, APP_1);
  assert.equal(events.length, 1);

  // Placement Coordinator lists institute-managed applications
  const managed = await service.listListingApplications(COORDINATOR_ID, ORG_1, LISTING_PUB);
  assert.equal(managed.length, 1);

  // Invalid state transition rejected (SUBMITTED -> HIRED)
  await assert.rejects(
    () => service.updateApplicationStatus(COORDINATOR_ID, ORG_1, APP_1, { status: "HIRED", version: 0 }, "req-7"),
    (err: unknown) => err instanceof PrismaJobsError && err.status === 409 && err.code === "INVALID_APPLICATION_TRANSITION",
  );

  // Valid transition SUBMITTED -> UNDER_REVIEW increments version & records audit event
  const updated = await service.updateApplicationStatus(
    COORDINATOR_ID,
    ORG_1,
    APP_1,
    { status: "UNDER_REVIEW", version: 0 },
    "req-8",
  );
  assert.equal(updated.status, "UNDER_REVIEW");
  assert.equal(updated.version, 1);
  assert.ok(state.auditActions.includes("jobs.application.status_changed"));
});

test("legacy company Recruiter membership cannot manage company job listings", async () => {
  const { prisma, state } = createFakeJobsPrisma();
  state.organizationKind = "company";
  state.rolesByOrgUser.set(`${ORG_1}:${COORDINATOR_ID}`, ["RECRUITER"]);
  const service = new PrismaJobsService(prisma);
  await assert.rejects(
    service.createListing(COORDINATOR_ID, ORG_1, {
      title: "Legacy company role", description: "No active recruiter management", employmentType: "full_time", opportunityType: "JOB", workMode: "remote",
    }, "req-legacy-company"),
    (error: unknown) => error instanceof PrismaJobsError && error.status === 404 && error.code === "NOT_FOUND",
  );
  assert.equal(state.listings.length, 3);
});

test("PrismaJobsService enforces saved-job uniqueness and platform moderation authorization (mocked PrismaClient)", async () => {
  const { prisma, state } = createFakeJobsPrisma();
  const service = new PrismaJobsService(prisma);

  await service.saveListing(CANDIDATE_ID, LISTING_PUB);
  await service.saveListing(CANDIDATE_ID, LISTING_PUB);
  assert.equal(state.savedJobs.size, 1);

  // Without active PlatformGrant, moderation is rejected
  state.moderatorHasGrant = false;
  await assert.rejects(
    () => service.moderateListing(MODERATOR_ID, LISTING_PENDING, "approve", "Looks good", "req-9"),
    (err: unknown) => err instanceof PrismaJobsError && err.status === 403 && err.code === "FORBIDDEN",
  );

  // With active PlatformGrant, listing is published & audited
  state.moderatorHasGrant = true;
  const moderated = await service.moderateListing(MODERATOR_ID, LISTING_PENDING, "approve", "Approved", "req-10");
  assert.equal(moderated.status, "PUBLISHED");
  assert.ok(state.auditActions.includes("jobs.listing.approved"));
});
