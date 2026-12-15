import type { NextFunction, Request, Response } from "express";
import { approveCompletion, CertificateError, certificatePdf, completionStatus, getCoursePolicy, instructorCertificates, instructorEligibleCompletions, issueEligible, organizationCertificateHistory, organizationCertificateOverview, revokeCourseCertificate, studentCertificates, updateCoursePolicy, updateOrganizationCertificateSettings, verifyCertificate } from "../services/certificate.service.js";
const actor = (r: Request) => r.authContext!.userId; const param = (r: Request, key: string) => String(r.params[key]);
const wrap = (fn: (r: Request, response: Response) => Promise<unknown>, status = 200) => async (r: Request, response: Response, next: NextFunction) => { try { const result = await fn(r, response); if (!response.headersSent) response.status(status).json({ data: result }); } catch (error) { if (error instanceof CertificateError) { response.status(error.status).json({ error: { code: error.code, message: error.status === 404 ? "The requested resource was not found." : "The requested operation could not be completed." } }); return; } next(error); } };
export const certificateController = {
  publicVerify: wrap((r) => verifyCertificate(param(r, "code"))),
  status: wrap((r) => completionStatus(actor(r), param(r, "courseId"))),
  myCertificates: wrap((r) => studentCertificates(actor(r))),
  instructorList: wrap((r) => instructorCertificates(param(r, "courseId"))),
  issue: wrap((r) => issueEligible(actor(r), param(r, "courseId"), String(r.body.studentId), String(r.auditRequestId)), 201),
  approve: wrap((r) => approveCompletion(actor(r), param(r, "courseId"), param(r, "studentId"), String(r.auditRequestId))),
  revoke: wrap((r) => revokeCourseCertificate(actor(r), param(r, "courseId"), param(r, "certificateId"), String(r.body.reason), String(r.auditRequestId))),
  organizationOverview: wrap((r) => organizationCertificateOverview(param(r, "organizationId"))),
  organizationHistory: wrap((r) => organizationCertificateHistory(param(r, "organizationId"))),
  organizationSettings: wrap((r) => updateOrganizationCertificateSettings(param(r, "organizationId"), String(r.body.issuerDisplayName), actor(r), String(r.auditRequestId))),
  eligible: wrap((r) => instructorEligibleCompletions(param(r, "courseId"))),
  policy: wrap((r) => getCoursePolicy(param(r, "courseId"))),
  updatePolicy: wrap((r) => updateCoursePolicy(param(r, "courseId"), r.body)),
  pdf: async (r: Request, response: Response, next: NextFunction) => { try { const safeId = param(r, "certificateId").replace(/[^A-Za-z0-9_-]/g, "") || "certificate"; const pdf = await certificatePdf(actor(r), param(r, "certificateId"), r.app.locals.publicWebOrigin ?? "http://localhost:5173"); response.type("application/pdf").setHeader("Content-Disposition", `attachment; filename="${safeId}.pdf"`).send(pdf); } catch (error) { if (error instanceof CertificateError) { response.status(error.status).json({ error: { code: error.code, message: "The requested certificate is unavailable." } }); return; } next(error); } },
};
