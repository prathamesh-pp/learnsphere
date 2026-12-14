import { randomUUID } from "node:crypto";
import { getPrismaClient } from "../../src/config/prisma-client.js";

export function requirePostgresTestUrl(environmentName: "PG_IDENTITY_TEST_URL" | "PG_ORGANIZATION_TEST_URL" | "PG_COURSE_TEST_URL") {
  const databaseUrl = process.env[environmentName];
  if (!databaseUrl) throw new Error(`${environmentName} must explicitly target the isolated local learnsphere_identity_test database.`);
  const parsed = new URL(databaseUrl);
  const databaseName = parsed.pathname.replace(/^\//, "");
  if (
    parsed.protocol !== "postgresql:" ||
    !["localhost", "127.0.0.1", "::1"].includes(parsed.hostname) ||
    parsed.port !== "5433" ||
    parsed.username !== "learnsphere_test" ||
    databaseName !== "learnsphere_identity_test"
  ) {
    throw new Error("PostgreSQL integration tests only permit the local learnsphere_test role and isolated learnsphere_identity_test database on port 5433.");
  }
  return databaseUrl;
}

export function createPostgresTestPrisma(environmentName: "PG_IDENTITY_TEST_URL" | "PG_ORGANIZATION_TEST_URL" | "PG_COURSE_TEST_URL") {
  return getPrismaClient(requirePostgresTestUrl(environmentName));
}

export function uniqueTestEmail(prefix: string) {
  return `${prefix}-${randomUUID()}@example.test`;
}
