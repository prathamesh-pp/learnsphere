import assert from "node:assert/strict";
import { once } from "node:events";
import test from "node:test";
import type { Server } from "node:http";
import { createApp } from "../src/app.js";
import { loadConfig } from "../src/config/env.js";
import type { PrismaJobsService } from "../src/services/prisma-jobs.service.js";

const config = loadConfig({
  NODE_ENV: "test",
  DATABASE_URL: "postgresql://test:test@127.0.0.1:5432/lms_platform_test",
  WEB_ORIGIN: "http://localhost:5173",
  MFA_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString("base64url"),
});

const listingId = "a".repeat(24);
const organizationId = "b".repeat(24);
const listing = {
  id: listingId,
  organizationId,
  createdBy: "c".repeat(24),
  updatedBy: "d".repeat(24),
  title: "Platform Engineer",
  description: "Build and maintain learning services.",
  responsibilities: [],
  qualifications: [],
  preferredQualifications: [],
  skills: ["TypeScript"],
  employmentType: "full_time",
  opportunityType: "JOB",
  experienceMinimum: 2,
  experienceMaximum: 5,
  educationRequirements: [],
  location: "Remote",
  locations: [],
  workMode: "remote",
  openings: 1,
  benefits: [],
  applicationInstructions: "",
  applicationQuestions: [],
  status: "PUBLISHED",
  moderationReason: "Internal reviewer note",
  mutationVersion: 4,
  publishedAt: new Date("2025-01-01T00:00:00.000Z"),
  createdAt: new Date("2025-01-01T00:00:00.000Z"),
  updatedAt: new Date("2025-01-01T00:00:00.000Z"),
};

test("published job search and detail endpoints are public while saved jobs remain authenticated", async () => {
  const publicListing = {
    _id: listingId, title: listing.title, description: listing.description,
    skills: listing.skills, status: listing.status, createdAt: listing.createdAt,
    updatedAt: listing.updatedAt, applicationQuestions: [],
    company: { name: "LearnSphere", industry: "", website: null },
  };
  const jobsService = {
    listListings: async () => ({ items: [publicListing], count: 1, hasMore: false, nextCursor: null }),
    getPublishedListing: async () => ({ ...publicListing, company: { name: "LearnSphere", description: "", industry: "", website: null, headquarters: "" } }),
  } as unknown as PrismaJobsService;
  const app = createApp(config, { checkDatabaseReady: async () => true, jobsService });
  const server = app.listen(0) as Server;
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");

  try {
    const baseUrl = `http://127.0.0.1:${address.port}/api/v1`;
    const search = await fetch(`${baseUrl}/jobs`);
    assert.equal(search.status, 200);
    const searchBody = await search.json() as { data: { items: Array<Record<string, unknown>>; count: number } };
    assert.equal(searchBody.data.count, 1);
    assert.equal(searchBody.data.items[0]?._id, listingId);
    assert.equal("moderationReason" in searchBody.data.items[0]!, false);
    assert.equal("createdBy" in searchBody.data.items[0]!, false);
    assert.equal("organizationId" in searchBody.data.items[0]!, false);

    const detail = await fetch(`${baseUrl}/jobs/${"a".repeat(24)}`);
    assert.equal(detail.status, 200);
    const detailBody = await detail.json() as { data: Record<string, unknown> };
    assert.equal(detailBody.data._id, listingId);
    assert.equal("moderationReason" in detailBody.data, false);
    assert.equal("updatedBy" in detailBody.data, false);
    assert.equal("mutationVersion" in detailBody.data, false);

    const saved = await fetch(`${baseUrl}/jobs/saved`);
    assert.equal(saved.status, 401);

    const verification = await fetch(`http://127.0.0.1:${address.port}/certificates/verify/not-a-valid-code`);
    assert.equal(verification.status, 200);
    assert.deepEqual(await verification.json(), { data: { valid: false, status: "INVALID" } });
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
      server.closeIdleConnections();
    });
  }
});
