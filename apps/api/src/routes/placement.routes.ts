import { Router } from "express";
import { z } from "zod";
import type { AppConfig } from "../config/env.js";
import { requireOrganizationPermission } from "../middleware/organization-authorization.middleware.js";
import { validateBody } from "../middleware/validate.middleware.js";
import { createAuthenticatedRouter } from "./authenticated.router.js";
import { PrismaJobsError } from "../services/prisma-jobs.service.js";
import { prismaServices } from "../services/prisma-runtime.js";
import { applicationStatusSchema, interviewSchema, interviewUpdateSchema, jobListingSchema } from "../modules/jobs/jobs.validators.js";

const id = z.string().regex(/^[a-f\d]{24}$/i);
const companyProfile = z.object({
  companyName: z.string().trim().min(1).max(120), industry: z.string().trim().max(100).optional(),
  website: z.string().trim().max(500).refine((value) => value === "" || z.string().url().safeParse(value).success).optional(), address: z.string().trim().max(500).optional(),
  description: z.string().trim().max(5000).optional(), contactName: z.string().trim().max(120).optional(),
  contactEmail: z.string().trim().email().max(320).optional(), contactPhone: z.string().trim().max(40).optional(),
  internalNotes: z.string().trim().max(4000).optional(),
}).strict();
const companyProfileUpdate = companyProfile.partial().strict().refine((value) => Object.keys(value).length > 0);
const academicProfile = z.object({ graduationYear: z.number().int().min(1970).max(2200), percentage: z.number().min(0).max(100).optional(), cgpa: z.number().min(0).max(10).optional(), activeBacklogs: z.number().int().min(0).max(100), skills: z.array(z.string().trim().min(1).max(80)).max(80), experienceYears: z.number().int().min(0).max(60) }).strict();
const vacancy = jobListingSchema.extend({ companyLinkId: id, eligibility: z.object({ minimumPercentage: z.number().min(0).max(100).optional(), minimumCgpa: z.number().min(0).max(10).optional(), maximumBacklogs: z.number().int().min(0).optional(), graduationYear: z.number().int().min(1970).max(2200).optional(), eligibleCourseIds: z.array(id).max(100).default([]), eligibleBatchIds: z.array(id).max(100).default([]), requiredSkills: z.array(z.string().trim().min(1).max(80)).max(80).default([]), minimumExperienceYears: z.number().int().min(0).max(60).default(0) }).strict() }).strict();
const driveSchema = z.object({
  companyLinkId: id,
  name: z.string().trim().min(2).max(160),
  description: z.string().trim().max(5000).optional(),
  registrationDeadline: z.string().datetime().optional(),
  applicationDeadline: z.string().datetime().optional(),
  startsAt: z.string().datetime().optional(),
  endsAt: z.string().datetime().optional(),
  location: z.string().trim().max(240).optional(),
  meetingDetails: z.string().trim().max(1000).optional(),
  vacancyIds: z.array(id).max(50).optional(),
  rounds: z.array(z.object({ name: z.string().trim().min(2).max(120), type: z.enum(["SCREENING", "APTITUDE", "TECHNICAL", "HR", "FINAL"]), description: z.string().trim().max(2000).optional() }).strict()).max(10).optional(),
}).strict();
const driveStatusSchema = z.object({ status: z.enum(["DRAFT", "OPEN", "IN_PROGRESS", "COMPLETED", "CANCELLED"]) }).strict();
const outcomeSchema = z.object({
  status: z.enum(["SELECTED", "OFFERED", "PLACED", "DECLINED", "NOT_SELECTED"]),
  annualPackagePaise: z.number().int().min(0).optional(),
  internalNotes: z.string().trim().max(4000).optional(),
  studentVisible: z.boolean().optional(),
}).strict();
const placementInterviewSchema = interviewSchema.extend({ placementRoundId: id.optional() }).strict();

export function createPlacementRouter(config: AppConfig): Router {
  const router = createAuthenticatedRouter(config);
  for (const paramName of ["organizationId", "listingId", "linkId", "driveId", "applicationId", "interviewId"]) {
    router.param(paramName, (_req, res, next, value) => {
      if (!id.safeParse(value).success) {
        res.status(404).json({ error: { code: "NOT_FOUND", message: "The requested resource was not found." } });
        return;
      }
      next();
    });
  }
  const actor = (req: import("express").Request) => req.authContext!.userId;
  const service = (req: import("express").Request) => prismaServices(req.app.locals.config).placements;
  const run = (fn: (req: import("express").Request) => Promise<unknown>, status = 200) =>
    async (req: import("express").Request, res: import("express").Response, next: import("express").NextFunction) => {
      try {
        res.status(status).json({ data: await fn(req) });
      } catch (error) {
        if (error instanceof PrismaJobsError) {
          res.status(error.status).json({ error: { code: error.code, message: error.status < 500 ? "The request could not be completed." : "An unexpected error occurred." } });
          return;
        }
        next(error);
      }
    };

  router.get("/organizations/:organizationId/placement/overview", requireOrganizationPermission("placement.read", config), run((req) => service(req).overview(actor(req), String(req.params.organizationId))));
  router.get("/organizations/:organizationId/placement/companies", requireOrganizationPermission("placement.read", config), run((req) => service(req).companies(actor(req), String(req.params.organizationId), typeof req.query.q === "string" ? req.query.q : "")));
  router.post("/organizations/:organizationId/placement/companies", requireOrganizationPermission("placement.manage", config), validateBody(companyProfile), run((req) => service(req).createCompany(actor(req), String(req.params.organizationId), req.body), 201));
  router.patch("/organizations/:organizationId/placement/companies/:linkId", requireOrganizationPermission("placement.manage", config), validateBody(companyProfileUpdate), run((req) => service(req).updateCompanyLink(actor(req), String(req.params.organizationId), String(req.params.linkId), req.body)));
  router.get("/organizations/:organizationId/placement/vacancies", requireOrganizationPermission("placement.read", config), run((req) => service(req).vacancies(actor(req), String(req.params.organizationId))));
  router.post("/organizations/:organizationId/placement/vacancies", requireOrganizationPermission("placement.manage", config), validateBody(vacancy), run((req) => service(req).createVacancy(actor(req), String(req.params.organizationId), req.body, req.auditRequestId ?? "unavailable"), 201));
  router.post("/organizations/:organizationId/placement/vacancies/:listingId/:action", requireOrganizationPermission("placement.manage", config), run((req) => { const action = String(req.params.action); if (!["publish", "close", "archive"].includes(action)) throw new PrismaJobsError(400, "VALIDATION_ERROR"); return service(req).vacancyAction(actor(req), String(req.params.organizationId), String(req.params.listingId), action as "publish" | "close" | "archive"); }));
  router.get("/organizations/:organizationId/placement/drives", requireOrganizationPermission("placement.read", config), run((req) => service(req).drives(actor(req), String(req.params.organizationId))));
  router.post("/organizations/:organizationId/placement/drives", requireOrganizationPermission("placement.manage", config), validateBody(driveSchema), run((req) => service(req).createDrive(actor(req), String(req.params.organizationId), req.body, req.auditRequestId ?? "unavailable"), 201));
  router.patch("/organizations/:organizationId/placement/drives/:driveId/status", requireOrganizationPermission("placement.manage", config), validateBody(driveStatusSchema), run((req) => service(req).updateDriveStatus(actor(req), String(req.params.organizationId), String(req.params.driveId), req.body.status)));
  router.get("/organizations/:organizationId/placement/students", requireOrganizationPermission("placement.applications.read", config), run((req) => service(req).students(actor(req), String(req.params.organizationId))));
  router.get("/organizations/:organizationId/placement/applications", requireOrganizationPermission("placement.applications.read", config), run((req) => service(req).applications(actor(req), String(req.params.organizationId), typeof req.query.listingId === "string" ? req.query.listingId : undefined)));
  router.patch("/organizations/:organizationId/placement/applications/:applicationId/status", requireOrganizationPermission("placement.applications.manage", config), validateBody(applicationStatusSchema), run((req) => service(req).updateApplicationStatus(actor(req), String(req.params.organizationId), String(req.params.applicationId), req.body, req.auditRequestId ?? "unavailable")));
  router.put("/organizations/:organizationId/placement/applications/:applicationId/outcome", requireOrganizationPermission("placement.applications.manage", config), validateBody(outcomeSchema), run((req) => service(req).recordOutcome(actor(req), String(req.params.organizationId), String(req.params.applicationId), req.body)));
  router.get("/organizations/:organizationId/placement/interviews", requireOrganizationPermission("placement.interviews.manage", config), run((req) => service(req).interviews(actor(req), String(req.params.organizationId))));
  router.post("/organizations/:organizationId/placement/applications/:applicationId/interviews", requireOrganizationPermission("placement.interviews.manage", config), validateBody(placementInterviewSchema), run((req) => service(req).scheduleInterview(actor(req), String(req.params.organizationId), String(req.params.applicationId), req.body, req.auditRequestId ?? "unavailable"), 201));
  router.patch("/organizations/:organizationId/placement/interviews/:interviewId", requireOrganizationPermission("placement.interviews.manage", config), validateBody(interviewUpdateSchema), run((req) => service(req).updateInterview(actor(req), String(req.params.organizationId), String(req.params.interviewId), req.body, req.auditRequestId ?? "unavailable")));
  router.get("/organizations/:organizationId/placement/report", requireOrganizationPermission("placement.reports.read", config), run((req) => service(req).report(actor(req), String(req.params.organizationId))));
  router.get("/organizations/:organizationId/placement/opportunities", run((req) => service(req).studentOpportunities(actor(req), String(req.params.organizationId))));
  router.get("/organizations/:organizationId/placement/applications/me", run((req) => service(req).studentApplications(actor(req), String(req.params.organizationId))));
  router.put("/organizations/:organizationId/placement/profile", validateBody(academicProfile), run((req) => service(req).saveAcademicProfile(actor(req), String(req.params.organizationId), req.body)));
  return router;
}
