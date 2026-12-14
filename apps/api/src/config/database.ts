import mongoose from "mongoose";
import { AuthSessionModel } from "../models/auth-session.model.js";
import { PasswordResetTokenModel } from "../models/password-reset-token.model.js";
import { PlatformGrantModel } from "../models/platform-grant.model.js";
import { UserCredentialModel } from "../models/user-credential.model.js";
import { UserModel } from "../models/user.model.js";
import { OrganizationModel } from "../models/organization.model.js";
import { OrganizationMembershipModel } from "../models/organization-membership.model.js";
import { OrganizationInvitationModel } from "../models/organization-invitation.model.js";
import { AuditEventModel } from "../models/audit-event.model.js";
import { CourseModel } from "../models/course.model.js";
import { LessonModel } from "../models/lesson.model.js";
import { EnrollmentModel } from "../models/enrollment.model.js";
import { LessonProgressModel } from "../models/lesson-progress.model.js";
import { MediaAssetModel, MediaUploadIntentModel } from "../models/media-asset.model.js";
import { AssessmentModel } from "../models/assessment.model.js";
import { AssessmentQuestionModel } from "../models/assessment-question.model.js";
import { AssessmentAttemptModel } from "../models/assessment-attempt.model.js";
import { AssessmentAnswerModel } from "../models/assessment-answer.model.js";
import { CertificateModel } from "../models/certificate.model.js";
import { CourseCompletionModel } from "../models/course-completion.model.js";
import { CartItemModel } from "../models/cart-item.model.js";
import { CouponModel } from "../models/coupon.model.js";
import { CouponRedemptionModel } from "../models/coupon-redemption.model.js";
import { OrderModel } from "../models/order.model.js";
import { PaymentModel } from "../models/payment.model.js";
import { RefundModel } from "../models/refund.model.js";
import { WebhookEventModel } from "../models/webhook-event.model.js";
import { CommunityMembershipModel, CommunityModel, ConversationMemberModel, ConversationModel, SocialCommentModel, SocialMessageModel, SocialNotificationModel, SocialNotificationPreferenceModel, SocialPostModel, SocialProfileModel, SocialRelationModel, SocialReportModel } from "../models/community.model.js";
import { JobApplicationEventModel, JobApplicationModel, JobApplicationNoteModel, JobCompanyProfileModel, JobInterviewModel, JobListingModel, SavedJobModel } from "../modules/jobs/jobs.model.js";
import type { AppConfig } from "./env.js";

type IndexSpec = Readonly<{ collection: string; key: Readonly<Record<string, 1 | -1>>; unique?: boolean; sparse?: boolean; expireAfterSeconds?: number; partialFilterExpression?: Readonly<Record<string, unknown>> }>;

export const REQUIRED_INDEXES: readonly IndexSpec[] = [
  { collection: "users", key: { emailNormalized: 1 }, unique: true },
  { collection: "usercredentials", key: { userId: 1 }, unique: true },
  { collection: "authsessions", key: { tokenHash: 1 }, unique: true },
  { collection: "authsessions", key: { expiresAt: 1 }, expireAfterSeconds: 0 },
  { collection: "passwordresettokens", key: { tokenHash: 1 }, unique: true },
  { collection: "passwordresettokens", key: { expiresAt: 1 }, expireAfterSeconds: 0 },
  { collection: "passwordresettokens", key: { userId: 1, usedAt: 1 } },
  { collection: "platformgrants", key: { userId: 1, roleKey: 1, revokedAt: 1, startsAt: 1, expiresAt: 1 } },
  { collection: "organizations", key: { slug: 1 }, unique: true },
  { collection: "organizations", key: { status: 1, kind: 1 } },
  { collection: "organizationmemberships", key: { tenantId: 1, userId: 1 }, unique: true },
  { collection: "organizationmemberships", key: { userId: 1, status: 1 } },
  { collection: "organizationmemberships", key: { tenantId: 1, status: 1 } },
  { collection: "organizationinvitations", key: { tokenHash: 1 }, unique: true },
  { collection: "organizationinvitations", key: { tenantId: 1, emailNormalized: 1, status: 1 } },
  { collection: "auditevents", key: { tenantId: 1, occurredAt: -1 } },
  { collection: "auditevents", key: { actorId: 1, occurredAt: -1 } },
  { collection: "auditevents", key: { resourceType: 1, resourceId: 1, occurredAt: -1 } },
  { collection: "courses", key: { tenantId: 1, slug: 1 }, unique: true, partialFilterExpression: { ownerScope: "organization" } },
  { collection: "courses", key: { slug: 1 }, unique: true, partialFilterExpression: { ownerScope: "platform" } },
  { collection: "courses", key: { tenantId: 1, status: 1, createdAt: -1, _id: -1 } },
  { collection: "courses", key: { tenantId: 1, ownerId: 1, updatedAt: -1, _id: -1 } },
  { collection: "lessons", key: { courseId: 1, position: 1 }, unique: true },
  { collection: "lessons", key: { tenantId: 1, courseId: 1, status: 1, position: 1 } },
  { collection: "enrollments", key: { tenantId: 1, courseId: 1, studentId: 1 }, unique: true },
  { collection: "enrollments", key: { studentId: 1, status: 1, updatedAt: -1, _id: -1 } },
  { collection: "enrollments", key: { tenantId: 1, courseId: 1, status: 1 } },
  { collection: "lessonprogresses", key: { enrollmentId: 1, lessonId: 1 }, unique: true },
  { collection: "lessonprogresses", key: { tenantId: 1, courseId: 1, studentId: 1 } },
  { collection: "mediaassets", key: { providerAssetId: 1 }, unique: true },
  { collection: "mediaassets", key: { publicId: 1 }, unique: true },
  { collection: "mediaassets", key: { intentId: 1 }, unique: true },
  { collection: "mediaassets", key: { tenantId: 1, courseId: 1, lessonId: 1, state: 1 } },
  { collection: "mediauploadintents", key: { publicId: 1 }, unique: true },
  { collection: "mediauploadintents", key: { uploaderId: 1, state: 1, expiresAt: 1 } },
  { collection: "mediauploadintents", key: { expiresAt: 1 } },
  { collection: "assessments", key: { tenantId: 1, courseId: 1, status: 1, availableFrom: 1, availableUntil: 1 } },
  { collection: "assessments", key: { courseId: 1, status: 1, createdAt: -1 } },
  { collection: "assessment_questions", key: { assessmentId: 1, position: 1 }, unique: true },
  { collection: "assessment_questions", key: { tenantId: 1, courseId: 1, assessmentId: 1 } },
  { collection: "assessment_attempts", key: { assessmentId: 1, studentId: 1, attemptNumber: 1 }, unique: true },
  { collection: "assessment_attempts", key: { activeKey: 1 }, unique: true, sparse: true },
  { collection: "assessment_attempts", key: { tenantId: 1, courseId: 1, assessmentId: 1, studentId: 1, createdAt: -1 } },
  { collection: "assessment_attempts", key: { tenantId: 1, assessmentId: 1, state: 1, submittedAt: -1 } },
  { collection: "assessment_answers", key: { attemptId: 1, questionId: 1 }, unique: true },
  { collection: "assessment_answers", key: { tenantId: 1, courseId: 1, assessmentId: 1, studentId: 1, attemptId: 1 } },
  { collection: "course_completions", key: { enrollmentId: 1 }, unique: true },
  { collection: "course_completions", key: { tenantId: 1, courseId: 1, status: 1, eligibleAt: -1 } },
  { collection: "certificates", key: { certificateId: 1 }, unique: true },
  { collection: "certificates", key: { verificationCodeHash: 1 }, unique: true },
  { collection: "certificates", key: { enrollmentId: 1 }, unique: true },
  { collection: "certificates", key: { tenantId: 1, courseId: 1, issuedAt: -1 } },
  { collection: "cart_items", key: { userId: 1, courseId: 1 }, unique: true },
  { collection: "coupons", key: { code: 1 }, unique: true },
  { collection: "coupon_redemptions", key: { orderId: 1 }, unique: true },
  { collection: "coupon_redemptions", key: { couponId: 1, userId: 1 } },
  { collection: "orders", key: { orderNumber: 1 }, unique: true },
  { collection: "orders", key: { userId: 1, idempotencyKey: 1 }, unique: true },
  { collection: "orders", key: { userId: 1, createdAt: -1 } },
  { collection: "payments", key: { providerOrderId: 1 }, unique: true, sparse: true },
  { collection: "payments", key: { providerPaymentId: 1 }, unique: true, sparse: true },
  { collection: "payments", key: { orderId: 1, createdAt: -1 } },
  { collection: "refunds", key: { providerRefundId: 1 }, unique: true, sparse: true },
  { collection: "refunds", key: { orderId: 1, createdAt: -1 } },
  { collection: "payment_webhook_events", key: { provider: 1, eventId: 1 }, unique: true },
  { collection: "socialprofiles", key: { userId: 1 }, unique: true },
  { collection: "socialrelations", key: { fromUserId: 1, toUserId: 1, kind: 1 }, unique: true },
  { collection: "socialrelations", key: { toUserId: 1, kind: 1, status: 1, createdAt: -1 } },
  { collection: "socialposts", key: { visibility: 1, createdAt: -1, _id: -1 } },
  { collection: "socialposts", key: { authorId: 1, createdAt: -1, _id: -1 } },
  { collection: "socialcomments", key: { postId: 1, createdAt: 1, _id: 1 } },
  { collection: "communitymemberships", key: { communityId: 1, userId: 1 }, unique: true },
  { collection: "conversationmembers", key: { conversationId: 1, userId: 1 }, unique: true },
  { collection: "conversationmembers", key: { userId: 1, archived: 1, updatedAt: -1 } },
  { collection: "socialmessages", key: { conversationId: 1, createdAt: -1, _id: -1 } },
  { collection: "socialnotifications", key: { userId: 1, dedupeKey: 1 }, unique: true },
  { collection: "socialnotifications", key: { userId: 1, readAt: 1, createdAt: -1 } },
  { collection: "socialnotificationpreferences", key: { userId: 1 }, unique: true },
  { collection: "socialreports", key: { status: 1, createdAt: 1 } },
  { collection: "jobcompanyprofiles", key: { organizationId: 1 }, unique: true },
  { collection: "jobcompanyprofiles", key: { displayName: 1 } },
  { collection: "joblistings", key: { status: 1, createdAt: -1, _id: -1 } },
  { collection: "joblistings", key: { organizationId: 1, status: 1, updatedAt: -1, _id: -1 } },
  { collection: "joblistings", key: { status: 1, opportunityType: 1, workMode: 1, createdAt: -1, _id: -1 } },
  { collection: "joblistings", key: { status: 1, locationNormalized: 1, createdAt: -1, _id: -1 } },
  { collection: "joblistings", key: { status: 1, applicationDeadline: 1, _id: 1 } },
  { collection: "jobapplications", key: { listingId: 1, candidateId: 1 }, unique: true },
  { collection: "jobapplications", key: { candidateId: 1, createdAt: -1, _id: -1 } },
  { collection: "jobapplications", key: { organizationId: 1, listingId: 1, status: 1, createdAt: -1, _id: -1 } },
  { collection: "jobapplicationevents", key: { applicationId: 1, createdAt: -1, _id: -1 } },
  { collection: "jobapplicationnotes", key: { organizationId: 1, applicationId: 1, createdAt: -1, _id: -1 } },
  { collection: "savedjobs", key: { userId: 1, listingId: 1 }, unique: true },
  { collection: "savedjobs", key: { userId: 1, createdAt: -1, _id: -1 } },
  { collection: "jobinterviews", key: { organizationId: 1, startsAt: 1, _id: 1 } },
  { collection: "jobinterviews", key: { applicationId: 1, startsAt: 1 } },
  { collection: "payment_webhook_events", key: { receivedAt: -1 } },
];

export function isTransactionCapableHello(hello: Readonly<Record<string, unknown>>): boolean {
  const topologySupportsTransactions = typeof hello.setName === "string" || hello.msg === "isdbgrid";
  const primaryAvailable = hello.isWritablePrimary === true || hello.ismaster === true;
  const pipelineAndTransactionWireVersion = typeof hello.maxWireVersion === "number" && hello.maxWireVersion >= 8;
  return topologySupportsTransactions && primaryAvailable && pipelineAndTransactionWireVersion && typeof hello.logicalSessionTimeoutMinutes === "number";
}

export function hasRequiredIndexes(specs: readonly IndexSpec[], indexesByCollection: Readonly<Record<string, readonly Readonly<Record<string, unknown>>[]>>): boolean {
  return specs.every((spec) => (indexesByCollection[spec.collection] ?? []).some((index) => {
    const key = index.key;
    if (typeof key !== "object" || key === null) return false;
    const entries = Object.entries(key);
    if (entries.length !== Object.keys(spec.key).length) return false;
    if (!Object.entries(spec.key).every(([field, direction]) => (key as Record<string, unknown>)[field] === direction)) return false;
    if (spec.unique !== undefined && index.unique !== spec.unique) return false;
    if (spec.sparse !== undefined && index.sparse !== spec.sparse) return false;
    if (spec.partialFilterExpression !== undefined && JSON.stringify(index.partialFilterExpression) !== JSON.stringify(spec.partialFilterExpression)) return false;
    return spec.expireAfterSeconds === undefined || index.expireAfterSeconds === spec.expireAfterSeconds;
  }));
}

async function hasRequiredMongoIndexes(): Promise<boolean> {
  if (!mongoose.connection.db) return false;
  try {
    const collectionNames = [...new Set(REQUIRED_INDEXES.map((spec) => spec.collection))];
    const indexes = Object.fromEntries(await Promise.all(collectionNames.map(async (name) => [
      name,
      await mongoose.connection.db!.collection(name).listIndexes().toArray(),
    ])));
    return hasRequiredIndexes(REQUIRED_INDEXES, indexes);
  } catch {
    return false;
  }
}

async function createRequiredIndexes(): Promise<void> {
  // Create only declared indexes. Never call syncIndexes(), which can drop existing indexes.
  await Promise.all([UserModel.createIndexes(), UserCredentialModel.createIndexes(), AuthSessionModel.createIndexes(), PasswordResetTokenModel.createIndexes(), PlatformGrantModel.createIndexes(), OrganizationModel.createIndexes(), OrganizationMembershipModel.createIndexes(), OrganizationInvitationModel.createIndexes(), AuditEventModel.createIndexes(), CourseModel.createIndexes(), LessonModel.createIndexes(), EnrollmentModel.createIndexes(), LessonProgressModel.createIndexes(), MediaAssetModel.createIndexes(), MediaUploadIntentModel.createIndexes(), AssessmentModel.createIndexes(), AssessmentQuestionModel.createIndexes(), AssessmentAttemptModel.createIndexes(), AssessmentAnswerModel.createIndexes(), CourseCompletionModel.createIndexes(), CertificateModel.createIndexes(), CartItemModel.createIndexes(), CouponModel.createIndexes(), CouponRedemptionModel.createIndexes(), OrderModel.createIndexes(), PaymentModel.createIndexes(), RefundModel.createIndexes(), WebhookEventModel.createIndexes(), SocialProfileModel.createIndexes(), SocialRelationModel.createIndexes(), SocialPostModel.createIndexes(), SocialCommentModel.createIndexes(), CommunityModel.createIndexes(), CommunityMembershipModel.createIndexes(), ConversationModel.createIndexes(), ConversationMemberModel.createIndexes(), SocialMessageModel.createIndexes(), SocialNotificationModel.createIndexes(), SocialNotificationPreferenceModel.createIndexes(), SocialReportModel.createIndexes(), JobCompanyProfileModel.createIndexes(), JobListingModel.createIndexes(), JobApplicationModel.createIndexes(), JobApplicationEventModel.createIndexes(), JobApplicationNoteModel.createIndexes(), SavedJobModel.createIndexes(), JobInterviewModel.createIndexes()]);
  if (!await hasRequiredMongoIndexes()) throw new Error("Required MongoDB indexes are unavailable.");
}

async function transactionTopologyReady(): Promise<boolean> {
  if (!mongoose.connection.db) return false;
  try {
    const hello = await mongoose.connection.db.admin().command({ hello: 1 }, { timeoutMS: 1000 });
    return isTransactionCapableHello(hello as Readonly<Record<string, unknown>>);
  } catch {
    return false;
  }
}

export class DatabaseConnectionError extends Error {
  constructor() {
    super("Unable to connect to MongoDB.");
    this.name = "DatabaseConnectionError";
  }
}

export async function connectDatabase(config: AppConfig): Promise<void> {
  try {
    await mongoose.connect(config.mongoUri, {
      serverSelectionTimeoutMS: config.mongoServerSelectionTimeoutMs,
      autoIndex: false,
    });
    if (!await transactionTopologyReady()) throw new Error("MongoDB topology does not support transactions.");
    await createRequiredIndexes();
  } catch {
    try {
      await disconnectDatabase();
    } catch {
      // Preserve the sanitized connection error if cleanup also fails.
    }
    throw new DatabaseConnectionError();
  }
}

export async function disconnectDatabase(): Promise<void> {
  await mongoose.disconnect();
}

export async function isDatabaseReady(): Promise<boolean> {
  const connection = mongoose.connection;
  if (connection.readyState !== 1 || !connection.db) {
    return false;
  }

  try {
    await connection.db.command({ ping: 1 }, { timeoutMS: 1000 });
    return await transactionTopologyReady() && await hasRequiredMongoIndexes();
  } catch {
    return false;
  }
}
