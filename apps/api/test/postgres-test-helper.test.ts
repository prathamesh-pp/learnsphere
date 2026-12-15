import assert from "node:assert/strict";
import test from "node:test";
import { requirePostgresTestUrl, uniqueTestEmail } from "./integration/postgres-test-helper.js";

const environmentName = "PG_COURSE_TEST_URL";
const localTestUrl = "postgresql://learnsphere_test:unit-test-password@127.0.0.1:5433/learnsphere_identity_test";

function withTestUrl<T>(url: string | undefined, callback: () => T): T {
  const previousUrl = process.env[environmentName];
  if (url === undefined) {
    delete process.env[environmentName];
  } else {
    process.env[environmentName] = url;
  }

  try {
    return callback();
  } finally {
    if (previousUrl === undefined) {
      delete process.env[environmentName];
    } else {
      process.env[environmentName] = previousUrl;
    }
  }
}

function assertRejected(url: string) {
  withTestUrl(url, () => {
    assert.throws(() => requirePostgresTestUrl(environmentName), (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.doesNotMatch(error.message, /unit-test-password|postgresql:\/\//);
      assert.doesNotMatch(error.message, new RegExp(url.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
      return true;
    });
  });
}

test("accepts the isolated local PostgreSQL URL with or without schema=public", () => {
  assert.equal(withTestUrl(localTestUrl, () => requirePostgresTestUrl(environmentName)), localTestUrl);
  const urlWithSchema = `${localTestUrl}?schema=public`;
  assert.equal(withTestUrl(urlWithSchema, () => requirePostgresTestUrl(environmentName)), urlWithSchema);
  const urlWithEncodedSchema = `${localTestUrl}?schema=%70ublic`;
  assert.equal(withTestUrl(urlWithEncodedSchema, () => requirePostgresTestUrl(environmentName)), urlWithEncodedSchema);
});

test("rejects connection-target query overrides", () => {
  for (const query of [
    "host=example.com",
    "port=5432",
    "user=other_user",
    "database=other_database",
    "db=other_database",
  ]) {
    assertRejected(`${localTestUrl}?${query}`);
  }
});

test("rejects URL-encoded connection-target overrides", () => {
  for (const query of [
    "%68ost=example.com",
    "%70ort=5432",
    "%75ser=other_user",
    "%64atabase=other_database",
    "host=%65xample.com",
    "schema=public%26host%3Dexample.com",
  ]) {
    assertRejected(`${localTestUrl}?${query}`);
  }
});

test("rejects unsupported, duplicate, or non-public query parameters", () => {
  for (const query of [
    "options=-csearch_path=other",
    "sslmode=require",
    "schema=other",
    "schema=public&schema=public",
  ]) {
    assertRejected(`${localTestUrl}?${query}`);
  }
});

test("rejects invalid URLs without exposing credentials or the URL", () => {
  const invalidUrl = "postgresql://learnsphere_test:unit-test-password@[";
  assertRejected(invalidUrl);
});

test("preserves the isolated host, port, user, database, and required-variable checks", () => {
  for (const url of [
    localTestUrl.replace("127.0.0.1", "example.com"),
    localTestUrl.replace(":5433/", ":5432/"),
    localTestUrl.replace("learnsphere_test:", "other_user:"),
    localTestUrl.replace("learnsphere_identity_test", "other_database"),
  ]) {
    assertRejected(url);
  }

  withTestUrl(undefined, () => {
    assert.throws(() => requirePostgresTestUrl(environmentName), /must explicitly target the isolated local/);
  });
});

test("normalizes fixture labels into unique email-safe local parts", () => {
  const firstEmail = uniqueTestEmail("Course Owner / Cohort");
  const secondEmail = uniqueTestEmail("Course Owner / Cohort");

  assert.match(firstEmail, /^course-owner-cohort-[0-9a-f-]{36}@example\.test$/);
  assert.notEqual(firstEmail, secondEmail);
});
