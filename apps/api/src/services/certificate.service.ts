import { randomBytes, randomUUID } from "node:crypto";
import mongoose from "mongoose";
import { AssessmentAttemptModel } from "../models/assessment-attempt.model.js";
import { AssessmentModel } from "../models/assessment.model.js";
import { AuditEventModel } from "../models/audit-event.model.js";
import { CertificateModel } from "../models/certificate.model.js";
import { CourseCompletionModel } from "../models/course-completion.model.js";
import { CourseModel } from "../models/course.model.js";
import { EnrollmentModel } from "../models/enrollment.model.js";
import { LessonModel } from "../models/lesson.model.js";
import { LessonProgressModel } from "../models/lesson-progress.model.js";
import { OrganizationModel } from "../models/organization.model.js";
import { UserModel } from "../models/user.model.js";
import { sha256 } from "./session.service.js";
import { generateCertificatePdf } from "./certificate-pdf.service.js";

export class CertificateError extends Error { constructor(readonly status: number, readonly code: string) { super(code); } }
const objectId = (value: string) => { if (!mongoose.isValidObjectId(value)) throw new CertificateError(404, "NOT_FOUND"); return new mongoose.Types.ObjectId(value); };
const audit = (tenantId: unknown, actorId: unknown, action: string, resourceId: unknown, requestId: string, metadata: Record<string, unknown> = {}) => ({ tenantId, actorId, action, resourceType: "certificate", resourceId, requestId, occurredAt: new Date(), metadata });
const publicCertificate = (cert: any) => ({ certificateId: cert.certificateId, status: cert.status === "ISSUED" && cert.expiresAt && cert.expiresAt <= new Date() ? "EXPIRED" : cert.status, studentDisplayName: cert.snapshot.studentDisplayName, courseTitle: cert.snapshot.courseTitle, organizationName: cert.snapshot.organizationName, issuerDisplayName: cert.snapshot.issuerDisplayName, issuedAt: cert.issuedAt, completedAt: cert.completedAt, expiresAt: cert.expiresAt, revokedAt: cert.revokedAt });

async function issue(session: mongoose.ClientSession, completion: any, actorId: mongoose.Types.ObjectId, requestId: string) {
  const old = await CertificateModel.findOne({ enrollmentId: completion.enrollmentId }).session(session);
  if (old) return old;
  const [course, organization, student] = await Promise.all([
    CourseModel.findOne({ _id: completion.courseId, tenantId: completion.tenantId }).session(session),
    OrganizationModel.findById(completion.tenantId).session(session), UserModel.findById(completion.studentId).session(session),
  ]);
  if (!course || !organization || !student || student.status !== "active") throw new CertificateError(409, "CERTIFICATE_PROFILE_UNAVAILABLE");
  const policy = (course as any).completionPolicy ?? {};
  const owner = await UserModel.findById(course.ownerId).select("displayName").session(session);
  const verificationCode = randomBytes(32).toString("base64url"); const now = new Date();
  const expiresAt = policy.certificateExpiryDays ? new Date(now.getTime() + policy.certificateExpiryDays * 86400000) : null;
  const issuerName = String((organization.settings as any)?.certificateIssuerName || "").trim() || String(owner?.displayName ?? "LearnSphere Instructor");
  const certificateId = `LS-${randomUUID().replaceAll("-", "").slice(0, 16).toUpperCase()}`;
  const [cert] = await CertificateModel.create([{ certificateId, tenantId: completion.tenantId, courseId: completion.courseId, enrollmentId: completion.enrollmentId, completionId: completion._id, studentId: completion.studentId, verificationCode, verificationCodeHash: sha256(verificationCode), status: "ISSUED", issuedAt: now, completedAt: completion.completedAt, expiresAt, snapshot: { studentDisplayName: student.displayName, courseTitle: course.title, organizationName: organization.name, issuerDisplayName: issuerName, completionDetails: completion.detailsSnapshot } }], { session });
  completion.certificateId = cert!._id; await completion.save({ session });
  await AuditEventModel.create([audit(completion.tenantId, actorId, "certificate.issued", cert!._id, requestId, { courseId: String(course._id), certificateId })], { session });
  return cert;
}

export async function recalculateCourseCompletion(studentId: string, courseId: string, requestId = "system") {
  const student = objectId(studentId); const courseObjectId = objectId(courseId);
  return mongoose.connection.transaction(async (session) => {
    const enrollment = await EnrollmentModel.findOneAndUpdate({ studentId: student, courseId: courseObjectId, status: { $in: ["active", "completed"] } }, { $inc: { progressVersion: 1 } }, { new: true, session }).select("+progressVersion");
    if (!enrollment) return null;
    let completion = await CourseCompletionModel.findOne({ enrollmentId: enrollment._id }).session(session);
    if (completion) return completion.toObject();
    const course = await CourseModel.findOne({ _id: courseObjectId, tenantId: enrollment.tenantId }).session(session);
    if (!course || course.status !== "published") return null;
    const lessons = await LessonModel.find({ tenantId: course.tenantId, courseId: course._id, status: "published" }).select("_id sectionId").session(session).lean();
    const policy = (course as any).completionPolicy ?? {};
    const configuredSections = policy.requiredSectionIds as any[] ?? [];
    const flaggedSections = (course.sections as any[]).filter((section: any) => section.requiredForCompletion).map((section: any) => section._id);
    const mandatorySections = [...new Set([...configuredSections, ...flaggedSections].map(String))];
    const requiredLessons = lessons;
    const completedLessonIds = await LessonProgressModel.find({ enrollmentId: enrollment._id, studentId: student, isComplete: true }).distinct("lessonId").session(session);
    const requiredCompleted = requiredLessons.filter((lesson: any) => completedLessonIds.some((done: any) => String(done) === String(lesson._id))).length;
    const lessonPercent = requiredLessons.length ? requiredCompleted * 100 / requiredLessons.length : 100;
    const mandatorySectionLessons = lessons.filter((lesson: any) => mandatorySections.some((sectionId: any) => String(sectionId) === String(lesson.sectionId)));
    const mandatorySectionsOkay = mandatorySectionLessons.every((lesson: any) => completedLessonIds.some((done: any) => String(done) === String(lesson._id)));
    const requiredAssessmentIds = policy.requiredAssessmentIds ?? [];
    const requiredAssessments = await AssessmentModel.find({ tenantId: course.tenantId, courseId: course._id, status: "published", $or: [{ requiredForCompletion: true }, { _id: { $in: requiredAssessmentIds } }] }).session(session).lean();
    const attempts = await AssessmentAttemptModel.find({ tenantId: course.tenantId, courseId: course._id, studentId: student, assessmentId: { $in: requiredAssessments.map((a: any) => a._id) }, state: "GRADED" }).sort({ percentage: -1 }).session(session).lean();
    const assessmentPercent = Number(policy.minimumAssessmentPercentage ?? 0);
    const assessmentsOkay = requiredAssessments.every((assessment: any) => attempts.some((attempt: any) => String(attempt.assessmentId) === String(assessment._id) && Number(attempt.percentage ?? 0) >= assessmentPercent));
    if (lessonPercent < Number(policy.requiredLessonPercentage ?? 100) || !mandatorySectionsOkay || !assessmentsOkay) return null;
    const eligibleAt = new Date(); const pending = Boolean(policy.instructorApprovalRequired);
    const details = { requiredLessons: requiredLessons.length, completedLessons: requiredCompleted, lessonPercentage: Math.floor(lessonPercent), requiredAssessments: requiredAssessments.length, minimumAssessmentPercentage: assessmentPercent };
    const [created] = await CourseCompletionModel.create([{ tenantId: course.tenantId, courseId: course._id, enrollmentId: enrollment._id, studentId: student, status: pending ? "pending_approval" : "completed", eligibleAt, completedAt: pending ? null : eligibleAt, policySnapshot: policy, detailsSnapshot: details }], { session });
    completion = created!;
    if (!pending) { enrollment.status = "completed"; enrollment.completedAt = eligibleAt; await enrollment.save({ session }); if (policy.certificateIssuance !== "instructor") await issue(session, completion, student, requestId); }
    return completion.toObject();
  });
}

export async function completionStatus(studentId: string, courseId: string) {
  const student = objectId(studentId); const course = objectId(courseId);
  const enrollment = await EnrollmentModel.findOne({ studentId: student, courseId: course });
  if (!enrollment) throw new CertificateError(403, "ENROLLMENT_REQUIRED");
  const completion = await CourseCompletionModel.findOne({ enrollmentId: enrollment._id }).lean();
  return { status: completion?.status ?? "in_progress", eligible: Boolean(completion), eligibleAt: completion?.eligibleAt ?? null, completedAt: completion?.completedAt ?? null, policy: completion?.policySnapshot ?? null, details: completion?.detailsSnapshot ?? null };
}
export async function studentCertificates(studentId: string) { return CertificateModel.find({ studentId: objectId(studentId) }).select("+verificationCode").sort({ issuedAt: -1 }).lean().then((rows: any[]) => rows.map((cert) => ({ ...publicCertificate(cert), verificationCode: cert.verificationCode }))); }
export async function instructorCertificates(courseId: string) { return CertificateModel.find({ courseId: objectId(courseId) }).sort({ issuedAt: -1 }).lean().then((rows) => rows.map(publicCertificate)); }
export async function instructorEligibleCompletions(courseId: string) {
  const id = objectId(courseId);
  const rows = await CourseCompletionModel.find({ courseId: id, status: { $in: ["pending_approval", "completed"] }, certificateId: null }).populate("studentId", "displayName").sort({ eligibleAt: 1 }).lean() as any[];
  return rows.map((row) => ({ studentId: String(row.studentId?._id ?? row.studentId), studentDisplayName: row.studentId?.displayName ?? "Learner", eligibleAt: row.eligibleAt, status: row.status, details: row.detailsSnapshot }));
}
export async function issueEligible(actorId: string, courseId: string, studentId: string, requestId: string) {
  const course = await CourseModel.findById(objectId(courseId)); const completion = await CourseCompletionModel.findOne({ courseId: course?._id, studentId: objectId(studentId) });
  if (!completion || completion.status === "pending_approval") throw new CertificateError(409, "COMPLETION_NOT_APPROVED");
  if ((course as any)?.completionPolicy?.certificateIssuance !== "instructor") throw new CertificateError(409, "INSTRUCTOR_ISSUANCE_DISABLED");
  return mongoose.connection.transaction(async (session) => { const locked = await CourseCompletionModel.findById(completion._id).session(session); if (!locked) throw new CertificateError(404, "NOT_FOUND"); const cert = await issue(session, locked, objectId(actorId), requestId); return { certificateId: cert!.certificateId, issuedAt: cert!.issuedAt }; });
}
export async function approveCompletion(actorId: string, courseId: string, studentId: string, requestId: string) {
  return mongoose.connection.transaction(async (session) => {
    const completion = await CourseCompletionModel.findOne({ courseId: objectId(courseId), studentId: objectId(studentId) }).session(session);
    if (!completion) throw new CertificateError(404, "NOT_FOUND");
    if (completion.status !== "pending_approval") return completion.toObject();
    completion.status = "completed"; completion.completedAt = new Date(); completion.approvedBy = objectId(actorId); await completion.save({ session });
    await EnrollmentModel.updateOne({ _id: completion.enrollmentId, tenantId: completion.tenantId }, { $set: { status: "completed", completedAt: completion.completedAt } }, { session });
    await AuditEventModel.create([audit(completion.tenantId, actorId, "course.completion.approved", completion._id, requestId, { courseId })], { session });
    const course = await CourseModel.findById(completion.courseId).session(session);
    if ((course as any)?.completionPolicy?.certificateIssuance !== "instructor") await issue(session, completion, objectId(actorId), requestId);
    return completion.toObject();
  });
}
export async function revokeCertificate(actorId: string, certificateId: string, reason: string, requestId: string) {
  return mongoose.connection.transaction(async (session) => {
    const cert = await CertificateModel.findOne({ _id: objectId(certificateId), status: "ISSUED" }).session(session);
    if (!cert) throw new CertificateError(404, "NOT_FOUND"); cert.status = "REVOKED"; cert.revokedAt = new Date(); cert.revokedBy = objectId(actorId); cert.revocationReason = reason; await cert.save({ session });
    await AuditEventModel.create([audit(cert.tenantId, actorId, "certificate.revoked", cert._id, requestId, { reason })], { session }); return publicCertificate(cert);
  });
}
export async function verifyCertificate(code: string) {
  if (!/^[A-Za-z0-9_-]{40,60}$/.test(code)) return { valid: false, status: "INVALID" };
  const cert = await CertificateModel.findOne({ verificationCodeHash: sha256(code) }).lean() as any;
  if (!cert) return { valid: false, status: "INVALID" };
  let status = cert.status; if (status === "ISSUED" && cert.expiresAt && cert.expiresAt <= new Date()) status = "EXPIRED";
  return { valid: status === "ISSUED", status, certificate: publicCertificate({ ...cert, status }) };
}
export async function certificatePdf(studentId: string, certificateId: string, publicOrigin: string) {
  const cert = await CertificateModel.findOne({ certificateId, studentId: objectId(studentId) }).lean() as any;
  if (!cert) throw new CertificateError(404, "NOT_FOUND");
  const status = cert.status === "ISSUED" && cert.expiresAt && cert.expiresAt <= new Date() ? "EXPIRED" : cert.status;
  if (status !== "ISSUED") throw new CertificateError(410, "CERTIFICATE_UNAVAILABLE");
  const codeDoc = await CertificateModel.findById(cert._id).select("+verificationCode").lean() as any;
  return generateCertificatePdf({ certificateId: cert.certificateId, studentName: cert.snapshot.studentDisplayName, courseTitle: cert.snapshot.courseTitle, organizationName: cert.snapshot.organizationName, issuerName: cert.snapshot.issuerDisplayName, completedAt: cert.completedAt, issuedAt: cert.issuedAt, verificationUrl: `${publicOrigin.replace(/\/$/, "")}/verify/${codeDoc.verificationCode}` });
}
export async function getCoursePolicy(courseId: string) { const course = await CourseModel.findById(objectId(courseId)).select("completionPolicy sections").lean() as any; if (!course) throw new CertificateError(404, "NOT_FOUND"); return { completionPolicy: course.completionPolicy, sections: course.sections.map((s: any) => ({ id: String(s._id), title: s.title, requiredForCompletion: s.requiredForCompletion })) }; }
export async function updateCoursePolicy(courseId: string, policy: Record<string, any>) {
  const course = await CourseModel.findById(objectId(courseId)); if (!course) throw new CertificateError(404, "NOT_FOUND");
  if (policy.requiredSectionIds?.some((id: string) => !course.sections.id(objectId(id)))) throw new CertificateError(422, "INVALID_SECTION");
  const assessments = await AssessmentModel.find({ _id: { $in: policy.requiredAssessmentIds ?? [] }, courseId: course._id, tenantId: course.tenantId }).select("_id").lean();
  if (assessments.length !== (policy.requiredAssessmentIds ?? []).length) throw new CertificateError(422, "INVALID_ASSESSMENT");
  (course as any).completionPolicy = { ...((course as any).completionPolicy?.toObject?.() ?? (course as any).completionPolicy ?? {}), ...policy }; await course.save(); return (course as any).completionPolicy;
}
export async function revokeCourseCertificate(actorId: string, courseId: string, certificateId: string, reason: string, requestId: string) {
  const course = objectId(courseId);
  const cert = await CertificateModel.findOne({ certificateId, courseId: course });
  if (!cert) throw new CertificateError(404, "NOT_FOUND");
  return revokeCertificate(actorId, String(cert._id), reason, requestId);
}
export async function organizationCertificateOverview(organizationId: string) {
  const tenantId = objectId(organizationId);
  const [certificates, organization] = await Promise.all([
    CertificateModel.find({ tenantId }).sort({ issuedAt: -1 }).limit(200).lean(),
    OrganizationModel.findById(tenantId).select("name settings").lean() as any,
  ]);
  if (!organization) throw new CertificateError(404, "NOT_FOUND");
  return { issuerDisplayName: String(organization.settings?.certificateIssuerName ?? ""), organizationName: organization.name, certificates: certificates.map(publicCertificate) };
}
export async function organizationCertificateHistory(organizationId: string) {
  return AuditEventModel.find({ tenantId: objectId(organizationId), $or: [{ resourceType: "certificate" }, { action: "certificate.settings.updated" }] }).sort({ occurredAt: -1 }).limit(200).select("action resourceType resourceId requestId occurredAt metadata").lean();
}
export async function updateOrganizationCertificateSettings(organizationId: string, issuerDisplayName: string, actorId: string, requestId: string) {
  const orgId = objectId(organizationId);
  await mongoose.connection.transaction(async (session) => {
    const org = await OrganizationModel.findById(orgId).session(session); if (!org) throw new CertificateError(404, "NOT_FOUND");
    org.settings = { ...(org.settings as Record<string, unknown>), certificateIssuerName: issuerDisplayName }; await org.save({ session });
    await AuditEventModel.create([{ tenantId: org._id, actorId: objectId(actorId), action: "certificate.settings.updated", resourceType: "organization", resourceId: org._id, requestId, occurredAt: new Date(), metadata: { setting: "certificateIssuerName" } }], { session });
  });
  return { issuerDisplayName };
}
