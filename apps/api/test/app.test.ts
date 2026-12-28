import assert from "node:assert/strict";
import { once } from "node:events";
import test from "node:test";
import type { Server } from "node:http";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createApp } from "../src/app.js";
import { loadConfig } from "../src/config/env.js";
import { sha256 } from "../src/security/auth-crypto.js";
import type { PrismaIdentityService } from "../src/services/prisma-identity.service.js";
import { getDocumentedRouteKeys, openApiDocument, validateOpenApiDocument } from "../src/openapi/document.js";

const config = loadConfig({
  NODE_ENV: "test",
  DATABASE_URL: "postgresql://test:test@127.0.0.1:5432/lms_platform_test",
  WEB_ORIGIN: "http://localhost:5173",
  MFA_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString("base64url"),
});

test("OpenAPI document is structurally valid and covers every registered route", () => {
  assert.deepEqual(validateOpenApiDocument(), []);
  assert.equal(openApiDocument.openapi, "3.1.0");
  const routeDirectory = fileURLToPath(new URL("../src/routes/", import.meta.url));
  const documented = getDocumentedRouteKeys();
  const actual = new Set<string>();
  const missing: string[] = [];
  const routeFiles = [...readdirSync(routeDirectory).filter((name) => name.endsWith(".routes.ts")).map((name) => ({ name, path: `routes/${name}`, mountedPrefix: undefined as string | undefined })), { name: "jobs.routes.ts", path: "modules/jobs/jobs.routes.ts", mountedPrefix: "/api/v1" }];
  const appComposition = readFileSync(new URL("../src/app.ts", import.meta.url), "utf8");

  for (const { name: file, path, mountedPrefix } of routeFiles) {
    const routerName = file.replace(".routes.ts", "");
    const factoryName = `create${routerName.split("-").map((part) => `${part[0]!.toUpperCase()}${part.slice(1)}`).join("")}Router`;
    assert.match(appComposition, new RegExp(`app\\.use\\([^;]*${factoryName}`), `${file} must be mounted by the application`);
    const source = readFileSync(new URL(`../src/${path}`, import.meta.url), "utf8");
    const routePattern = /\b(router|authenticated|auth)\.(get|post|put|patch|delete)\s*\(\s*["']([^"']+)["']/g;
    for (const match of source.matchAll(routePattern)) {
      const prefix = mountedPrefix ?? (file === "auth.routes.ts" ? "/api/v1/auth" : file === "payment-webhook.routes.ts" ? "/api/v1/payments/webhooks/razorpay" : match[1] === "auth" || ["course.routes.ts", "organization.routes.ts", "assessment.routes.ts", "marketplace.routes.ts", "payment.routes.ts"].includes(file) ? "/api/v1" : "");
      const rawPath = file === "payment-webhook.routes.ts" ? "" : match[3];
      const actualPath = `${prefix}${rawPath}`.replace(/:([A-Za-z][A-Za-z0-9_]*)/g, "{$1}").replace(/\/$/, "");
      const openApiPath = actualPath.startsWith("/api/v1/") ? actualPath.slice("/api/v1".length) : actualPath;
      const key = `${match[2]!.toUpperCase()} ${openApiPath}`;
      actual.add(key);
      if (!documented.has(key)) missing.push(`${file}: ${key}`);
    }
  }

  assert.deepEqual(missing, [], `Undocumented registered routes: ${missing.join(", ")}`);
  assert.deepEqual([...documented].filter((key) => !actual.has(key)), [], "OpenAPI must not contain routes that are not registered.");
});

test("interactive API docs and the generated specification are served outside production", async () => {
  await withHttpServer(async (baseUrl) => {
    const docs = await fetch(`${baseUrl}/api/docs`);
    assert.equal(docs.status, 200);
    assert.match(docs.headers.get("content-type") ?? "", /text\/html/);
    assert.match(await docs.text(), /Interactive reference/);

    const response = await fetch(`${baseUrl}/api/openapi.json`);
    assert.equal(response.status, 200);
    const document = await response.json() as typeof openApiDocument;
    assert.equal(document.openapi, "3.1.0");
    assert.ok("/auth/login" in document.paths);
  });
});

test("interactive API docs are not mounted in production", async () => {
  const productionConfig = { ...config, nodeEnv: "production" as const };
  const server = createApp(productionConfig, { checkDatabaseReady: async () => true }).listen(0) as Server;
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  try {
    const response = await fetch(`http://127.0.0.1:${address.port}/api/docs`);
    assert.equal(response.status, 404);
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
      server.closeIdleConnections();
    });
  }
});

async function withHttpServer(run: (baseUrl: string) => Promise<void>): Promise<void> {
  const app = createApp(config, { checkDatabaseReady: async () => true });
  const server = app.listen(0) as Server;
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");

  try {
    await run(`http://127.0.0.1:${address.port}`);
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
      server.closeIdleConnections();
    });
  }
}

test("development CORS accepts both local frontend hosts while production stays explicitly configured", async () => {
  const developmentConfig = { ...config, nodeEnv: "development" as const, webOrigin: "http://127.0.0.1:5173" };
  const developmentServer = createApp(developmentConfig, { checkDatabaseReady: async () => true }).listen(0) as Server;
  await once(developmentServer, "listening");
  const developmentAddress = developmentServer.address();
  assert.ok(developmentAddress && typeof developmentAddress !== "string");
  try {
    for (const origin of ["http://localhost:5173", "http://127.0.0.1:5173"]) {
      const response: globalThis.Response = await fetch(`http://127.0.0.1:${developmentAddress.port}/api/v1/marketplace/courses`, {
        method: "OPTIONS",
        headers: { origin, "access-control-request-method": "GET" },
      });
      assert.equal(response.headers.get("access-control-allow-origin"), origin);
      assert.equal(response.headers.get("access-control-allow-credentials"), "true");
    }
    const untrusted = await fetch(`http://127.0.0.1:${developmentAddress.port}/api/v1/marketplace/courses`, {
      method: "OPTIONS",
      headers: { origin: "http://localhost.attacker.test:5173", "access-control-request-method": "GET" },
    });
    assert.equal(untrusted.headers.get("access-control-allow-origin"), null);
  } finally {
    await new Promise<void>((resolve, reject) => {
      developmentServer.close((error) => error ? reject(error) : resolve());
      developmentServer.closeIdleConnections();
    });
  }

  const productionConfig = { ...config, nodeEnv: "production" as const, webOrigin: "https://trusted.example" };
  const productionServer = createApp(productionConfig, { checkDatabaseReady: async () => true }).listen(0) as Server;
  await once(productionServer, "listening");
  const productionAddress = productionServer.address();
  assert.ok(productionAddress && typeof productionAddress !== "string");
  try {
    const trusted = await fetch(`http://127.0.0.1:${productionAddress.port}/api/v1/marketplace/courses`, {
      method: "OPTIONS",
      headers: { origin: "https://trusted.example", "access-control-request-method": "GET" },
    });
    assert.equal(trusted.headers.get("access-control-allow-origin"), "https://trusted.example");
    const localOrigin = await fetch(`http://127.0.0.1:${productionAddress.port}/api/v1/marketplace/courses`, {
      method: "OPTIONS",
      headers: { origin: "http://localhost:5173", "access-control-request-method": "GET" },
    });
    assert.equal(localOrigin.headers.get("access-control-allow-origin"), null);
  } finally {
    await new Promise<void>((resolve, reject) => {
      productionServer.close((error) => error ? reject(error) : resolve());
      productionServer.closeIdleConnections();
    });
  }
});

test("createApp is importable and liveness endpoints do not depend on PostgreSQL", async () => {
  let readinessChecks = 0;
  const app = createApp(config, {
    checkDatabaseReady: async () => {
      readinessChecks += 1;
      return false;
    },
  });
  const server = app.listen(0) as Server;
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");

  try {
    for (const path of ["/api/health", "/health/live"]) {
      const response: globalThis.Response = await fetch(`http://127.0.0.1:${address.port}${path}`);
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), { status: "ok" });
    }
    assert.equal(readinessChecks, 0);
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
      server.closeIdleConnections();
    });
  }
});

test("readiness returns 200 only when configured databases are available", async () => {
  await withHttpServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/health/ready`);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      status: "ready",
      dependencies: { postgresql: "ready" },
    });
  });

  const unavailableApp = createApp(config, { checkDatabaseReady: async () => false });
  const server = unavailableApp.listen(0) as Server;
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");

  try {
    const response = await fetch(`http://127.0.0.1:${address.port}/health/ready`);
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), {
      status: "not_ready",
      dependencies: { postgresql: "unavailable" },
    });
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
      server.closeIdleConnections();
    });
  }
});

test("readiness hides dependency error details", async () => {
  const app = createApp(config, {
    checkDatabaseReady: async () => {
      throw new Error("database connection failed: diagnostic marker");
    },
  });
  const server = app.listen(0) as Server;
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");

  try {
    const response = await fetch(`http://127.0.0.1:${address.port}/health/ready`);
    const body = await response.text();
    assert.equal(response.status, 503);
    assert.doesNotMatch(body, /diagnostic marker/);
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
      server.closeIdleConnections();
    });
  }
});

test("unexpected HTTP failures use the request ID and log no error message", async () => {
  const app = createApp(config, {
    checkDatabaseReady: async () => true,
    resolveSession: (_request, _response, next) => next(new Error("sensitive internal detail")),
  });
  const server = app.listen(0) as Server;
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const originalError = console.error;
  let logLine = "";
  console.error = (value?: unknown) => { logLine = String(value); };

  try {
    const response = await fetch(`http://127.0.0.1:${address.port}/unexpected`);
    assert.equal(response.status, 500);
    assert.deepEqual(await response.json(), { error: { code: "INTERNAL_ERROR", message: "An unexpected error occurred." } });
    const requestId = response.headers.get("x-request-id");
    assert.ok(requestId);
    assert.deepEqual(JSON.parse(logLine), {
      level: "error",
      event: "http.unhandled_error",
      requestId,
      method: "GET",
      status: 500,
    });
    assert.doesNotMatch(logLine, /sensitive internal detail/);
  } finally {
    console.error = originalError;
    await new Promise<void>((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
      server.closeIdleConnections();
    });
  }
});

test("auth API rejects untrusted origins and role self-assignment before persistence", async () => {
  await withHttpServer(async (baseUrl) => {
    const originRejected = await fetch(`${baseUrl}/api/v1/auth/register`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: "http://localhost:5173.attacker.test" },
      body: JSON.stringify({ email: "user@example.com", displayName: "User", password: "a-long-enough-password" }),
    });
    assert.equal(originRejected.status, 403);

    const roleRejected = await fetch(`${baseUrl}/api/v1/auth/register`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: "http://localhost:5173" },
      body: JSON.stringify({ email: "user@example.com", displayName: "User", password: "a-long-enough-password", role: "PLATFORM_ADMIN" }),
    });
    assert.equal(roleRejected.status, 400);
    const body = await roleRejected.text();
    assert.doesNotMatch(body, /PLATFORM_ADMIN|password|secret/);
  });
});

test("student registration accepts both local development origins and rejects untrusted origins", async () => {
  const registrations: string[] = [];
  const identityService = {
    register: async (input: { email: string }) => { registrations.push(input.email); },
  } as unknown as PrismaIdentityService;
  const app = createApp(config, { checkDatabaseReady: async () => true, identityService });
  const server = app.listen(0) as Server;
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");

  try {
    for (const [index, origin] of ["http://localhost:5173", "http://127.0.0.1:5173"].entries()) {
      const response: globalThis.Response = await fetch(`http://127.0.0.1:${address.port}/api/v1/auth/register`, {
        method: "POST",
        headers: { "content-type": "application/json", origin },
        body: JSON.stringify({ email: `student-${index}@example.com`, displayName: "Student", password: "a-long-enough-password" }),
      });
      assert.equal(response.status, 202);
      assert.equal(response.headers.get("access-control-allow-origin"), origin);
    }

    const untrusted = await fetch(`http://127.0.0.1:${address.port}/api/v1/auth/register`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: "http://localhost.attacker.test:5173" },
      body: JSON.stringify({ email: "attacker@example.com", displayName: "Student", password: "a-long-enough-password" }),
    });
    assert.equal(untrusted.status, 403);
    assert.deepEqual(await untrusted.json(), { error: { code: "ORIGIN_REJECTED", message: "Request origin is not allowed." } });
    assert.deepEqual(registrations, ["student-0@example.com", "student-1@example.com"]);
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
      server.closeIdleConnections();
    });
  }
});

test("new student registration sets an authenticated session cookie with the generic acceptance response", async () => {
  const identityService = {
    register: async () => ({ token: "a".repeat(43), expiresAt: new Date(Date.now() + 30 * 60 * 1000) }),
  } as unknown as PrismaIdentityService;
  const app = createApp(config, { checkDatabaseReady: async () => true, identityService });
  const server = app.listen(0) as Server;
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  try {
    const response = await fetch(`http://127.0.0.1:${address.port}/api/v1/auth/register`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: "http://localhost:5173" },
      body: JSON.stringify({ email: "new-student@example.com", displayName: "New Student", password: "new-student-password-long" }),
    });
    assert.equal(response.status, 202);
    assert.deepEqual(await response.json(), { data: { message: "If the address is eligible, registration has been accepted." } });
    assert.match(response.headers.get("set-cookie") ?? "", /^learnsphere_session=a{43};.*HttpOnly;.*SameSite=Lax/);
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
      server.closeIdleConnections();
    });
  }
});

test("request validation returns one generic error envelope", async () => {
  await withHttpServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/v1/auth/register`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: "http://localhost:5173" },
      body: JSON.stringify({ email: "not-an-email", displayName: "", password: "short" }),
    });
    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), { error: { code: "VALIDATION_ERROR", message: "Request input is invalid." } });
  });
});

test("recovery remains non-enumerating when delivery provider is unconfigured", async () => {
  await withHttpServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/v1/auth/recovery`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: "http://localhost:5173" },
      body: JSON.stringify({ email: "unknown@example.com" }),
    });
    assert.equal(response.status, 202);
    const body = await response.text();
    assert.match(body, /If an account exists for that email, recovery instructions have been sent/);
    assert.doesNotMatch(body, /unknown@example.com|secret|token/);
  });
});

test("malformed JSON receives a sanitized client error", async () => {
  await withHttpServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/v1/auth/register`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: "http://localhost:5173" },
      body: "{\"password\":\"sensitive-value\"",
    });
    assert.equal(response.status, 400);
    const body = await response.text();
    assert.match(body, /INVALID_JSON/);
    assert.doesNotMatch(body, /sensitive-value|stack|SyntaxError/);
  });
});

test("actual authenticated logout route enforces exact Origin and synchronizer CSRF", async () => {
  const csrfToken = "a".repeat(43);
  const cookieToken = "b".repeat(43);
  let revokedToken: string | undefined;
  const identityService = { revoke: async (token: string) => { revokedToken = token; } } as unknown as PrismaIdentityService;
  const resolver = (request: import("express").Request, _response: import("express").Response, next: import("express").NextFunction) => {
    if (request.headers.cookie?.includes(cookieToken)) {
      request.authContext = { userId: "a".repeat(24), sessionId: "b".repeat(24), csrfTokenHash: sha256(csrfToken), mfaVerified: false };
    }
    next();
  };
  const app = createApp(config, { checkDatabaseReady: async () => true, resolveSession: resolver, identityService });
  const server = app.listen(0) as Server;
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const baseUrl = `http://127.0.0.1:${address.port}`;
  const cookieHeaders = { cookie: `learnsphere_session=${cookieToken}` };
  try {
    for (const origin of [undefined, "null", "http://localhost:5173/path", "http://evil.example"]) {
      const response = await fetch(`${baseUrl}/api/v1/auth/logout`, { method: "POST", headers: { ...cookieHeaders, ...(origin !== undefined ? { origin } : {}) } });
      assert.equal(response.status, 403);
    }
    for (const csrf of [undefined, "invalid-token"]) {
      const response = await fetch(`${baseUrl}/api/v1/auth/logout`, {
        method: "POST", headers: { ...cookieHeaders, origin: "http://localhost:5173", ...(csrf ? { "x-csrf-token": csrf } : {}) },
      });
      assert.equal(response.status, 403);
    }
    const valid = await fetch(`${baseUrl}/api/v1/auth/logout`, {
      method: "POST", headers: { ...cookieHeaders, origin: "http://localhost:5173", "x-csrf-token": csrfToken },
    });
    assert.equal(valid.status, 204);
    assert.equal(revokedToken, cookieToken);

    for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
      const response = await fetch(`${baseUrl}/future/protected-mutation`, { method, headers: { ...cookieHeaders, origin: "http://localhost:5173" } });
      assert.equal(response.status, 403, `${method} must be rejected before future route dispatch without CSRF`);
    }
  } finally {
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    server.closeIdleConnections();
  }
});
