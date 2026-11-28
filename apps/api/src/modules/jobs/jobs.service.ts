import mongoose, { Types } from "mongoose";
import { AuditEventModel } from "../../models/audit-event.model.js";
import { OrganizationMembershipModel } from "../../models/organization-membership.model.js";
import { OrganizationModel } from "../../models/organization.model.js";
import { SocialNotificationModel, SocialNotificationPreferenceModel, SocialProfileModel } from "../../models/community.model.js";
import { UserModel } from "../../models/user.model.js";
import { rolesAllow } from "../../services/organization.service.js";
import { JobApplicationEventModel, JobApplicationModel, JobApplicationNoteModel, JobCompanyProfileModel, JobInterviewModel, JobListingModel, SavedJobModel } from "./jobs.model.js";

export class JobsError extends Error { constructor(readonly status: 400 | 403 | 404 | 409 | 422, readonly code: string) { super(code); } }
const objectId = (value: string) => { if (!/^[a-f\d]{24}$/i.test(value)) throw new JobsError(404, "NOT_FOUND"); return new Types.ObjectId(value); };
const audit = (tenantId: Types.ObjectId | undefined, actorId: Types.ObjectId, action: string, type: string, resourceId: string, requestId: string, metadata: Record<string, unknown> = {}) => ({ ...(tenantId ? { tenantId } : {}), actorId, action, resourceType: type, resourceId, requestId, occurredAt: new Date(), metadata });
const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const encodeCursor = (date: Date, id: Types.ObjectId) => Buffer.from(JSON.stringify({ date: date.toISOString(), id: id.toString() })).toString("base64url");
function decodeCursor(value?: string) { if (!value) return undefined; try { const parsed = JSON.parse(Buffer.from(value, "base64url").toString("utf8")) as { date?: unknown; id?: unknown }; if (typeof parsed.date !== "string" || !Number.isFinite(Date.parse(parsed.date)) || typeof parsed.id !== "string" || !/^[a-f\d]{24}$/i.test(parsed.id)) throw new Error(); return { date: new Date(parsed.date), id: new Types.ObjectId(parsed.id) }; } catch { throw new JobsError(400, "INVALID_CURSOR"); } }
function profileView(profile: any) { if (!profile) return null; const value = profile.toObject ? profile.toObject() : profile; return { headline: value.headline, about: value.bio, location: value.location, preferredLocations: value.career?.preferredLocations ?? [], skills: value.skills ?? [], skillLevels: value.career?.skillLevels ?? [], education: value.education ?? [], experience: value.experience ?? [], projects: value.career?.projects ?? [], certifications: value.career?.certifications ?? [], languages: value.career?.languages ?? [], employmentStatus: value.career?.employmentStatus, yearsExperience: value.career?.yearsExperience, jobPreferences: value.career?.jobPreferences, availability: value.career?.availability, expectedCompensation: value.career?.expectedCompensation, recruiterDiscovery: Boolean(value.career?.recruiterDiscovery), visibility: value.visibility }; }
async function authorizeOrganization(actorId: string, organizationId: string, permission: string) {
  const tenantId = objectId(organizationId); const userId = objectId(actorId);
  const [organization, membership] = await Promise.all([OrganizationModel.findOne({ _id: tenantId, status: "active", kind: "company" }).select("_id kind").lean(), OrganizationMembershipModel.findOne({ tenantId, userId, status: "active" }).select("roles").lean()]);
  if (!organization || !membership) throw new JobsError(404, "NOT_FOUND");
  if (!rolesAllow(membership.roles, permission)) throw new JobsError(403, "FORBIDDEN");
  return tenantId;
}
async function notify(userId: Types.ObjectId, actorId: Types.ObjectId, kind: string, resourceId: Types.ObjectId, key: string) {
  const pref = await SocialNotificationPreferenceModel.findOne({ userId }).select("jobs").lean(); if (pref?.jobs === false) return;
  await SocialNotificationModel.updateOne({ userId, dedupeKey: key }, { $setOnInsert: { userId, actorId, kind, resourceId, dedupeKey: key } }, { upsert: true });
}
function listingInput(input: Record<string, any>) { return { ...input, ...(input.applicationDeadline ? { applicationDeadline: new Date(input.applicationDeadline) } : { applicationDeadline: undefined }), ...(input.startDate ? { startDate: new Date(input.startDate) } : { startDate: undefined }), locationNormalized: String(input.location ?? "").trim().toLowerCase() }; }

export async function getCareerProfile(userId: string) { return profileView(await SocialProfileModel.findOne({ userId: objectId(userId) }).lean()); }
export async function saveCareerProfile(userId: string, input: Record<string, any>) {
  const userObjectId = objectId(userId); const set: Record<string, unknown> = {};
  for (const key of ["headline", "location", "skills", "education", "experience", "preferredLocations", "skillLevels", "projects", "certifications", "languages", "employmentStatus", "yearsExperience", "jobPreferences", "availability", "expectedCompensation", "recruiterDiscovery", "visibility"] as const) {
    if (input[key] !== undefined) set[["headline", "location", "skills", "education", "experience", "visibility"].includes(key) ? key : `career.${key}`] = input[key];
  }
  if (input.about !== undefined) set.bio = input.about;
  return profileView(await SocialProfileModel.findOneAndUpdate({ userId: userObjectId }, { $set: set, $setOnInsert: { userId: userObjectId } }, { upsert: true, new: true, runValidators: true }));
}

export async function getCompanyProfile(actorId: string, organizationId: string) {
  const tenantId = await authorizeOrganization(actorId, organizationId, "jobs.read");
  return await JobCompanyProfileModel.findOne({ organizationId: tenantId }).lean() ?? { organizationId: tenantId, displayName: (await OrganizationModel.findById(tenantId).select("name").lean())?.name ?? "", description: "", industry: "", sizeRange: "undisclosed", headquarters: "", operatingLocations: [], companyType: "", public: true };
}
export async function saveCompanyProfile(actorId: string, organizationId: string, input: Record<string, unknown>, requestId: string) {
  const tenantId = await authorizeOrganization(actorId, organizationId, "company.profile.manage"); const actorObjectId = objectId(actorId);
  const profile = await JobCompanyProfileModel.findOneAndUpdate({ organizationId: tenantId }, { $set: input, $setOnInsert: { organizationId: tenantId } }, { upsert: true, new: true, runValidators: true });
  await AuditEventModel.create([audit(tenantId, actorObjectId, "jobs.company_profile.updated", "jobCompanyProfile", profile.id, requestId)]);
  return profile;
}

export async function createListing(actorId: string, organizationId: string, input: Record<string, any>, requestId: string) {
  const tenantId = await authorizeOrganization(actorId, organizationId, "jobs.manage"); const actorObjectId = objectId(actorId);
  const listing = await JobListingModel.create({ organizationId: tenantId, createdBy: actorObjectId, updatedBy: actorObjectId, ...listingInput(input), status: "DRAFT" });
  await AuditEventModel.create([audit(tenantId, actorObjectId, "jobs.listing.created", "jobListing", listing.id, requestId, { opportunityType: listing.get("opportunityType") })]); return listing;
}
export async function updateListing(actorId: string, organizationId: string, listingId: string, input: Record<string, any>, requestId: string) {
  const tenantId = await authorizeOrganization(actorId, organizationId, "jobs.manage"); const actorObjectId = objectId(actorId); const listingObjectId = objectId(listingId);
  const listing = await JobListingModel.findOneAndUpdate({ _id: listingObjectId, organizationId: tenantId, status: { $in: ["DRAFT", "PAUSED", "REJECTED"] } }, { $set: { ...listingInput(input), updatedBy: actorObjectId }, $unset: { moderationReason: 1 }, $inc: { mutationVersion: 1 } }, { new: true, runValidators: true });
  if (!listing) throw new JobsError(404, "NOT_FOUND");
  await AuditEventModel.create([audit(tenantId, actorObjectId, "jobs.listing.updated", "jobListing", listing.id, requestId, { changedFields: Object.keys(input) })]); return listing;
}
export async function changeListingStatus(actorId: string, organizationId: string, listingId: string, action: string, requestId: string) {
  const tenantId = await authorizeOrganization(actorId, organizationId, "jobs.manage"); const actorObjectId = objectId(actorId); const id = objectId(listingId);
  const current = await JobListingModel.findOne({ _id: id, organizationId: tenantId }); if (!current) throw new JobsError(404, "NOT_FOUND");
  const transitions: Record<string, Record<string, string>> = { DRAFT: { submit: "PENDING_REVIEW", archive: "ARCHIVED" }, REJECTED: { submit: "PENDING_REVIEW", archive: "ARCHIVED" }, PUBLISHED: { pause: "PAUSED", close: "CLOSED" }, PAUSED: { resume: "PUBLISHED", close: "CLOSED", archive: "ARCHIVED" }, CLOSED: { archive: "ARCHIVED" } };
  const status = transitions[current.get("status") as string]?.[action]; if (!status) throw new JobsError(409, "INVALID_LISTING_TRANSITION");
  const listing = await JobListingModel.findOneAndUpdate({ _id: id, organizationId: tenantId, status: current.get("status"), mutationVersion: current.get("mutationVersion") }, { $set: { status, updatedBy: actorObjectId, ...(status === "PUBLISHED" ? { publishedAt: new Date() } : {}) }, $inc: { mutationVersion: 1 } }, { new: true });
  if (!listing) throw new JobsError(409, "LISTING_CHANGED");
  await AuditEventModel.create([audit(tenantId, actorObjectId, `jobs.listing.${action}`, "jobListing", listing.id, requestId, { status })]); return listing;
}
export async function deleteDraftListing(actorId: string, organizationId: string, listingId: string, requestId: string) {
  const tenantId = await authorizeOrganization(actorId, organizationId, "jobs.manage"); const actorObjectId = objectId(actorId);
  const deleted = await JobListingModel.findOneAndDelete({ _id: objectId(listingId), organizationId: tenantId, status: "DRAFT" }); if (!deleted) throw new JobsError(404, "NOT_FOUND");
  await AuditEventModel.create([audit(tenantId, actorObjectId, "jobs.listing.deleted", "jobListing", deleted.id, requestId)]);
}

export async function duplicateListing(actorId: string, organizationId: string, listingId: string, requestId: string) {
  const tenantId = await authorizeOrganization(actorId, organizationId, "jobs.manage"); const actorObjectId = objectId(actorId);
  const source = await JobListingModel.findOne({ _id: objectId(listingId), organizationId: tenantId, status: { $in: ["PUBLISHED", "PAUSED", "CLOSED", "ARCHIVED", "REJECTED"] } }).lean();
  if (!source) throw new JobsError(404, "NOT_FOUND");
  const { _id: _sourceId, createdAt: _created, updatedAt: _updated, publishedAt: _published, moderationReason: _reason, mutationVersion: _version, status: _status, ...copy } = source;
  const draft = await JobListingModel.create({ ...copy, status: "DRAFT", createdBy: actorObjectId, updatedBy: actorObjectId, mutationVersion: 0 });
  await AuditEventModel.create([audit(tenantId, actorObjectId, "jobs.listing.duplicated", "jobListing", draft.id, requestId, { sourceListingId: source._id.toString() })]); return draft;
}

export async function listListings(filters: Record<string, any>) {
  const filter: Record<string, any> = { status: "PUBLISHED" }; const cursor = decodeCursor(filters.cursor);
  if (filters.type) filter.opportunityType = filters.type; if (filters.workMode) filter.workMode = filters.workMode; if (filters.employmentType) filter.employmentType = filters.employmentType;
  if (filters.experienceMaximum !== undefined) filter.experienceMinimum = { $lte: filters.experienceMaximum };
  if (filters.salaryMinimum !== undefined) filter["compensation.maximum"] = { $gte: filters.salaryMinimum };
  if (filters.postedWithinDays !== undefined) filter.createdAt = { $gte: new Date(Date.now() - filters.postedWithinDays * 86_400_000) };
  if (filters.education) filter.educationRequirements = { $regex: escapeRegex(filters.education), $options: "i" };
  if (filters.location) { const value = escapeRegex(String(filters.location).trim().toLowerCase()); filter.$or = [{ locationNormalized: { $regex: `^${value}$` } }, { locations: { $regex: `^${value}$`, $options: "i" } }]; }
  if (filters.skill) filter.skills = { $regex: `^${escapeRegex(String(filters.skill).trim())}$`, $options: "i" };
  if (filters.company) { const organizations = await JobCompanyProfileModel.find({ displayName: { $regex: escapeRegex(String(filters.company)), $options: "i" }, public: true }).select("organizationId").limit(50).lean(); filter.organizationId = { $in: organizations.map((company) => company.organizationId) }; }
  if (filters.q) filter.$text = { $search: String(filters.q) };
  const sortByDeadline = filters.sort === "deadline";
  if (sortByDeadline) filter.applicationDeadline = { $gt: new Date() };
  else filter.$and = [...(filter.$and ?? []), { $or: [{ applicationDeadline: { $exists: false } }, { applicationDeadline: null }, { applicationDeadline: { $gt: new Date() } }] }];
  if (cursor) filter.$and = [...(filter.$and ?? []), { $or: [{ [sortByDeadline ? "applicationDeadline" : "createdAt"]: sortByDeadline ? { $gt: cursor.date } : { $lt: cursor.date } }, { [sortByDeadline ? "applicationDeadline" : "createdAt"]: cursor.date, _id: sortByDeadline ? { $gt: cursor.id } : { $lt: cursor.id } }] }];
  const limit = Math.min(50, Math.max(1, Number(filters.limit) || 20)); const [rows, count] = await Promise.all([JobListingModel.find(filter).sort(sortByDeadline ? { applicationDeadline: 1, _id: 1 } : { createdAt: -1, _id: -1 }).limit(limit + 1).lean(), JobListingModel.countDocuments(filter)]);
  const hasMore = rows.length > limit; const items = rows.slice(0, limit); const tenantIds = [...new Set(items.map((row) => row.organizationId.toString()))];
  const [companies, organizations] = await Promise.all([JobCompanyProfileModel.find({ organizationId: { $in: tenantIds }, public: true }).select("organizationId displayName industry website").lean(), OrganizationModel.find({ _id: { $in: tenantIds }, status: "active", kind: "company" }).select("name").lean()]);
  const companyMap = new Map(companies.map((company) => [company.organizationId.toString(), company])); const orgMap = new Map(organizations.map((org) => [org._id.toString(), org.name]));
  const next = hasMore && items.length ? encodeCursor(sortByDeadline ? items.at(-1)!.applicationDeadline! : items.at(-1)!.createdAt, items.at(-1)!._id) : null;
  return { items: items.filter((row) => orgMap.has(row.organizationId.toString())).map((row) => ({ ...row, company: { name: companyMap.get(row.organizationId.toString())?.displayName ?? orgMap.get(row.organizationId.toString()), industry: companyMap.get(row.organizationId.toString())?.industry ?? "", website: companyMap.get(row.organizationId.toString())?.website } })), count, hasMore, nextCursor: next };
}
export async function getPublishedListing(listingId: string) { const listing = await JobListingModel.findOne({ _id: objectId(listingId), status: "PUBLISHED" }).lean(); if (!listing) throw new JobsError(404, "NOT_FOUND"); const [company, org] = await Promise.all([JobCompanyProfileModel.findOne({ organizationId: listing.organizationId, public: true }).lean(), OrganizationModel.findOne({ _id: listing.organizationId, status: "active", kind: "company" }).select("name").lean()]); if (!org) throw new JobsError(404, "NOT_FOUND"); return { ...listing, company: { name: company?.displayName ?? org.name, description: company?.description ?? "", industry: company?.industry ?? "", website: company?.website, headquarters: company?.headquarters } }; }

export async function saveListing(userId: string, listingId: string) { const listing = await JobListingModel.exists({ _id: objectId(listingId), status: "PUBLISHED" }); if (!listing) throw new JobsError(404, "NOT_FOUND"); try { await SavedJobModel.create({ userId: objectId(userId), listingId: objectId(listingId) }); } catch (error) { if (!(typeof error === "object" && error && "code" in error && error.code === 11000)) throw error; } return { saved: true }; }
export async function unsaveListing(userId: string, listingId: string) { await SavedJobModel.deleteOne({ userId: objectId(userId), listingId: objectId(listingId) }); }
export async function listSavedListings(userId: string, limit = 50) { const saved = await SavedJobModel.find({ userId: objectId(userId) }).sort({ createdAt: -1, _id: -1 }).limit(Math.min(50, Math.max(1, limit))).lean(); const listings = await JobListingModel.find({ _id: { $in: saved.map((item) => item.listingId) }, status: "PUBLISHED" }).lean(); const byId = new Map(listings.map((item) => [item._id.toString(), item])); return saved.flatMap((item) => { const listing = byId.get(item.listingId.toString()); return listing ? [{ savedAt: item.createdAt, listing }] : []; }); }

export async function applyToListing(userId: string, listingId: string, input: Record<string, any>, requestId: string) {
  const candidateId = objectId(userId); const id = objectId(listingId); const listing = await JobListingModel.findOne({ _id: id, status: "PUBLISHED", $or: [{ applicationDeadline: { $exists: false } }, { applicationDeadline: null }, { applicationDeadline: { $gt: new Date() } }] });
  if (!listing) throw new JobsError(404, "NOT_FOUND");
  if (await OrganizationMembershipModel.exists({ tenantId: listing.get("organizationId"), userId: candidateId, status: "active" })) throw new JobsError(403, "OWN_ORGANIZATION_APPLICATION");
  const questions = listing.get("applicationQuestions") as Array<{ id: string; required: boolean }>;
  const supplied = new Map((input.answers ?? []).map((answer: { questionId: string; answer: string }) => [answer.questionId, answer.answer]));
  if ((input.answers ?? []).some((answer: { questionId: string }) => !questions.some((question) => question.id === answer.questionId)) || questions.some((question) => question.required && !String(supplied.get(question.id) ?? "").trim())) throw new JobsError(422, "APPLICATION_ANSWERS_REQUIRED");
  if (input.resumeReference) throw new JobsError(422, "PRIVATE_RESUME_UNAVAILABLE");
  try {
    const application = await mongoose.connection.transaction(async (session) => {
      const [created] = await JobApplicationModel.create([{ listingId: id, organizationId: listing.get("organizationId"), candidateId, coverLetter: input.coverLetter, answers: input.answers, status: "SUBMITTED" }], { session });
      await JobApplicationEventModel.create([{ applicationId: created!._id, organizationId: listing.get("organizationId"), actorId: candidateId, kind: "submitted", toStatus: "SUBMITTED", candidateVisible: true }], { session });
      await AuditEventModel.create([audit(listing.get("organizationId") as Types.ObjectId, candidateId, "jobs.application.submitted", "jobApplication", created!.id, requestId, { listingId: id.toString() })], { session });
      return created!;
    });
    await notify(listing.get("createdBy") as Types.ObjectId, candidateId, "job_application", application._id, `job-application:${application.id}`);
    return application;
  } catch (error) { if (typeof error === "object" && error && "code" in error && error.code === 11000) throw new JobsError(409, "ALREADY_APPLIED"); throw error; }
}
export async function listMyApplications(userId: string, limit = 50) { const rows = await JobApplicationModel.find({ candidateId: objectId(userId) }).sort({ createdAt: -1, _id: -1 }).limit(Math.min(50, Math.max(1, limit))).lean(); const listingIds = rows.map((row) => row.listingId); const listings = await JobListingModel.find({ _id: { $in: listingIds } }).select("title opportunityType location workMode organizationId").lean(); const orgIds = listings.map((row) => row.organizationId); const [companies, orgs] = await Promise.all([JobCompanyProfileModel.find({ organizationId: { $in: orgIds }, public: true }).select("organizationId displayName").lean(), OrganizationModel.find({ _id: { $in: orgIds } }).select("name").lean()]); const names = new Map([...orgs.map((org) => [org._id.toString(), org.name] as const), ...companies.map((item) => [item.organizationId.toString(), item.displayName] as const)]); const listingMap = new Map(listings.map((listing) => [listing._id.toString(), { ...listing, companyName: names.get(listing.organizationId.toString()) }])); return rows.map((row) => ({ ...row, listing: listingMap.get(row.listingId.toString()) ?? null })); }
export async function withdrawApplication(userId: string, applicationId: string, requestId: string) { const actorObjectId = objectId(userId); const id = objectId(applicationId); const app = await JobApplicationModel.findOne({ _id: id, candidateId: actorObjectId, status: { $in: ["SUBMITTED", "UNDER_REVIEW", "SHORTLISTED"] } }); if (!app) throw new JobsError(404, "NOT_FOUND"); const oldStatus = app.get("status") as string; const changed = await JobApplicationModel.findOneAndUpdate({ _id: id, candidateId: actorObjectId, status: oldStatus, version: app.get("version") }, { $set: { status: "WITHDRAWN", withdrawnAt: new Date() }, $inc: { version: 1 } }, { new: true }); if (!changed) throw new JobsError(409, "APPLICATION_CHANGED"); await JobApplicationEventModel.create({ applicationId: changed._id, organizationId: changed.get("organizationId"), actorId: actorObjectId, fromStatus: oldStatus, toStatus: "WITHDRAWN", kind: "withdrawn", candidateVisible: true }); await AuditEventModel.create([audit(changed.get("organizationId") as Types.ObjectId, actorObjectId, "jobs.application.withdrawn", "jobApplication", changed.id, requestId)]); return changed; }

export async function listOrganizationListings(actorId: string, organizationId: string, limit = 50) { const tenantId = await authorizeOrganization(actorId, organizationId, "jobs.read"); return JobListingModel.find({ organizationId: tenantId }).sort({ updatedAt: -1, _id: -1 }).limit(Math.min(50, Math.max(1, limit))).lean(); }
export async function listListingApplications(actorId: string, organizationId: string, listingId: string, limit = 50) {
  const tenantId = await authorizeOrganization(actorId, organizationId, "applications.read"); const id = objectId(listingId); if (!await JobListingModel.exists({ _id: id, organizationId: tenantId })) throw new JobsError(404, "NOT_FOUND");
  const rows = await JobApplicationModel.find({ listingId: id, organizationId: tenantId }).sort({ createdAt: -1, _id: -1 }).limit(Math.min(50, Math.max(1, limit))).lean(); const [users, profiles] = await Promise.all([UserModel.find({ _id: { $in: rows.map((row) => row.candidateId) }, status: "active" }).select("displayName").lean(), SocialProfileModel.find({ userId: { $in: rows.map((row) => row.candidateId) } }).lean()]); const names = new Map(users.map((user) => [user._id.toString(), user.displayName])); const profileMap = new Map(profiles.map((profile) => [profile.userId.toString(), profile]));
  return rows.map((row) => { const profile = profileMap.get(row.candidateId.toString()); const visible = profile?.visibility === "public" || profile?.career?.recruiterDiscovery === true; return { ...row, candidate: { id: row.candidateId.toString(), displayName: names.get(row.candidateId.toString()) ?? "Member", ...(visible && profile ? { headline: profile.headline, skills: profile.skills, location: profile.location, experience: profile.experience } : {}) } }; });
}
const transitions: Record<string, readonly string[]> = { SUBMITTED: ["UNDER_REVIEW", "REJECTED"], UNDER_REVIEW: ["SHORTLISTED", "INTERVIEW", "REJECTED"], SHORTLISTED: ["INTERVIEW", "SELECTED", "REJECTED"], INTERVIEW: ["SELECTED", "OFFERED", "REJECTED"], SELECTED: ["OFFERED", "REJECTED"], OFFERED: ["HIRED", "REJECTED"] };
export async function updateApplicationStatus(actorId: string, organizationId: string, applicationId: string, input: { status: string; version: number }, requestId: string) {
  const tenantId = await authorizeOrganization(actorId, organizationId, "applications.manage"); const id = objectId(applicationId); const actorObjectId = objectId(actorId);
  return mongoose.connection.transaction(async (session) => {
    const app = await JobApplicationModel.findOne({ _id: id, organizationId: tenantId }).session(session); if (!app) throw new JobsError(404, "NOT_FOUND"); const old = app.get("status") as string;
    if (app.get("version") !== input.version) throw new JobsError(409, "APPLICATION_CHANGED"); if (!transitions[old]?.includes(input.status)) throw new JobsError(409, "INVALID_APPLICATION_TRANSITION");
    const changed = await JobApplicationModel.findOneAndUpdate({ _id: id, organizationId: tenantId, version: input.version, status: old }, { $set: { status: input.status }, $inc: { version: 1 } }, { new: true, session }); if (!changed) throw new JobsError(409, "APPLICATION_CHANGED");
    await JobApplicationEventModel.create([{ applicationId: id, organizationId: tenantId, actorId: actorObjectId, kind: "status_changed", fromStatus: old, toStatus: input.status, candidateVisible: true }], { session });
    await AuditEventModel.create([audit(tenantId, actorObjectId, "jobs.application.status_changed", "jobApplication", id.toString(), requestId, { from: old, to: input.status })], { session });
    await notify(changed.get("candidateId") as Types.ObjectId, actorObjectId, "application_status", id, `application-status:${id}:${input.status}:${changed.get("version")}`);
    return changed;
  });
}
export async function getApplicationEvents(userId: string, applicationId: string) { const app = await JobApplicationModel.findOne({ _id: objectId(applicationId), candidateId: objectId(userId) }).select("_id").lean(); if (!app) throw new JobsError(404, "NOT_FOUND"); return JobApplicationEventModel.find({ applicationId: app._id, candidateVisible: true }).sort({ createdAt: 1, _id: 1 }).select("kind fromStatus toStatus createdAt note").lean(); }
export async function listApplicationNotes(actorId: string, organizationId: string, applicationId: string) { const tenantId = await authorizeOrganization(actorId, organizationId, "applications.read"); if (!await JobApplicationModel.exists({ _id: objectId(applicationId), organizationId: tenantId })) throw new JobsError(404, "NOT_FOUND"); return JobApplicationNoteModel.find({ organizationId: tenantId, applicationId: objectId(applicationId) }).sort({ createdAt: -1, _id: -1 }).limit(50).lean(); }
export async function addApplicationNote(actorId: string, organizationId: string, applicationId: string, body: string, requestId: string) { const tenantId = await authorizeOrganization(actorId, organizationId, "applications.manage"); const appId = objectId(applicationId); const actorObjectId = objectId(actorId); if (!await JobApplicationModel.exists({ _id: appId, organizationId: tenantId })) throw new JobsError(404, "NOT_FOUND"); const [note] = await JobApplicationNoteModel.create([{ applicationId: appId, organizationId: tenantId, authorId: actorObjectId, body }]); await AuditEventModel.create([audit(tenantId, actorObjectId, "jobs.application.note_added", "jobApplication", appId.toString(), requestId)]); return note; }

export async function createInterview(actorId: string, organizationId: string, applicationId: string, input: Record<string, any>, requestId: string) { const tenantId = await authorizeOrganization(actorId, organizationId, "interviews.manage"); const appId = objectId(applicationId); const app = await JobApplicationModel.findOne({ _id: appId, organizationId: tenantId }); if (!app || !["SHORTLISTED", "INTERVIEW"].includes(app.get("status") as string)) throw new JobsError(404, "NOT_FOUND"); const start = new Date(input.startsAt); if (!Number.isFinite(start.getTime()) || start <= new Date()) throw new JobsError(422, "INVALID_INTERVIEW_TIME"); const interviewerIds = (input.interviewerIds ?? []).map(objectId); if (interviewerIds.length && await OrganizationMembershipModel.countDocuments({ tenantId, userId: { $in: interviewerIds }, status: "active" }) !== interviewerIds.length) throw new JobsError(422, "INVALID_INTERVIEWER"); const interview = await JobInterviewModel.create({ ...input, interviewerIds, startsAt: start, applicationId: appId, organizationId: tenantId, createdBy: objectId(actorId) }); await notify(app.get("candidateId") as Types.ObjectId, objectId(actorId), "interview_scheduled", interview._id, `interview:${interview.id}:scheduled`); await AuditEventModel.create([audit(tenantId, objectId(actorId), "jobs.interview.scheduled", "jobInterview", interview.id, requestId, { applicationId: appId.toString() })]); return candidateInterview(interview); }
function candidateInterview(interview: any) { const value = interview.toObject ? interview.toObject() : interview; delete value.internalFeedback; delete value.interviewerIds; return value; }
export async function candidateInterviews(userId: string, applicationId: string) { const app = await JobApplicationModel.findOne({ _id: objectId(applicationId), candidateId: objectId(userId) }).select("_id").lean(); if (!app) throw new JobsError(404, "NOT_FOUND"); return (await JobInterviewModel.find({ applicationId: app._id }).sort({ startsAt: 1, _id: 1 }).limit(20)).map(candidateInterview); }
export async function recruiterInterviews(actorId: string, organizationId: string, limit = 50) { const tenantId = await authorizeOrganization(actorId, organizationId, "interviews.manage"); return JobInterviewModel.find({ organizationId: tenantId }).sort({ startsAt: 1, _id: 1 }).limit(Math.min(50, Math.max(1, limit))).lean(); }
export async function updateInterview(actorId: string, organizationId: string, interviewId: string, input: Record<string, any>, requestId: string) {
  const tenantId = await authorizeOrganization(actorId, organizationId, "interviews.manage"); const id = objectId(interviewId); const actorObjectId = objectId(actorId);
  const current = await JobInterviewModel.findOne({ _id: id, organizationId: tenantId }); if (!current) throw new JobsError(404, "NOT_FOUND");
  const set: Record<string, unknown> = {};
  if (input.status !== undefined) set.status = input.status;
  for (const key of ["title", "type", "durationMinutes", "timezone", "location", "meetingDetails", "candidateInstructions", "interviewerIds", "internalFeedback", "candidateFeedback"]) if (input[key] !== undefined) set[key] = input[key];
  if (input.startsAt !== undefined) { const startsAt = new Date(input.startsAt); if (!Number.isFinite(startsAt.getTime()) || startsAt <= new Date()) throw new JobsError(422, "INVALID_INTERVIEW_TIME"); set.startsAt = startsAt; }
  if (input.interviewerIds !== undefined) { const interviewerIds = input.interviewerIds.map(objectId); if (new Set(interviewerIds.map((value: Types.ObjectId) => value.toString())).size !== interviewerIds.length || (interviewerIds.length && await OrganizationMembershipModel.countDocuments({ tenantId, userId: { $in: interviewerIds }, status: "active" }) !== interviewerIds.length)) throw new JobsError(422, "INVALID_INTERVIEWER"); set.interviewerIds = interviewerIds; }
  const updated = await JobInterviewModel.findOneAndUpdate({ _id: id, organizationId: tenantId, updatedAt: current.get("updatedAt") }, { $set: set }, { new: true, runValidators: true }); if (!updated) throw new JobsError(409, "INTERVIEW_CHANGED");
  const app = await JobApplicationModel.findOne({ _id: updated.get("applicationId"), organizationId: tenantId }).select("candidateId").lean();
  const kind = updated.get("status") === "CANCELLED" ? "interview_cancelled" : "interview_rescheduled";
  if (app) await notify(app.candidateId, actorObjectId, kind, id, `interview:${id}:${updated.get("updatedAt")?.getTime()}`);
  await AuditEventModel.create([audit(tenantId, actorObjectId, updated.get("status") === "CANCELLED" ? "jobs.interview.cancelled" : "jobs.interview.updated", "jobInterview", id.toString(), requestId)]);
  return updated;
}

export async function pendingModeration(_actorId: string, limit = 50) { const [rows, count] = await Promise.all([JobListingModel.find({ status: "PENDING_REVIEW" }).sort({ createdAt: 1, _id: 1 }).limit(Math.min(50, Math.max(1, limit))).lean(), JobListingModel.countDocuments({ status: "PENDING_REVIEW" })]); return { items: rows, count }; }
export async function moderateListing(actorId: string, listingId: string, action: "approve" | "reject", reason: string, requestId: string) { const id = objectId(listingId); const listing = await mongoose.connection.transaction(async (session) => { const current = await JobListingModel.findOne({ _id: id, status: "PENDING_REVIEW" }).session(session); if (!current) throw new JobsError(404, "NOT_FOUND"); const updated = await JobListingModel.findOneAndUpdate({ _id: id, status: "PENDING_REVIEW", mutationVersion: current.get("mutationVersion") }, { $set: { status: action === "approve" ? "PUBLISHED" : "REJECTED", moderationReason: reason, ...(action === "approve" ? { publishedAt: new Date() } : {}) }, $inc: { mutationVersion: 1 } }, { new: true, session }); if (!updated) throw new JobsError(409, "LISTING_CHANGED"); await AuditEventModel.create([audit(current.get("organizationId") as Types.ObjectId, objectId(actorId), `jobs.listing.${action === "approve" ? "approved" : "rejected"}`, "jobListing", id.toString(), requestId, { reason })], { session }); return updated; }); await notify(listing.get("createdBy") as Types.ObjectId, objectId(actorId), action === "approve" ? "listing_approved" : "listing_rejected", id, `listing-moderation:${id}:${listing.get("status")}`); return listing; }
