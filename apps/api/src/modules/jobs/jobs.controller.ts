import type { NextFunction, Request, Response } from "express";
import * as jobs from "./jobs.service.js";

function fail(error: unknown, response: Response, next: NextFunction) {
  if (error instanceof jobs.JobsError) { response.status(error.status).json({ error: { code: error.code, message: error.status === 404 ? "The requested resource was not found." : error.status === 403 ? "Access is not permitted." : "The request could not be completed." } }); return; }
  next(error);
}
const actor = (req: Request) => req.authContext!.userId;
const requestId = (req: Request) => req.auditRequestId ?? "unavailable";
const run = (fn: (req: Request, res: Response) => Promise<unknown>, status: number | ((req: Request) => number) = 200) => async (req: Request, res: Response, next: NextFunction) => { try { const result = await fn(req, res); if (res.headersSent) return; res.status(typeof status === "function" ? status(req) : status).json({ data: result }); } catch (error) { fail(error, res, next); } };

export const jobsController = {
  career: run((req) => req.method === "GET" ? jobs.getCareerProfile(actor(req)) : jobs.saveCareerProfile(actor(req), req.body)),
  company: run((req) => req.method === "GET" ? jobs.getCompanyProfile(actor(req), String(req.params.organizationId)) : jobs.saveCompanyProfile(actor(req), String(req.params.organizationId), req.body, requestId(req))),
  search: run((req) => jobs.listListings(req.query)),
  listing: run((req) => jobs.getPublishedListing(String(req.params.jobId))),
  createListing: run((req) => jobs.createListing(actor(req), String(req.params.organizationId), req.body, requestId(req)), 201),
  orgListings: run((req) => jobs.listOrganizationListings(actor(req), String(req.params.organizationId), Number(req.query.limit ?? 50))),
  updateListing: run((req) => jobs.updateListing(actor(req), String(req.params.organizationId), String(req.params.jobId), req.body, requestId(req))),
  duplicateListing: run((req) => jobs.duplicateListing(actor(req), String(req.params.organizationId), String(req.params.jobId), requestId(req)), 201),
  listingAction: run((req) => jobs.changeListingStatus(actor(req), String(req.params.organizationId), String(req.params.jobId), String(req.body.action), requestId(req))),
  deleteListing: async (req: Request, res: Response, next: NextFunction) => { try { await jobs.deleteDraftListing(actor(req), String(req.params.organizationId), String(req.params.jobId), requestId(req)); res.status(204).end(); } catch (error) { fail(error, res, next); } },
  save: run((req) => jobs.saveListing(actor(req), String(req.params.jobId)), 201),
  unsave: async (req: Request, res: Response, next: NextFunction) => { try { await jobs.unsaveListing(actor(req), String(req.params.jobId)); res.status(204).end(); } catch (error) { fail(error, res, next); } },
  saved: run((req) => jobs.listSavedListings(actor(req), Number(req.query.limit ?? 50))),
  apply: run((req) => jobs.applyToListing(actor(req), String(req.params.jobId), req.body, requestId(req)), 201),
  myApplications: run((req) => jobs.listMyApplications(actor(req), Number(req.query.limit ?? 50))),
  withdraw: run((req) => jobs.withdrawApplication(actor(req), String(req.params.applicationId), requestId(req))),
  applicationEvents: run((req) => jobs.getApplicationEvents(actor(req), String(req.params.applicationId))),
  recruiterApplications: run((req) => jobs.listListingApplications(actor(req), String(req.params.organizationId), String(req.params.jobId), Number(req.query.limit ?? 50))),
  updateApplication: run((req) => jobs.updateApplicationStatus(actor(req), String(req.params.organizationId), String(req.params.applicationId), req.body, requestId(req))),
  notes: run((req) => req.method === "GET" ? jobs.listApplicationNotes(actor(req), String(req.params.organizationId), String(req.params.applicationId)) : jobs.addApplicationNote(actor(req), String(req.params.organizationId), String(req.params.applicationId), String(req.body.body), requestId(req)), (req) => req.method === "POST" ? 201 : 200),
  interviews: run((req) => req.method === "GET" ? jobs.recruiterInterviews(actor(req), String(req.params.organizationId), Number(req.query.limit ?? 50)) : jobs.createInterview(actor(req), String(req.params.organizationId), String(req.params.applicationId), req.body, requestId(req)), (req) => req.method === "POST" ? 201 : 200),
  candidateInterviews: run((req) => jobs.candidateInterviews(actor(req), String(req.params.applicationId))),
  updateInterview: run((req) => jobs.updateInterview(actor(req), String(req.params.organizationId), String(req.params.interviewId), req.body, requestId(req))),
  pendingModeration: run((req) => jobs.pendingModeration(actor(req), Number(req.query.limit ?? 50))),
  moderateListing: run((req) => jobs.moderateListing(actor(req), String(req.params.jobId), req.body.action, req.body.reason, requestId(req))),
};
