import assert from "node:assert/strict";
import test from "node:test";
import { applicationSchema, careerProfileSchema, interviewSchema, jobListingSchema, listingSearchSchema, moderationSchema } from "../src/modules/jobs/jobs.validators.js";

const listing = { title: "Frontend engineer", description: "Build accessible web products with our product engineering team.", employmentType: "full_time", opportunityType: "JOB", workMode: "hybrid" };

test("job listing schema accepts safe listing data and rejects tenant or lifecycle mass assignment", () => {
  assert.equal(jobListingSchema.safeParse(listing).success, true);
  assert.equal(jobListingSchema.safeParse({ ...listing, organizationId: "spoof" }).success, false);
  assert.equal(jobListingSchema.safeParse({ ...listing, status: "PUBLISHED" }).success, false);
  assert.equal(jobListingSchema.safeParse({ ...listing, experienceMinimum: 8, experienceMaximum: 2 }).success, false);
});

test("career profile and search validators bound user-owned data and filter inputs", () => {
  assert.equal(careerProfileSchema.safeParse({ headline: "Designer", recruiterDiscovery: true, visibility: "private" }).success, true);
  assert.equal(careerProfileSchema.safeParse({ headline: "x", userId: "spoof" }).success, false);
  assert.equal(listingSearchSchema.safeParse({ sort: "deadline", salaryMinimum: 100000 }).success, true);
  assert.equal(listingSearchSchema.safeParse({ limit: 1000 }).success, false);
});

test("application, interview, and moderation validators reject unsafe references and malformed input", () => {
  assert.equal(applicationSchema.safeParse({ coverLetter: "Interested" }).success, true);
  assert.equal(applicationSchema.safeParse({ resumeReference: "not-an-object-id" }).success, false);
  assert.equal(interviewSchema.safeParse({ title: "Interview", type: "online", startsAt: "2027-02-01T10:00:00+05:30", durationMinutes: 30, timezone: "Asia/Kolkata" }).success, true);
  assert.equal(interviewSchema.safeParse({ title: "Interview", type: "online", startsAt: "not a date", durationMinutes: 30, timezone: "not/a-zone" }).success, false);
  assert.equal(moderationSchema.safeParse({ action: "reject", reason: "Missing compensation range" }).success, true);
  assert.equal(moderationSchema.safeParse({ action: "approve", reason: "ok", actorId: "spoof" }).success, false);
});
