import { Router } from "express";
import type { AppConfig } from "../config/env.js";
import { certificateController as c } from "../controllers/certificate.controller.js";
import { createAuthRateLimiter } from "../middleware/auth-rate-limit.middleware.js";
import { requireManagedCourse } from "../middleware/course-authorization.middleware.js";
import { validateBody } from "../middleware/validate.middleware.js";
import { createAuthenticatedRouter } from "./authenticated.router.js";
import { requireOrganizationPermission } from "../middleware/organization-authorization.middleware.js";
import { certificateIssueSchema, certificateRevocationSchema, certificateSettingsSchema, completionPolicySchema } from "../validators/certificate.validators.js";
export function createPublicCertificateRouter() {
  const router = Router();
  router.get("/certificates/verify/:code", createAuthRateLimiter(30, 60 * 60 * 1000), c.publicVerify);
  return router;
}
export function createCertificateRouter(config: AppConfig) {
  const router = Router(); const auth = createAuthenticatedRouter(config); const manage = requireManagedCourse(config, true);
  auth.get("/courses/:courseId/completion", c.status);
  auth.get("/certificates/me", c.myCertificates);
  auth.get("/certificates/:certificateId/pdf", c.pdf);
  auth.get("/instructor/courses/:courseId/completion-policy", manage, c.policy);
  auth.put("/instructor/courses/:courseId/completion-policy", manage, validateBody(completionPolicySchema), c.updatePolicy);
  auth.get("/instructor/courses/:courseId/certificates", manage, c.instructorList);
  auth.get("/instructor/courses/:courseId/completions/eligible", manage, c.eligible);
  auth.post("/instructor/courses/:courseId/certificates/issue", manage, validateBody(certificateIssueSchema), c.issue);
  auth.post("/instructor/courses/:courseId/completions/:studentId/approve", manage, c.approve);
  auth.post("/instructor/courses/:courseId/certificates/:certificateId/revoke", manage, validateBody(certificateRevocationSchema), c.revoke);
  auth.get("/organizations/:organizationId/certificates", requireOrganizationPermission("organization.certificates.read", config), c.organizationOverview);
  auth.get("/organizations/:organizationId/certificate-history", requireOrganizationPermission("organization.certificates.read", config), c.organizationHistory);
  auth.put("/organizations/:organizationId/certificate-settings", requireOrganizationPermission("organization.manage", config), validateBody(certificateSettingsSchema), c.organizationSettings);
  router.use("/api/v1", auth);
  return router;
}
