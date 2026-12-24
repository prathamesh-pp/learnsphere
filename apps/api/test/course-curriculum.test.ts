import assert from "node:assert/strict";
import test from "node:test";
import { coursePricingSchema, createLessonSchema, lessonMoveSchema, marketplaceQuerySchema, sectionOrderSchema, sectionSchema, updateSectionSchema } from "../src/validators/course.validators.js";

test("section inputs trim labels and apply the empty description default", () => {
  assert.deepEqual(sectionSchema.parse({ title: "  Foundations  " }), { title: "Foundations", description: "", requiredForCompletion: false });
  assert.equal(sectionSchema.safeParse({ title: "   " }).success, false);
  assert.equal(updateSectionSchema.safeParse({}).success, false);
});

test("marketplace query accepts an unfiltered catalog while preserving strict nonempty filter rules", () => {
  assert.deepEqual(marketplaceQuerySchema.parse({}), { sort: "newest", page: 1, limit: 12 });
  assert.equal(marketplaceQuerySchema.safeParse({ language: "" }).success, false);
  assert.equal(marketplaceQuerySchema.safeParse({ instructor: "" }).success, false);
  assert.equal(marketplaceQuerySchema.safeParse({ unexpected: "value" }).success, false);
});

test("section ordering requires distinct stable IDs", () => {
  const validId = "a".repeat(24);
  assert.equal(sectionOrderSchema.safeParse({ sectionIds: [validId] }).success, true);
  assert.equal(sectionOrderSchema.safeParse({ sectionIds: [validId, validId] }).success, false);
  assert.equal(sectionOrderSchema.safeParse({ sectionIds: ["bad"] }).success, false);
});

test("lesson movement accepts a nullable section and a bounded target position", () => {
  const validId = "b".repeat(24);
  assert.equal(lessonMoveSchema.safeParse({ sectionId: null, position: 0 }).success, true);
  assert.equal(lessonMoveSchema.safeParse({ sectionId: validId, position: 199 }).success, true);
  assert.equal(lessonMoveSchema.safeParse({ sectionId: validId, position: 200 }).success, false);
  assert.equal(lessonMoveSchema.safeParse({ sectionId: "unknown", position: 0 }).success, false);
});

test("lesson creation may reference only a well-formed section ID", () => {
  const lesson = { title: "Lesson", description: "", contentType: "text", content: "Body", resourceLinks: [], estimatedDurationMinutes: 10 };
  assert.equal(createLessonSchema.safeParse({ ...lesson, sectionId: "c".repeat(24) }).success, true);
  assert.equal(createLessonSchema.safeParse({ ...lesson, sectionId: "wrong" }).success, false);
  assert.equal(createLessonSchema.safeParse({ ...lesson, sectionId: "d".repeat(24), unexpected: true }).success, false);
});

test("course pricing uses integer paise and validates offer windows", () => {
  const base = { mode: "PAID", pricePaise: 12000, originalPricePaise: 15000, offerStartsAt: null, offerEndsAt: null, refundWindowDays: 7, available: true };
  assert.equal(coursePricingSchema.safeParse(base).success, true);
  assert.equal(coursePricingSchema.safeParse({ ...base, mode: "FREE", pricePaise: 100 }).success, false);
  assert.equal(coursePricingSchema.safeParse({ ...base, offerStartsAt: "2026-01-01T00:00:00.000Z", offerEndsAt: "2025-01-01T00:00:00.000Z" }).success, false);
  assert.equal(coursePricingSchema.safeParse({ ...base, originalPricePaise: null, offerStartsAt: "2026-01-01T00:00:00.000Z" }).success, false);
});

test("marketplace filters validate currency bounds, pagination and instructor names", () => {
  assert.equal(marketplaceQuerySchema.safeParse({ minPricePaise: 100, maxPricePaise: 200, instructor: "Ada Lovelace", page: 2, limit: 12 }).success, true);
  assert.equal(marketplaceQuerySchema.safeParse({ minPricePaise: 300, maxPricePaise: 200 }).success, false);
  assert.equal(marketplaceQuerySchema.safeParse({ instructor: "A" }).success, false);
});
