import { Router } from "express";
import type { AppConfig } from "../../config/env.js";
import { requireOrganizationPermission } from "../../middleware/organization-authorization.middleware.js";
import { validateBody, validateQuery } from "../../middleware/validate.middleware.js";
import { createAuthRateLimiter } from "../../middleware/auth-rate-limit.middleware.js";
import { requirePlatformAdmin } from "../../middleware/auth.middleware.js";
import { createAuthenticatedRouter } from "../../routes/authenticated.router.js";
import { jobsController as c } from "./jobs.controller.js";
import { applicationNoteSchema, applicationSchema, applicationStatusSchema, careerProfileSchema, companyProfileSchema, interviewSchema, interviewUpdateSchema, jobListingSchema, listingActionSchema, listingSearchSchema, moderationSchema } from "./jobs.validators.js";

export function createPublicJobsRouter(): Router {
  const router = Router();
  router.get("/jobs", validateQuery(listingSearchSchema, c.search));
  router.get("/jobs/:jobId", (request, response, next) => {
    if (request.params.jobId === "saved") { next(); return; }
    if (!/^[a-f\d]{24}$/i.test(request.params.jobId)) {
      response.status(404).json({ error: { code: "NOT_FOUND", message: "The requested resource was not found." } });
      return;
    }
    return c.listing(request, response, next);
  });
  return router;
}

export function createJobsRouter(config: AppConfig): Router {
  const router = createAuthenticatedRouter(config); const applyLimit = createAuthRateLimiter(10, 60_000); const listingLimit = createAuthRateLimiter(20, 60_000);
  for (const name of ["organizationId", "jobId", "applicationId", "interviewId"]) router.param(name, (_req, res, next, value) => { if (!/^[a-f\d]{24}$/i.test(value)) { res.status(404).json({ error: { code: "NOT_FOUND", message: "The requested resource was not found." } }); return; } next(); });
  router.get("/career/profile", c.career); router.put("/career/profile", validateBody(careerProfileSchema), c.career);
  router.get("/jobs/saved", c.saved);
  router.post("/jobs/:jobId/save", c.save); router.delete("/jobs/:jobId/save", c.unsave); router.post("/jobs/:jobId/applications", applyLimit, validateBody(applicationSchema), c.apply);
  router.get("/applications/me", c.myApplications); router.post("/applications/:applicationId/withdraw", c.withdraw); router.get("/applications/:applicationId/events", c.applicationEvents); router.get("/applications/:applicationId/interviews", c.candidateInterviews);
  router.get("/organizations/:organizationId/recruitment/company", requireOrganizationPermission("jobs.read", config), c.company); router.put("/organizations/:organizationId/recruitment/company", requireOrganizationPermission("company.profile.manage", config), validateBody(companyProfileSchema), c.company);
  router.get("/organizations/:organizationId/recruitment/jobs", requireOrganizationPermission("jobs.read", config), c.orgListings);
  router.post("/organizations/:organizationId/recruitment/jobs", listingLimit, requireOrganizationPermission("jobs.manage", config), validateBody(jobListingSchema), c.createListing);
  router.patch("/organizations/:organizationId/recruitment/jobs/:jobId", requireOrganizationPermission("jobs.manage", config), validateBody(jobListingSchema), c.updateListing);
  router.post("/organizations/:organizationId/recruitment/jobs/:jobId/duplicate", requireOrganizationPermission("jobs.manage", config), c.duplicateListing);
  router.post("/organizations/:organizationId/recruitment/jobs/:jobId/actions", requireOrganizationPermission("jobs.manage", config), validateBody(listingActionSchema), c.listingAction);
  router.delete("/organizations/:organizationId/recruitment/jobs/:jobId", requireOrganizationPermission("jobs.manage", config), c.deleteListing);
  router.get("/organizations/:organizationId/recruitment/jobs/:jobId/applications", requireOrganizationPermission("applications.read", config), c.recruiterApplications);
  router.patch("/organizations/:organizationId/recruitment/applications/:applicationId/status", requireOrganizationPermission("applications.manage", config), validateBody(applicationStatusSchema), c.updateApplication);
  router.get("/organizations/:organizationId/recruitment/applications/:applicationId/notes", requireOrganizationPermission("applications.read", config), c.notes);
  router.post("/organizations/:organizationId/recruitment/applications/:applicationId/notes", requireOrganizationPermission("applications.manage", config), validateBody(applicationNoteSchema), c.notes);
  router.get("/organizations/:organizationId/recruitment/interviews", requireOrganizationPermission("interviews.manage", config), c.interviews);
  router.post("/organizations/:organizationId/recruitment/applications/:applicationId/interviews", requireOrganizationPermission("interviews.manage", config), validateBody(interviewSchema), c.interviews);
  router.patch("/organizations/:organizationId/recruitment/interviews/:interviewId", requireOrganizationPermission("interviews.manage", config), validateBody(interviewUpdateSchema), c.updateInterview);
  router.get("/admin/jobs/pending", ...requirePlatformAdmin(config, { permission: "jobs.listing.moderate" }), c.pendingModeration);
  router.post("/admin/jobs/:jobId/moderation", ...requirePlatformAdmin(config, { permission: "jobs.listing.moderate" }), validateBody(moderationSchema), c.moderateListing);
  return router;
}
