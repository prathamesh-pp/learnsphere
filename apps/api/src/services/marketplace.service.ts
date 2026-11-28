import mongoose, { type PipelineStage } from "mongoose";
import { CourseModel } from "../models/course.model.js";
import { EnrollmentModel } from "../models/enrollment.model.js";
import { OrganizationModel } from "../models/organization.model.js";
import { UserModel } from "../models/user.model.js";

export class MarketplaceError extends Error { constructor(readonly status: number, readonly code: string) { super(code); } }
function activePrice(pricing: any, now = new Date()) {
  if (!pricing || pricing.mode !== "PAID") return { ...pricing, mode: "FREE", currentPricePaise: 0, currency: "INR" };
  const offerActive = pricing.originalPricePaise !== null && pricing.originalPricePaise > pricing.pricePaise
    && (!pricing.offerStartsAt || pricing.offerStartsAt <= now) && (!pricing.offerEndsAt || pricing.offerEndsAt > now);
  const scheduledFuture = pricing.originalPricePaise !== null && pricing.offerStartsAt && pricing.offerStartsAt > now;
  return { ...pricing, currentPricePaise: scheduledFuture ? pricing.originalPricePaise : pricing.pricePaise, onOffer: Boolean(offerActive), currency: "INR" };
}
const safeCourse = (course: any, organization: any, instructor: any) => ({
  id: String(course._id), title: course.title, slug: course.slug, shortDescription: course.shortDescription, description: course.description,
  learningObjectives: course.learningObjectives, prerequisites: course.prerequisites, category: course.category, subcategory: course.subcategory ?? "",
  difficulty: course.difficulty, language: course.language, thumbnailReference: course.thumbnailReference ?? null,
  estimatedDurationMinutes: course.estimatedDurationMinutes, tags: course.tags, publishedAt: course.publishedAt,
  organizationName: organization.name, instructor: { displayName: instructor?.displayName ?? "LearnSphere Instructor" }, pricing: activePrice(course.pricing),
  refundPolicy: { windowDays: course.pricing?.refundWindowDays ?? 0, description: course.pricing?.refundWindowDays ? `Refund requests are accepted within ${course.pricing.refundWindowDays} days of payment; approval is subject to review.` : "This course has no self-service refund window." },
});
function validObjectId(id: string) { if (!mongoose.isValidObjectId(id)) throw new MarketplaceError(404, "NOT_FOUND"); return new mongoose.Types.ObjectId(id); }
async function visibleTenantIds() {
  const rows = await OrganizationModel.find({ status: "active", "settings.marketplaceVisible": { $ne: false } }).select("_id").lean();
  return rows.map((row) => row._id);
}
export async function listMarketplaceCourses(filters: { q?: string; category?: string; subcategory?: string; difficulty?: string; language?: string; instructor?: string; instructorId?: string; minPricePaise?: number; maxPricePaise?: number; sort: string; page: number; limit: number }) {
  const tenantIds = await visibleTenantIds(); if (!tenantIds.length) return { items: [], page: filters.page, limit: filters.limit, total: 0, pages: 0 };
  const query: Record<string, any> = { tenantId: { $in: tenantIds }, ownerScope: "organization", status: "published", "pricing.available": { $ne: false } };
  if (filters.category) query.category = filters.category;
  if (filters.subcategory) query.subcategory = filters.subcategory;
  if (filters.difficulty) query.difficulty = filters.difficulty;
  if (filters.language) query.language = filters.language;
  if (filters.instructorId) query.ownerId = validObjectId(filters.instructorId);
  if (filters.instructor) { const rx = new RegExp(filters.instructor.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i"); const instructors = await UserModel.find({ displayName: rx, status: "active" }).select("_id").limit(100).lean(); query.ownerId = { $in: instructors.map((user) => user._id) }; }
  if (filters.q) { const rx = new RegExp(filters.q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i"); query.$or = [{ title: rx }, { shortDescription: rx }, { description: rx }, { category: rx }, { tags: rx }]; }
  const now = new Date();
  const offerStartsLater = { $and: [{ $ne: [{ $ifNull: ["$pricing.offerStartsAt", null] }, null] }, { $gt: ["$pricing.offerStartsAt", now] }] };
  const offerIsActive = { $and: [{ $ne: [{ $ifNull: ["$pricing.originalPricePaise", null] }, null] }, { $gt: ["$pricing.originalPricePaise", "$pricing.pricePaise"] }, { $or: [{ $eq: [{ $ifNull: ["$pricing.offerEndsAt", null] }, null] }, { $gt: ["$pricing.offerEndsAt", now] }] }] };
  const effectivePrice = { $cond: [{ $ne: ["$pricing.mode", "PAID"] }, 0, { $cond: [offerStartsLater, { $ifNull: ["$pricing.originalPricePaise", "$pricing.pricePaise"] }, { $cond: [offerIsActive, "$pricing.pricePaise", { $ifNull: ["$pricing.originalPricePaise", "$pricing.pricePaise"] }] }] }] };
  const pipeline: PipelineStage[] = [{ $match: query }, { $addFields: { effectivePricePaise: effectivePrice } }];
  if (filters.q) {
    const escaped = filters.q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    pipeline.push({ $addFields: { searchRank: { $cond: [{ $regexMatch: { input: "$title", regex: `^${escaped}$`, options: "i" } }, 4, { $cond: [{ $regexMatch: { input: "$title", regex: escaped, options: "i" } }, 3, { $cond: [{ $regexMatch: { input: "$shortDescription", regex: escaped, options: "i" } }, 2, 1] }] }] } } } as PipelineStage.AddFields);
  }
  const effectivePriceMatch: Record<string, number> = {};
  if (filters.minPricePaise !== undefined) effectivePriceMatch.$gte = filters.minPricePaise;
  if (filters.maxPricePaise !== undefined) effectivePriceMatch.$lte = filters.maxPricePaise;
  if (Object.keys(effectivePriceMatch).length) pipeline.push({ $match: { effectivePricePaise: effectivePriceMatch } });
  const sort: Record<string, 1 | -1> = filters.sort === "price_asc" ? { effectivePricePaise: 1, _id: 1 } : filters.sort === "price_desc" ? { effectivePricePaise: -1, _id: -1 } : filters.sort === "relevance" && filters.q ? { searchRank: -1, publishedAt: -1, _id: -1 } : { publishedAt: -1, _id: -1 };
  pipeline.push({ $facet: { results: [{ $sort: sort }, { $skip: (filters.page - 1) * filters.limit }, { $limit: filters.limit }], metadata: [{ $count: "total" }] } });
  const [page]: any[] = await CourseModel.aggregate(pipeline);
  const courses: any[] = page?.results ?? []; const count = page?.metadata?.[0]?.total ?? 0;
  const [organizations, instructors] = await Promise.all([
    OrganizationModel.find({ _id: { $in: courses.map((course) => course.tenantId) } }).select("name").lean(),
    UserModel.find({ _id: { $in: courses.map((course) => course.ownerId) }, status: "active" }).select("displayName").lean(),
  ]);
  const orgs = new Map(organizations.map((org) => [String(org._id), org])); const people = new Map(instructors.map((person) => [String(person._id), person]));
  const items = courses.map((course) => safeCourse(course, orgs.get(String(course.tenantId)) ?? { name: "LearnSphere" }, people.get(String(course.ownerId))));
  return { items, page: filters.page, limit: filters.limit, total: count, pages: Math.ceil(count / filters.limit) };
}
export async function getMarketplaceCourse(courseId: string, actorId?: string) {
  const id = validObjectId(courseId); const tenants = await visibleTenantIds();
  const course = await CourseModel.findOne({ _id: id, tenantId: { $in: tenants }, ownerScope: "organization", status: "published", "pricing.available": { $ne: false } }).lean();
  if (!course?.tenantId) throw new MarketplaceError(404, "NOT_FOUND");
  const [organization, instructor, lessons, enrollment] = await Promise.all([
    OrganizationModel.findOne({ _id: course.tenantId, status: "active" }).select("name").lean(),
    UserModel.findOne({ _id: course.ownerId, status: "active" }).select("displayName").lean(),
    (await import("../models/lesson.model.js")).LessonModel.find({ tenantId: course.tenantId, courseId: course._id, status: "published" }).select("sectionId title description contentType estimatedDurationMinutes position").sort({ position: 1 }).lean(),
    actorId ? EnrollmentModel.findOne({ tenantId: course.tenantId, courseId: course._id, studentId: validObjectId(actorId), status: { $in: ["active", "completed"] } }).select("_id status").lean() : null,
  ]);
  if (!organization) throw new MarketplaceError(404, "NOT_FOUND");
  const safeLessons = lessons.map((lesson: any) => ({ id: String(lesson._id), sectionId: lesson.sectionId ? String(lesson.sectionId) : null, title: lesson.title, description: lesson.description, contentType: lesson.contentType, estimatedDurationMinutes: lesson.estimatedDurationMinutes, position: lesson.position }));
  const sections = course.sections.filter((section: any) => section.status === "published").map((section: any) => ({ id: String(section._id), title: section.title, description: section.description, position: section.position }));
  return { course: safeCourse(course, organization, instructor), lessons: safeLessons, sections, enrollment: enrollment ? { id: String(enrollment._id), status: enrollment.status } : null };
}
