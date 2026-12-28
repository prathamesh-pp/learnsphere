import cors from "cors";
import express from "express";
import helmet from "helmet";
import { randomUUID } from "node:crypto";
import { createAuthRouter } from "./routes/auth.routes.js";
import { createAdminUsersRouter, createPublicInvitationRouter } from "./routes/admin-users.routes.js";
import { csrfProtection, originProtection, resolveOptionalSession } from "./middleware/auth.middleware.js";
import { isDatabaseReady } from "./config/database.js";
import { allowedWebOrigins, type AppConfig } from "./config/env.js";
import { createHealthRouter } from "./routes/health.routes.js";
import type { RequestHandler } from "express";
import { createOrganizationRouter } from "./routes/organization.routes.js";
import { createOnboardingRouter } from "./routes/onboarding.routes.js";
import { createCourseRouter } from "./routes/course.routes.js";
import { createAssessmentRouter } from "./routes/assessment.routes.js";
import { createCertificateRouter, createPublicCertificateRouter } from "./routes/certificate.routes.js";
import { createMarketplaceRouter } from "./routes/marketplace.routes.js";
import { createPaymentWebhookRouter } from "./routes/payment-webhook.routes.js";
import { createPaymentRouter } from "./routes/payment.routes.js";
import { openApiDocument } from "./openapi/document.js";
import { apiDocsHtml } from "./openapi/docs.js";
import { createCommunityRouter } from "./routes/community.routes.js";
import { createJobsRouter, createPublicJobsRouter } from "./modules/jobs/jobs.routes.js";
import { createBatchRouter } from "./routes/batch.routes.js";
import { createPlacementRouter } from "./routes/placement.routes.js";
import { createSupportRouter } from "./routes/support.routes.js";
import { createSubscriptionRouter } from "./routes/subscription.routes.js";
import type { PrismaIdentityService } from "./services/prisma-identity.service.js";
import type { PrismaJobsService } from "./services/prisma-jobs.service.js";
import type { PrismaAdminUsersService } from "./services/prisma-admin-users.service.js";

export type AppDependencies = Readonly<{
  checkDatabaseReady: () => Promise<boolean>;
  /** Injectable session resolver for isolated HTTP tests; production resolves sessions through PostgreSQL. */
  resolveSession?: RequestHandler;
  /** Identity boundary for HTTP tests; production uses PrismaIdentityService. */
  identityService?: PrismaIdentityService;
  /** Jobs service boundary for DB-independent HTTP contract tests. */
  jobsService?: PrismaJobsService;
  /** Admin users service boundary for HTTP tests. */
  adminUsersService?: PrismaAdminUsersService;
}>;

declare global {
  namespace Express { interface Request { auditRequestId?: string } }
}

export function createApp(config: AppConfig, dependencies: AppDependencies = {
  checkDatabaseReady: isDatabaseReady,
}) {
  const app = express();
  app.set("trust proxy", false);
  app.locals.config = config;
  app.locals.jobsService = dependencies.jobsService;
  app.locals.adminUsersService = dependencies.adminUsersService;

  app.use((request, response, next) => {
    request.auditRequestId = randomUUID();
    response.setHeader("x-request-id", request.auditRequestId);
    next();
  });
  app.use(helmet());
  const corsOrigins = allowedWebOrigins(config);
  app.use(cors({ origin: (origin, callback) => callback(null, origin && corsOrigins.has(origin) ? origin : false), credentials: true }));
  app.use("/api/v1/payments/webhooks/razorpay", express.raw({ type: "application/json", limit: "256kb" }), createPaymentWebhookRouter(config));
  app.use(express.json({ limit: "1mb", verify: (request, _response, body) => { (request as express.Request & { rawBody?: Buffer }).rawBody = Buffer.from(body); } }));
  app.use(originProtection(config));
  // Health paths skip session lookup in the resolver; all routers remain after the global security chain.
  app.use(dependencies.resolveSession ?? resolveOptionalSession(config));
  app.use(csrfProtection());
  if (config.nodeEnv !== "production") {
    app.get("/api/openapi.json", (_request, response) => response.json(openApiDocument));
    app.get("/api/docs", (_request, response) => response.setHeader("Content-Security-Policy", "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; connect-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'self'").type("html").send(apiDocsHtml));
  }
  app.use("/api/v1/auth", createAuthRouter(config, dependencies.identityService));
  app.use("/api/v1", createPublicInvitationRouter(config));
  app.use("/api/v1", createMarketplaceRouter());
  app.use("/api/v1", createPublicJobsRouter());
  app.use(createPublicCertificateRouter());
  app.use("/api/v1", createOrganizationRouter(config));
  app.use("/api/v1", createBatchRouter(config));
  app.use("/api/v1", createPlacementRouter(config));
  app.use("/api/v1", createSupportRouter(config));
  app.use("/api/v1", createSubscriptionRouter(config));
  app.use("/api/v1", createAdminUsersRouter(config));
  app.use("/api/v1", createOnboardingRouter(config));
  app.use("/api/v1", createCourseRouter(config));
  app.use("/api/v1", createAssessmentRouter(config));
  app.use("/api/v1", createPaymentRouter(config));
  app.use("/api/v1", createCommunityRouter(config));
  app.use("/api/v1", createJobsRouter(config));
  app.locals.publicWebOrigin = config.webOrigin;
  app.use(createCertificateRouter(config));
  app.use(createHealthRouter(dependencies.checkDatabaseReady));

  app.use((_request, response) => {
    response.status(404).json({ error: { code: "NOT_FOUND", message: "The requested resource was not found." } });
  });

  app.use((error: unknown, _request: express.Request, response: express.Response, _next: express.NextFunction) => {
    const errorType = typeof error === "object" && error !== null && "type" in error ? error.type : undefined;
    const status = errorType === "entity.too.large" ? 413 : errorType === "entity.parse.failed" ? 400 : 500;
    const code = status === 413 ? "PAYLOAD_TOO_LARGE" : status === 400 ? "INVALID_JSON" : "INTERNAL_ERROR";
    const message = status === 413 ? "Request body is too large." : status === 400 ? "Request body is invalid." : "An unexpected error occurred.";
    if (status === 500) {
      console.error(JSON.stringify({
        level: "error",
        event: "http.unhandled_error",
        requestId: _request.auditRequestId,
        method: _request.method,
        status,
      }));
    }
    response.status(status).json({ error: { code, message } });
  });

  return app;
}
