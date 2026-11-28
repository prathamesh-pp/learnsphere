import { z } from "zod";
import { loginSchema, recoveryInitiationSchema, registrationSchema, totpVerifySchema } from "../validators/auth.validators.js";
import { createOrganizationSchema, invitationSchema, acceptInvitationSchema, memberRolesSchema, memberQuerySchema, updateOrganizationSchema } from "../validators/organization.validators.js";
import { createCourseSchema, updateCourseSchema, createLessonSchema, lessonSchema, sectionSchema, updateSectionSchema, sectionOrderSchema, lessonMoveSchema, lessonOrderSchema, videoProgressSchema, discoveryQuerySchema, cursorQuerySchema } from "../validators/course.validators.js";
import { uploadGrantSchema } from "../validators/media.validators.js";

type RouteDoc = {
  method: string;
  path: string;
  summary: string;
  tag: string;
  auth?: boolean;
  permission?: string;
  mfa?: string;
  body?: string;
  query?: string;
  success?: number;
  description?: string;
  mediaUpload?: boolean;
  rateLimit?: string;
  responseKind?: "health";
};

const routes: RouteDoc[] = [];
const add = (method: string, path: string, summary: string, tag: string, options: Omit<RouteDoc, "method" | "path" | "summary" | "tag"> = {}) => routes.push({ method, path, summary, tag, ...options });

// Authentication routes are mounted below /api/v1/auth.
add("post", "/auth/register", "Register an account", "Authentication", { auth: false, body: "Registration", success: 202, rateLimit: "3 requests per 60 minutes per source IP, in this process." });
add("post", "/auth/login", "Create a session", "Authentication", { auth: false, body: "Login", success: 200, rateLimit: "10 requests per 15 minutes per source IP, in this process.", description: "Sets an HttpOnly, SameSite=Lax session cookie. Production cookies are Secure and use the __Host- prefix. MFA code and recovery code are mutually exclusive." });
add("post", "/auth/recovery", "Request account recovery", "Authentication", { auth: false, body: "RecoveryRequest", success: 503, rateLimit: "3 requests per 60 minutes per source IP, in this process.", description: "Recovery delivery is not configured and always returns RECOVERY_UNAVAILABLE." });
add("get", "/auth/csrf", "Get the current CSRF token", "Authentication", { success: 200 });
add("get", "/auth/me", "Get the current user", "Authentication", { success: 200 });
add("post", "/auth/logout", "Revoke the current session", "Authentication", { success: 204 });
add("post", "/auth/session/rotate", "Rotate the current session", "Authentication", { success: 204 });
add("get", "/auth/mfa/totp", "Get TOTP status", "Authentication", { success: 200 });
add("post", "/auth/mfa/totp/setup", "Begin TOTP setup", "Authentication", { success: 200, rateLimit: "5 requests per 15 minutes per client.", mfa: "Recent MFA reauthentication may be required." });
add("post", "/auth/mfa/totp/confirm", "Confirm TOTP setup", "Authentication", { body: "TotpVerify", success: 200, rateLimit: "5 requests per 15 minutes per client." });

// Organization and membership routes are session-authenticated. Tenant permission checks are server-side.
add("get", "/users/me/organizations", "List my organizations", "Organizations");
add("post", "/organizations", "Create an organization", "Organizations", { body: "CreateOrganization", success: 201, mfa: "Requires recent privileged MFA." });
add("post", "/organization-invitations/accept", "Accept an organization invitation", "Organizations", { body: "AcceptInvitation", success: 201, description: "Requires an authenticated account whose normalized email matches the invitation." });
add("get", "/organizations/{organizationId}", "Get an organization", "Organizations", { permission: "organization.read" });
add("patch", "/organizations/{organizationId}", "Update an organization", "Organizations", { permission: "organization.manage", body: "UpdateOrganization" });
add("post", "/organizations/{organizationId}/invitations", "Invite a member", "Organizations", { permission: "member.invite", body: "CreateInvitation", success: 201 });
add("get", "/organizations/{organizationId}/members", "List organization members", "Organizations", { permission: "organization.read", query: "MemberQuery", description: "Cursor pagination ordered by membership ID. Response data contains items, nextCursor, and hasMore." });
add("patch", "/organizations/{organizationId}/members/{userId}", "Change member roles", "Organizations", { permission: "member.manage", body: "MemberRoles" });
add("delete", "/organizations/{organizationId}/members/{userId}", "Remove a member", "Organizations", { permission: "member.manage", success: 204 });

// Course, curriculum, enrollment, progress, and media routes use the authenticated router.
add("post", "/organizations/{organizationId}/courses", "Create a course", "Courses", { permission: "course.create", body: "CreateCourse", success: 201 });
add("get", "/instructor/courses", "List managed courses", "Courses", { query: "CursorQuery", description: "Cursor pagination. Response data contains items, nextCursor, and hasMore. Results are limited to courses the authenticated instructor or organization manager may manage." });
add("get", "/instructor/courses/{courseId}", "Get a managed course", "Courses");
add("patch", "/instructor/courses/{courseId}", "Update a course", "Courses", { body: "UpdateCourse", description: "Requires at least one supplied course field." });
add("post", "/instructor/courses/{courseId}/publish", "Publish a course", "Courses");
add("post", "/instructor/courses/{courseId}/archive", "Archive a course", "Courses");
add("get", "/instructor/courses/{courseId}/lessons", "List course lessons for authoring", "Curriculum");
add("post", "/instructor/courses/{courseId}/lessons/{lessonId}/media-upload-grants", "Create a lesson media upload intent", "Media", { body: "UploadGrant", success: 201, description: "The API checks course and lesson authorization, MIME/extension pairing, and per-purpose size limits (100,000,000 bytes for video; 10,000,000 for documents and resources) before accepting the streamed upload lifecycle." });
add("put", "/instructor/courses/{courseId}/lessons/{lessonId}/media-upload-intents/{intentId}/content", "Upload and verify lesson media", "Media", { success: 201, mediaUpload: true, description: "Requires Content-Length and the matching content type. The server verifies provider metadata before attaching the private asset." });
add("delete", "/instructor/courses/{courseId}/lessons/{lessonId}/media-assets/{assetId}", "Delete a lesson media asset", "Media", { success: 204 });
add("post", "/instructor/courses/{courseId}/sections", "Create a curriculum section", "Curriculum", { body: "Section", success: 201 });
add("patch", "/instructor/courses/{courseId}/sections/{sectionId}", "Update a curriculum section", "Curriculum", { body: "UpdateSection", description: "Requires at least one supplied section field." });
add("delete", "/instructor/courses/{courseId}/sections/{sectionId}", "Delete a curriculum section", "Curriculum", { success: 204 });
add("put", "/instructor/courses/{courseId}/sections/order", "Reorder curriculum sections", "Curriculum", { body: "SectionOrder" });
add("post", "/instructor/courses/{courseId}/lessons", "Create a lesson", "Curriculum", { body: "CreateLesson", success: 201, description: "Runtime refinements ensure contentData matches contentType, text lessons contain text, external URLs are HTTPS, and server-owned private assets cannot be attached by clients." });
add("put", "/instructor/courses/{courseId}/lessons/{lessonId}/move", "Move a lesson", "Curriculum", { body: "LessonMove" });
add("put", "/instructor/courses/{courseId}/lessons/order", "Reorder lessons", "Curriculum", { body: "LessonOrder" });
add("patch", "/instructor/courses/{courseId}/lessons/{lessonId}", "Update a lesson", "Curriculum", { body: "Lesson", description: "Runtime refinements ensure contentData matches contentType, text lessons contain text, external URLs are HTTPS, and server-owned private assets cannot be attached by clients." });
add("delete", "/instructor/courses/{courseId}/lessons/{lessonId}", "Delete a lesson", "Curriculum", { success: 204 });
add("get", "/courses", "Discover published courses", "Learning", { query: "DiscoveryQuery", description: "Supports q, category, difficulty, cursor, and limit filters. Cursor pagination response data contains items, nextCursor, and hasMore." });
add("get", "/courses/{courseId}", "Get a published course", "Learning");
add("post", "/courses/{courseId}/enrollments", "Enroll in a course", "Learning", { success: 201, description: "Returns 201 when a new enrollment is created and 200 when the caller is already enrolled." });
add("get", "/users/me/enrollments", "List my enrollments", "Learning");
add("get", "/users/me/enrollments/{enrollmentId}", "Get an enrollment", "Learning");
add("get", "/courses/{courseId}/lessons/{lessonId}", "Access an enrolled lesson", "Learning");
add("get", "/courses/{courseId}/lessons/{lessonId}/media-assets/{assetId}/access", "Get protected media access", "Media", { description: "Returns a short-lived provider grant only after enrollment and asset authorization. The response is private and non-cacheable. Private delivery is fail-closed until Cloudinary account verification." });
add("put", "/courses/{courseId}/lessons/{lessonId}/video-progress", "Record video progress", "Learning", { body: "VideoProgress" });
add("put", "/courses/{courseId}/lessons/{lessonId}/progress", "Complete a lesson", "Learning");

add("get", "/api/health", "Liveness check", "Health", { auth: false, success: 200, responseKind: "health", description: "Compatibility liveness endpoint." });
add("get", "/health/live", "Liveness check", "Health", { auth: false, success: 200, responseKind: "health" });
add("get", "/health/ready", "Readiness check", "Health", { auth: false, success: 200, responseKind: "health", description: "Returns 503 when MongoDB is unavailable or lacks required transaction/index readiness." });

const zodSchemas: Record<string, z.ZodType> = {
  Registration: registrationSchema,
  Login: loginSchema,
  RecoveryRequest: recoveryInitiationSchema,
  TotpVerify: totpVerifySchema,
  CreateOrganization: createOrganizationSchema,
  CreateInvitation: invitationSchema,
  AcceptInvitation: acceptInvitationSchema,
  MemberRoles: memberRolesSchema,
  MemberQuery: memberQuerySchema,
  UpdateOrganization: updateOrganizationSchema,
  CreateCourse: createCourseSchema,
  UpdateCourse: updateCourseSchema,
  CreateLesson: createLessonSchema,
  Lesson: lessonSchema,
  Section: sectionSchema,
  UpdateSection: updateSectionSchema,
  SectionOrder: sectionOrderSchema,
  LessonMove: lessonMoveSchema,
  LessonOrder: lessonOrderSchema,
  VideoProgress: videoProgressSchema,
  DiscoveryQuery: discoveryQuerySchema,
  CursorQuery: cursorQuerySchema,
  UploadGrant: uploadGrantSchema,
};

function zodJsonSchema(schema: z.ZodType): Record<string, unknown> {
  return z.toJSONSchema(schema, { target: "draft-2020-12", io: "input", unrepresentable: "any" }) as Record<string, unknown>;
}

function errorResponse(description: string) {
  return {
    description,
    headers: { "x-request-id": { description: "Server-generated correlation identifier.", schema: { type: "string", format: "uuid" } } },
    content: { "application/json": { schema: { $ref: "#/components/schemas/ErrorEnvelope" } } },
  };
}

const requestExamples: Record<string, unknown> = {
  Registration: { email: "learner@example.test", displayName: "Sample Learner", password: "example-only-password-123" },
  Login: { email: "learner@example.test", password: "example-only-password-123" },
  RecoveryRequest: { email: "learner@example.test" },
  TotpVerify: { code: "123456" },
  CreateOrganization: { name: "Sample Academy", slug: "sample-academy", kind: "institution" },
  CreateCourse: { title: "Introduction to Data", slug: "introduction-to-data", shortDescription: "A sample course", description: "Example request only.", category: "Technology", difficulty: "beginner" },
  VideoProgress: { positionSeconds: 84 },
};

const responseExamples: Record<string, unknown> = {
  "/auth/register": { data: { message: "If the address is eligible, registration has been accepted." } },
  "/auth/mfa/totp": { data: { enabled: false } },
  "/users/me/organizations": { data: { organizations: [] } },
  "/organizations/{organizationId}/members": { data: { items: [], nextCursor: null, hasMore: false } },
  "/instructor/courses": { data: { items: [], nextCursor: null, hasMore: false } },
  "/courses": { data: { items: [], nextCursor: null, hasMore: false } },
  "/users/me/enrollments": { data: { enrollments: [] } },
};

function successResponse(status: number, route?: RouteDoc) {
  const headers: Record<string, unknown> = { "x-request-id": { description: "Server-generated correlation identifier.", schema: { type: "string", format: "uuid" } } };
  if (route?.path === "/auth/login" || route?.path === "/auth/session/rotate" || route?.path === "/auth/logout") headers["Set-Cookie"] = { description: "Sets, rotates, or clears the HttpOnly session cookie. Cookie values are never included in examples." , schema: { type: "string" } };
  if (status === 204) return { description: "The operation succeeded without a response body.", headers };
  const description = status === 201 ? "The resource was created." : status === 202 ? "The request was accepted." : status === 503 ? "The dependency or operation is unavailable." : "The request succeeded.";
  const healthResponse = route?.responseKind === "health";
  const schema = healthResponse
    ? { $ref: status === 503 ? "#/components/schemas/HealthUnavailable" : route.path === "/health/ready" ? "#/components/schemas/HealthReady" : "#/components/schemas/HealthLive" }
    : { $ref: "#/components/schemas/DataEnvelope" };
  return {
    description,
    headers,
    content: { "application/json": { schema, ...(route && responseExamples[route.path] ? { example: responseExamples[route.path] } : {}) } },
  };
}

function operationFor(route: RouteDoc) {
  const pathParameters = [...route.path.matchAll(/\{([^}]+)\}/g)].map((match) => ({
    name: match[1], in: "path", required: true, schema: { type: "string", pattern: "^[a-fA-F0-9]{24}$" },
  }));
  const parameters: Record<string, unknown>[] = [...pathParameters];
  const methodUnsafe = ["post", "put", "patch", "delete"].includes(route.method);
  if (methodUnsafe) parameters.push({ name: "Origin", in: "header", required: true, description: "Must exactly match configured WEB_ORIGIN. Browsers set this automatically.", schema: { type: "string", format: "uri" } });
  if (route.query) {
    const querySchema = zodJsonSchema(zodSchemas[route.query]!);
    const properties = querySchema.properties as Record<string, Record<string, unknown>> | undefined;
    const required = new Set((querySchema.required as string[] | undefined) ?? []);
    for (const [name, schema] of Object.entries(properties ?? {})) parameters.push({ name, in: "query", required: required.has(name), schema });
  }
  if (route.path.endsWith("/access")) parameters.push({ name: "disposition", in: "query", required: false, schema: { type: "string", enum: ["inline", "attachment"], default: "inline" } });

  const responses: Record<string, unknown> = { [String(route.success ?? 200)]: successResponse(route.success ?? 200, route) };
  if (route.path === "/auth/recovery") responses["503"] = { ...errorResponse("Account recovery is unavailable because no delivery provider is configured."), content: { "application/json": { schema: { $ref: "#/components/schemas/ErrorEnvelope" }, example: { error: { code: "RECOVERY_UNAVAILABLE", message: "Account recovery is not enabled yet." } } } } };
  if (route.path === "/health/ready") responses["503"] = successResponse(503, route);
  for (const [status, description] of Object.entries({
    400: "Invalid JSON or validated request input.",
    401: "A valid authenticated session is required.",
    403: "The origin, CSRF token, MFA freshness, or permission check was rejected.",
    404: "The resource is absent or intentionally concealed.",
    500: "An unexpected error occurred; use x-request-id when contacting support.",
    503: "A required dependency or operation is unavailable.",
  })) if (!(status in responses) && route.tag !== "Health") responses[status] = errorResponse(description);
  if (route.method !== "get" && ["Courses", "Curriculum", "Learning", "Organizations"].includes(route.tag)) responses["409"] = errorResponse("The operation conflicts with the current resource state or a unique value.");
  if (route.rateLimit) responses["429"] = errorResponse("The endpoint rate limit was exceeded.");
  if (route.body) responses["413"] = errorResponse("The request body exceeds the configured JSON limit.");
  if (route.mediaUpload) responses["411"] = errorResponse("A Content-Length header is required for streamed uploads.");

  const auth = route.auth !== false;
  const uploadTypes = ["video/mp4", "application/pdf", "text/plain", "text/csv", "application/zip", "image/png", "image/jpeg", "application/vnd.openxmlformats-officedocument.wordprocessingml.document", "application/vnd.openxmlformats-officedocument.presentationml.presentation"];
  const requestBody = route.body
    ? { required: true, content: { "application/json": { schema: { $ref: `#/components/schemas/${route.body}` }, ...(requestExamples[route.body] ? { example: requestExamples[route.body] } : {}) } } }
    : route.mediaUpload
      ? { required: true, description: "Binary stream. Content-Length is required and the media type must match the upload intent.", content: Object.fromEntries(uploadTypes.map((type) => [type, { schema: { type: "string", format: "binary" } }])) }
      : undefined;
  const result: Record<string, unknown> = {
    operationId: `${route.method}${route.path.replace(/[^a-zA-Z0-9]+/g, " ").trim().split(/\s+/).map((part) => part[0]!.toUpperCase() + part.slice(1)).join("")}`,
    tags: [route.tag],
    summary: route.summary,
    ...(route.description ? { description: route.description } : {}),
    ...(parameters.length ? { parameters } : {}),
    ...(requestBody ? { requestBody } : {}),
    responses,
    ...(auth ? { security: [methodUnsafe ? { sessionCookie: [], csrfToken: [] } : { sessionCookie: [] }] } : {}),
    ...(auth && methodUnsafe ? { "x-csrf-required": true } : {}),
    ...(route.permission ? { "x-learnsphere-permission": route.permission } : {}),
    ...(route.mfa ? { "x-learnsphere-mfa-requirement": route.mfa } : {}),
    ...(route.rateLimit ? { "x-learnsphere-rate-limit": route.rateLimit } : {}),
    ...(route.tag === "Courses" && route.path.startsWith("/instructor/") ? { "x-learnsphere-access": "Course owner or organization member with course management permission." } : {}),
    ...(route.tag === "Learning" && route.path.includes("/lessons/") ? { "x-learnsphere-access": "Requires an active enrollment and lesson availability." } : {}),
  };
  return result;
}

const paths: Record<string, Record<string, unknown>> = {};
for (const route of routes) {
  const path = paths[route.path] ?? (paths[route.path] = {});
  path[route.method] = operationFor(route);
}

export const openApiDocument = {
  openapi: "3.1.0",
  info: {
    title: "LearnSphere API",
    version: "1.0.0",
    description: "Implemented LearnSphere REST API. Product routes use server-side cookie sessions; unsafe session-authenticated requests require the synchronizer CSRF token and the configured Origin. Only routes registered by the current API are included.",
  },
  servers: [{ url: "/api/v1", description: "Versioned product API" }],
  tags: ["Authentication", "Organizations", "Courses", "Curriculum", "Learning", "Media", "Health"].map((name) => ({ name })),
  paths: Object.assign(paths, {
    "/api/health": { ...paths["/api/health"], servers: [{ url: "/", description: "Unversioned health endpoint" }] },
    "/health/live": { ...paths["/health/live"], servers: [{ url: "/", description: "Unversioned health endpoint" }] },
    "/health/ready": { ...paths["/health/ready"], servers: [{ url: "/", description: "Unversioned health endpoint" }] },
  }),
  components: {
    securitySchemes: {
      sessionCookie: { type: "apiKey", in: "cookie", name: "learnsphere_session", description: "Opaque HttpOnly server-side session cookie. Production uses __Host-learnsphere_session. Never copy the cookie into a request example." },
      csrfToken: { type: "apiKey", in: "header", name: "x-csrf-token", description: "Required with the session cookie on unsafe authenticated requests. Obtain from GET /auth/csrf; tokens are session-bound." },
    },
    schemas: {
      ...Object.fromEntries(Object.entries(zodSchemas).map(([name, schema]) => [name, zodJsonSchema(schema)])),
      ErrorEnvelope: { type: "object", properties: { error: { type: "object", properties: { code: { type: "string" }, message: { type: "string" } }, required: ["code", "message"], additionalProperties: false } }, required: ["error"], additionalProperties: false, examples: [{ error: { code: "VALIDATION_ERROR", message: "Request input is invalid." } }] },
      DataEnvelope: { type: "object", properties: { data: { type: "object", additionalProperties: true } }, required: ["data"], additionalProperties: false },
      HealthLive: { type: "object", properties: { status: { type: "string", const: "ok" } }, required: ["status"], additionalProperties: false, examples: [{ status: "ok" }] },
      HealthReady: { type: "object", properties: { status: { type: "string", const: "ready" }, dependencies: { type: "object", properties: { mongodb: { type: "string", const: "ready" } }, required: ["mongodb"], additionalProperties: false } }, required: ["status", "dependencies"], additionalProperties: false, examples: [{ status: "ready", dependencies: { mongodb: "ready" } }] },
      HealthUnavailable: { type: "object", properties: { status: { type: "string", const: "not_ready" }, dependencies: { type: "object", properties: { mongodb: { type: "string", const: "unavailable" } }, required: ["mongodb"], additionalProperties: false } }, required: ["status", "dependencies"], additionalProperties: false, examples: [{ status: "not_ready", dependencies: { mongodb: "unavailable" } }] },
    },
  },
  security: [],
  externalDocs: { description: "Environment, authentication, CI, and deployment requirements", url: "https://github.com/prathamesh-pp/learnsphere/blob/main/docs/architecture/environment.md" },
} as const;

export function validateOpenApiDocument(document: unknown = openApiDocument): string[] {
  const errors: string[] = [];
  if (!document || typeof document !== "object") return ["Document must be an object."];
  const spec = document as typeof openApiDocument;
  if (!/^3\.1\.\d+$/.test(spec.openapi)) errors.push("openapi must be a 3.1.x version.");
  if (!spec.info?.title || !spec.info.version || !spec.paths || typeof spec.paths !== "object") errors.push("Document requires info and paths.");
  const verbs = new Set(["get", "post", "put", "patch", "delete", "options", "head", "trace"]);
  for (const [path, pathItem] of Object.entries(spec.paths ?? {})) {
    if (!path.startsWith("/")) errors.push(`Path must start with slash: ${path}`);
    if (!pathItem || typeof pathItem !== "object") { errors.push(`Path item is invalid: ${path}`); continue; }
    for (const [method, value] of Object.entries(pathItem)) {
      if (method === "servers") continue;
      if (!verbs.has(method)) { errors.push(`Unsupported path item key ${method} at ${path}`); continue; }
      const operation = value as { responses?: Record<string, unknown>; parameters?: Array<{ name?: string; in?: string; required?: boolean }>; requestBody?: unknown; security?: Array<Record<string, unknown>> };
      if (!operation.responses || !Object.keys(operation.responses).length) errors.push(`Operation needs responses: ${method.toUpperCase()} ${path}`);
      for (const match of path.matchAll(/\{([^}]+)\}/g)) {
        if (!operation.parameters?.some((parameter) => parameter.in === "path" && parameter.name === match[1] && parameter.required)) errors.push(`Missing required path parameter ${match[1]}: ${method.toUpperCase()} ${path}`);
      }
      for (const requirement of operation.security ?? []) for (const name of Object.keys(requirement)) {
        if (!(name in spec.components.securitySchemes)) errors.push(`Unknown security scheme ${name}: ${method.toUpperCase()} ${path}`);
      }
    }
  }
  const schemas = spec.components.schemas as Record<string, unknown>;
  const visitRefs = (value: unknown, location: string) => {
    if (Array.isArray(value)) value.forEach((item, index) => visitRefs(item, `${location}[${index}]`));
    else if (value && typeof value === "object") for (const [key, child] of Object.entries(value)) {
      if (key === "$ref" && typeof child === "string" && child.startsWith("#/components/schemas/") && !(child.slice("#/components/schemas/".length) in schemas)) errors.push(`Unresolved schema reference ${child} at ${location}`);
      else visitRefs(child, `${location}.${key}`);
    }
  };
  visitRefs(spec.paths, "paths");
  return errors;
}

export function getDocumentedRouteKeys(): Set<string> {
  const keys = new Set<string>();
  for (const [path, operations] of Object.entries(openApiDocument.paths)) for (const method of Object.keys(operations)) {
    if (["servers"].includes(method)) continue;
    keys.add(`${method.toUpperCase()} ${path}`);
  }
  return keys;
}
