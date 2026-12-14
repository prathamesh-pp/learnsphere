-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "AccountStatus" AS ENUM ('active', 'suspended', 'deleted');

-- CreateEnum
CREATE TYPE "OrganizationKind" AS ENUM ('institution', 'company', 'program');

-- CreateEnum
CREATE TYPE "OrganizationStatus" AS ENUM ('active', 'suspended', 'archived');

-- CreateEnum
CREATE TYPE "MembershipStatus" AS ENUM ('active', 'suspended', 'left');

-- CreateEnum
CREATE TYPE "OrganizationRole" AS ENUM ('STUDENT', 'INSTRUCTOR', 'RECRUITER', 'HIRING_MANAGER', 'RECRUITMENT_REVIEWER', 'RECRUITMENT_ADMIN', 'COMPANY_ADMIN', 'MENTOR', 'ORGANIZATION_ADMIN');

-- CreateEnum
CREATE TYPE "InvitationStatus" AS ENUM ('pending', 'accepted', 'revoked', 'expired');

-- CreateEnum
CREATE TYPE "CourseStatus" AS ENUM ('draft', 'published', 'archived');

-- CreateEnum
CREATE TYPE "CourseDifficulty" AS ENUM ('beginner', 'intermediate', 'advanced');

-- CreateEnum
CREATE TYPE "CourseOwnerScope" AS ENUM ('organization', 'platform');

-- CreateEnum
CREATE TYPE "CoursePricingMode" AS ENUM ('FREE', 'PAID');

-- CreateEnum
CREATE TYPE "CertificateIssuance" AS ENUM ('automatic', 'instructor');

-- CreateEnum
CREATE TYPE "AssessmentResultVisibility" AS ENUM ('immediate', 'after_grading', 'instructor_only');

-- CreateEnum
CREATE TYPE "LessonContentType" AS ENUM ('text', 'video', 'document', 'resource', 'external_link', 'external_video', 'resources');

-- CreateEnum
CREATE TYPE "LessonStatus" AS ENUM ('draft', 'published');

-- CreateEnum
CREATE TYPE "EnrollmentStatus" AS ENUM ('active', 'completed', 'revoked');

-- CreateEnum
CREATE TYPE "AssessmentType" AS ENUM ('practice_quiz', 'graded_quiz', 'timed_exam', 'assignment');

-- CreateEnum
CREATE TYPE "AssessmentStatus" AS ENUM ('draft', 'published', 'archived');

-- CreateEnum
CREATE TYPE "QuestionType" AS ENUM ('single_choice', 'multiple_select', 'true_false', 'short_answer', 'long_answer', 'fill_blank');

-- CreateEnum
CREATE TYPE "AttemptState" AS ENUM ('IN_PROGRESS', 'SUBMITTED', 'AUTO_SUBMITTED', 'GRADED', 'EXPIRED');

-- CreateEnum
CREATE TYPE "GradingStatus" AS ENUM ('not_started', 'needs_review', 'in_progress', 'finalized');

-- CreateEnum
CREATE TYPE "CompletionStatus" AS ENUM ('pending_approval', 'completed');

-- CreateEnum
CREATE TYPE "CertificateStatus" AS ENUM ('ISSUED', 'REVOKED', 'EXPIRED');

-- CreateEnum
CREATE TYPE "MediaPurpose" AS ENUM ('video', 'document', 'resource');

-- CreateEnum
CREATE TYPE "MediaResourceType" AS ENUM ('video', 'raw');

-- CreateEnum
CREATE TYPE "MediaState" AS ENUM ('ready', 'deletion_requested', 'deleted');

-- CreateEnum
CREATE TYPE "UploadIntentState" AS ENUM ('pending', 'finalized', 'failed', 'rejected', 'expired');

-- CreateEnum
CREATE TYPE "DiscountType" AS ENUM ('percentage', 'fixed_paise');

-- CreateEnum
CREATE TYPE "OrderStatus" AS ENUM ('CREATED', 'PAYMENT_PENDING', 'PAID', 'FAILED', 'CANCELLED', 'REFUND_PENDING', 'PARTIALLY_REFUNDED', 'REFUNDED');

-- CreateEnum
CREATE TYPE "PaymentProvider" AS ENUM ('razorpay');

-- CreateEnum
CREATE TYPE "PaymentStatus" AS ENUM ('PENDING', 'CAPTURED', 'FAILED', 'REFUND_PENDING', 'REFUNDED', 'PARTIALLY_REFUNDED');

-- CreateEnum
CREATE TYPE "RefundStatus" AS ENUM ('REQUESTED', 'PROCESSING', 'PENDING_PROVIDER', 'SUCCEEDED', 'FAILED', 'REJECTED');

-- CreateEnum
CREATE TYPE "WebhookProcessingResult" AS ENUM ('received', 'processing', 'processed', 'failed');

-- CreateEnum
CREATE TYPE "SocialVisibility" AS ENUM ('public', 'connections', 'private');

-- CreateEnum
CREATE TYPE "RelationKind" AS ENUM ('follow', 'connection', 'block');

-- CreateEnum
CREATE TYPE "RelationStatus" AS ENUM ('pending', 'accepted');

-- CreateEnum
CREATE TYPE "PostVisibility" AS ENUM ('public', 'connections', 'organization');

-- CreateEnum
CREATE TYPE "CommunityPrivacy" AS ENUM ('public', 'private');

-- CreateEnum
CREATE TYPE "CommunityRole" AS ENUM ('OWNER', 'MODERATOR', 'MEMBER');

-- CreateEnum
CREATE TYPE "CommunityMembershipStatus" AS ENUM ('pending', 'active', 'removed');

-- CreateEnum
CREATE TYPE "ConversationRole" AS ENUM ('OWNER', 'MEMBER');

-- CreateEnum
CREATE TYPE "ReportTargetType" AS ENUM ('user', 'post', 'comment', 'message', 'community');

-- CreateEnum
CREATE TYPE "ReportStatus" AS ENUM ('open', 'reviewed', 'resolved', 'dismissed');

-- CreateEnum
CREATE TYPE "EmploymentStatus" AS ENUM ('student', 'seeking', 'employed', 'career_break', 'other');

-- CreateEnum
CREATE TYPE "SkillLevel" AS ENUM ('beginner', 'intermediate', 'advanced', 'expert');

-- CreateEnum
CREATE TYPE "JobSizeRange" AS ENUM ('1-10', '11-50', '51-200', '201-500', '501-1000', '1000+', 'undisclosed');

-- CreateEnum
CREATE TYPE "JobEmploymentType" AS ENUM ('full_time', 'part_time', 'contract', 'temporary', 'internship');

-- CreateEnum
CREATE TYPE "OpportunityType" AS ENUM ('JOB', 'INTERNSHIP');

-- CreateEnum
CREATE TYPE "WorkMode" AS ENUM ('remote', 'hybrid', 'onsite');

-- CreateEnum
CREATE TYPE "JobStatus" AS ENUM ('DRAFT', 'PENDING_REVIEW', 'PUBLISHED', 'PAUSED', 'CLOSED', 'ARCHIVED', 'REJECTED');

-- CreateEnum
CREATE TYPE "JobApplicationStatus" AS ENUM ('SUBMITTED', 'UNDER_REVIEW', 'SHORTLISTED', 'INTERVIEW', 'SELECTED', 'OFFERED', 'HIRED', 'REJECTED', 'WITHDRAWN');

-- CreateEnum
CREATE TYPE "JobApplicationEventKind" AS ENUM ('submitted', 'status_changed', 'withdrawn');

-- CreateEnum
CREATE TYPE "InterviewType" AS ENUM ('online', 'phone', 'in_person');

-- CreateEnum
CREATE TYPE "InterviewStatus" AS ENUM ('SCHEDULED', 'CANCELLED', 'COMPLETED');

-- CreateTable
CREATE TABLE "users" (
    "id" VARCHAR(24) NOT NULL DEFAULT substr(md5(gen_random_uuid()::text), 1, 24),
    "emailNormalized" VARCHAR(320) NOT NULL,
    "displayName" VARCHAR(100) NOT NULL,
    "status" "AccountStatus" NOT NULL DEFAULT 'active',
    "emailVerifiedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "usercredentials" (
    "id" VARCHAR(24) NOT NULL DEFAULT substr(md5(gen_random_uuid()::text), 1, 24),
    "userId" VARCHAR(24) NOT NULL,
    "passwordHash" VARCHAR(512) NOT NULL,
    "passwordChangedAt" TIMESTAMPTZ(3) NOT NULL,
    "mfaEnabled" BOOLEAN NOT NULL DEFAULT false,
    "totpSecretEncrypted" VARCHAR(2048),
    "pendingTotpSecretEncrypted" VARCHAR(2048),
    "pendingTotpSessionId" VARCHAR(24),
    "pendingTotpExpiresAt" TIMESTAMPTZ(3),
    "recoveryCodeHashes" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "lastTotpStep" BIGINT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "usercredentials_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "authsessions" (
    "id" VARCHAR(24) NOT NULL DEFAULT substr(md5(gen_random_uuid()::text), 1, 24),
    "userId" VARCHAR(24) NOT NULL,
    "tokenHash" VARCHAR(64) NOT NULL,
    "csrfTokenHash" VARCHAR(64) NOT NULL,
    "lastSeenAt" TIMESTAMPTZ(3) NOT NULL,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "absoluteExpiresAt" TIMESTAMPTZ(3) NOT NULL,
    "revokedAt" TIMESTAMPTZ(3),
    "mfaVerifiedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "authsessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "platformgrants" (
    "id" VARCHAR(24) NOT NULL DEFAULT substr(md5(gen_random_uuid()::text), 1, 24),
    "userId" VARCHAR(24) NOT NULL,
    "roleKey" VARCHAR(40) NOT NULL,
    "permissions" TEXT[],
    "startsAt" TIMESTAMPTZ(3) NOT NULL,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "revokedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "platformgrants_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "organizations" (
    "id" VARCHAR(24) NOT NULL DEFAULT substr(md5(gen_random_uuid()::text), 1, 24),
    "slug" VARCHAR(80) NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "kind" "OrganizationKind" NOT NULL,
    "status" "OrganizationStatus" NOT NULL DEFAULT 'active',
    "settings" JSONB NOT NULL DEFAULT '{}',
    "authorizationVersion" INTEGER NOT NULL DEFAULT 0,
    "createdBy" VARCHAR(24) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "organizations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "organizationmemberships" (
    "id" VARCHAR(24) NOT NULL DEFAULT substr(md5(gen_random_uuid()::text), 1, 24),
    "tenantId" VARCHAR(24) NOT NULL,
    "userId" VARCHAR(24) NOT NULL,
    "status" "MembershipStatus" NOT NULL DEFAULT 'active',
    "joinedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "invitedBy" VARCHAR(24),
    "authorizationVersion" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "organizationmemberships_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "organization_membership_roles" (
    "membershipId" VARCHAR(24) NOT NULL,
    "role" "OrganizationRole" NOT NULL,

    CONSTRAINT "organization_membership_roles_pkey" PRIMARY KEY ("membershipId","role")
);

-- CreateTable
CREATE TABLE "organizationinvitations" (
    "id" VARCHAR(24) NOT NULL DEFAULT substr(md5(gen_random_uuid()::text), 1, 24),
    "tenantId" VARCHAR(24) NOT NULL,
    "emailNormalized" VARCHAR(320) NOT NULL,
    "tokenHash" VARCHAR(64) NOT NULL,
    "invitedBy" VARCHAR(24) NOT NULL,
    "acceptedBy" VARCHAR(24),
    "status" "InvitationStatus" NOT NULL DEFAULT 'pending',
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "acceptedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "organizationinvitations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "organization_invitation_roles" (
    "invitationId" VARCHAR(24) NOT NULL,
    "role" "OrganizationRole" NOT NULL,

    CONSTRAINT "organization_invitation_roles_pkey" PRIMARY KEY ("invitationId","role")
);

-- CreateTable
CREATE TABLE "auditevents" (
    "id" VARCHAR(24) NOT NULL DEFAULT substr(md5(gen_random_uuid()::text), 1, 24),
    "tenantId" VARCHAR(24),
    "actorId" VARCHAR(24),
    "action" VARCHAR(100) NOT NULL,
    "resourceType" VARCHAR(80) NOT NULL,
    "resourceId" VARCHAR(100),
    "requestId" VARCHAR(100) NOT NULL,
    "occurredAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "metadata" JSONB NOT NULL DEFAULT '{}',

    CONSTRAINT "auditevents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "courses" (
    "id" VARCHAR(24) NOT NULL DEFAULT substr(md5(gen_random_uuid()::text), 1, 24),
    "ownerScope" "CourseOwnerScope" NOT NULL,
    "tenantId" VARCHAR(24),
    "ownerId" VARCHAR(24) NOT NULL,
    "createdBy" VARCHAR(24) NOT NULL,
    "title" VARCHAR(160) NOT NULL,
    "slug" VARCHAR(120) NOT NULL,
    "shortDescription" VARCHAR(280) NOT NULL,
    "description" VARCHAR(20000) NOT NULL,
    "learningObjectives" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "prerequisites" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "category" VARCHAR(80) NOT NULL,
    "subcategory" VARCHAR(80) NOT NULL DEFAULT '',
    "difficulty" "CourseDifficulty" NOT NULL,
    "language" VARCHAR(16) NOT NULL DEFAULT 'en',
    "thumbnailReference" VARCHAR(2048),
    "status" "CourseStatus" NOT NULL DEFAULT 'draft',
    "publishedAt" TIMESTAMPTZ(3),
    "estimatedDurationMinutes" INTEGER NOT NULL DEFAULT 0,
    "tags" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "pricingMode" "CoursePricingMode" NOT NULL DEFAULT 'FREE',
    "pricePaise" BIGINT NOT NULL DEFAULT 0,
    "originalPricePaise" BIGINT,
    "offerStartsAt" TIMESTAMPTZ(3),
    "offerEndsAt" TIMESTAMPTZ(3),
    "refundWindowDays" INTEGER NOT NULL DEFAULT 7,
    "pricingAvailable" BOOLEAN NOT NULL DEFAULT true,
    "mutationVersion" INTEGER NOT NULL DEFAULT 0,
    "enrollmentVersion" INTEGER NOT NULL DEFAULT 0,
    "requiredLessonPercentage" DOUBLE PRECISION NOT NULL DEFAULT 100,
    "minimumAssessmentPercentage" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "instructorApprovalRequired" BOOLEAN NOT NULL DEFAULT false,
    "certificateIssuance" "CertificateIssuance" NOT NULL DEFAULT 'automatic',
    "certificateExpiryDays" INTEGER,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "courses_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "course_sections" (
    "id" VARCHAR(24) NOT NULL DEFAULT substr(md5(gen_random_uuid()::text), 1, 24),
    "courseId" VARCHAR(24) NOT NULL,
    "title" VARCHAR(160) NOT NULL,
    "description" VARCHAR(1000) NOT NULL DEFAULT '',
    "position" INTEGER NOT NULL,
    "status" "LessonStatus" NOT NULL DEFAULT 'draft',
    "requiredForCompletion" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "course_sections_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "lessons" (
    "id" VARCHAR(24) NOT NULL DEFAULT substr(md5(gen_random_uuid()::text), 1, 24),
    "tenantId" VARCHAR(24) NOT NULL,
    "courseId" VARCHAR(24) NOT NULL,
    "sectionId" VARCHAR(24),
    "title" VARCHAR(160) NOT NULL,
    "description" VARCHAR(1000) NOT NULL DEFAULT '',
    "contentType" "LessonContentType" NOT NULL,
    "contentData" JSONB,
    "content" VARCHAR(100000),
    "externalUrl" VARCHAR(2048),
    "resourceLinks" JSONB NOT NULL DEFAULT '[]',
    "estimatedDurationMinutes" INTEGER NOT NULL DEFAULT 0,
    "position" INTEGER NOT NULL,
    "status" "LessonStatus" NOT NULL DEFAULT 'draft',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "lessons_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "enrollments" (
    "id" VARCHAR(24) NOT NULL DEFAULT substr(md5(gen_random_uuid()::text), 1, 24),
    "tenantId" VARCHAR(24) NOT NULL,
    "courseId" VARCHAR(24) NOT NULL,
    "studentId" VARCHAR(24) NOT NULL,
    "status" "EnrollmentStatus" NOT NULL DEFAULT 'active',
    "startedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMPTZ(3),
    "completedLessons" INTEGER NOT NULL DEFAULT 0,
    "totalLessons" INTEGER NOT NULL DEFAULT 0,
    "progressPercent" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "progressVersion" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "enrollments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "lessonprogresses" (
    "id" VARCHAR(24) NOT NULL DEFAULT substr(md5(gen_random_uuid()::text), 1, 24),
    "tenantId" VARCHAR(24) NOT NULL,
    "courseId" VARCHAR(24) NOT NULL,
    "enrollmentId" VARCHAR(24) NOT NULL,
    "lessonId" VARCHAR(24) NOT NULL,
    "studentId" VARCHAR(24) NOT NULL,
    "isComplete" BOOLEAN NOT NULL DEFAULT false,
    "completedAt" TIMESTAMPTZ(3),
    "lastAccessedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "watchedSeconds" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "lastPositionSeconds" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "lastHeartbeatAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "lessonprogresses_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "mediaassets" (
    "id" VARCHAR(24) NOT NULL DEFAULT substr(md5(gen_random_uuid()::text), 1, 24),
    "provider" VARCHAR(40) NOT NULL,
    "providerAssetId" VARCHAR(255) NOT NULL,
    "publicId" VARCHAR(255) NOT NULL,
    "tenantId" VARCHAR(24) NOT NULL,
    "courseId" VARCHAR(24) NOT NULL,
    "lessonId" VARCHAR(24) NOT NULL,
    "uploaderId" VARCHAR(24) NOT NULL,
    "intentId" VARCHAR(24) NOT NULL,
    "purpose" "MediaPurpose" NOT NULL,
    "resourceType" "MediaResourceType" NOT NULL,
    "deliveryType" VARCHAR(40) NOT NULL,
    "format" VARCHAR(40) NOT NULL,
    "mimeType" VARCHAR(160) NOT NULL,
    "sizeBytes" BIGINT NOT NULL,
    "durationSeconds" DOUBLE PRECISION,
    "width" INTEGER,
    "height" INTEGER,
    "version" INTEGER NOT NULL,
    "state" "MediaState" NOT NULL DEFAULT 'ready',
    "verifiedAt" TIMESTAMPTZ(3) NOT NULL,
    "deletionRequestedAt" TIMESTAMPTZ(3),
    "deletedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "mediaassets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "mediauploadintents" (
    "id" VARCHAR(24) NOT NULL DEFAULT substr(md5(gen_random_uuid()::text), 1, 24),
    "tenantId" VARCHAR(24) NOT NULL,
    "courseId" VARCHAR(24) NOT NULL,
    "lessonId" VARCHAR(24) NOT NULL,
    "uploaderId" VARCHAR(24) NOT NULL,
    "purpose" "MediaPurpose" NOT NULL,
    "resourceType" "MediaResourceType" NOT NULL,
    "deliveryType" VARCHAR(40) NOT NULL,
    "fileName" VARCHAR(255) NOT NULL,
    "expectedMimeType" VARCHAR(160) NOT NULL,
    "expectedExtension" VARCHAR(20) NOT NULL,
    "expectedSizeBytes" BIGINT NOT NULL,
    "maxSizeBytes" BIGINT NOT NULL,
    "publicId" VARCHAR(255) NOT NULL,
    "state" "UploadIntentState" NOT NULL DEFAULT 'pending',
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "finalizedAt" TIMESTAMPTZ(3),
    "providerAssetId" VARCHAR(255),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "mediauploadintents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "assessments" (
    "id" VARCHAR(24) NOT NULL DEFAULT substr(md5(gen_random_uuid()::text), 1, 24),
    "tenantId" VARCHAR(24) NOT NULL,
    "courseId" VARCHAR(24) NOT NULL,
    "createdBy" VARCHAR(24) NOT NULL,
    "title" VARCHAR(160) NOT NULL,
    "description" VARCHAR(4000) NOT NULL DEFAULT '',
    "instructions" VARCHAR(10000) NOT NULL DEFAULT '',
    "type" "AssessmentType" NOT NULL,
    "status" "AssessmentStatus" NOT NULL DEFAULT 'draft',
    "sectionId" VARCHAR(24),
    "lessonId" VARCHAR(24),
    "totalMarks" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "passingPercentage" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "durationMinutes" INTEGER,
    "attemptLimit" INTEGER NOT NULL DEFAULT 1,
    "availableFrom" TIMESTAMPTZ(3),
    "availableUntil" TIMESTAMPTZ(3),
    "randomizeQuestions" BOOLEAN NOT NULL DEFAULT false,
    "allowAnswerReview" BOOLEAN NOT NULL DEFAULT false,
    "resultVisibility" "AssessmentResultVisibility" NOT NULL DEFAULT 'after_grading',
    "requiredForCompletion" BOOLEAN NOT NULL DEFAULT false,
    "publishedAt" TIMESTAMPTZ(3),
    "mutationVersion" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "assessments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "assessment_questions" (
    "id" VARCHAR(24) NOT NULL DEFAULT substr(md5(gen_random_uuid()::text), 1, 24),
    "tenantId" VARCHAR(24) NOT NULL,
    "courseId" VARCHAR(24) NOT NULL,
    "assessmentId" VARCHAR(24) NOT NULL,
    "type" "QuestionType" NOT NULL,
    "text" VARCHAR(10000) NOT NULL,
    "explanation" VARCHAR(4000) NOT NULL DEFAULT '',
    "marks" DOUBLE PRECISION NOT NULL,
    "position" INTEGER NOT NULL,
    "required" BOOLEAN NOT NULL DEFAULT true,
    "correctAnswers" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "autoGrade" BOOLEAN NOT NULL DEFAULT false,
    "caseSensitive" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "assessment_questions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "assessment_question_options" (
    "id" VARCHAR(24) NOT NULL DEFAULT substr(md5(gen_random_uuid()::text), 1, 24),
    "questionId" VARCHAR(24) NOT NULL,
    "optionKey" VARCHAR(80) NOT NULL,
    "text" VARCHAR(500) NOT NULL,

    CONSTRAINT "assessment_question_options_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "assessment_attempts" (
    "id" VARCHAR(24) NOT NULL DEFAULT substr(md5(gen_random_uuid()::text), 1, 24),
    "tenantId" VARCHAR(24) NOT NULL,
    "courseId" VARCHAR(24) NOT NULL,
    "assessmentId" VARCHAR(24) NOT NULL,
    "studentId" VARCHAR(24) NOT NULL,
    "attemptNumber" INTEGER NOT NULL,
    "state" "AttemptState" NOT NULL DEFAULT 'IN_PROGRESS',
    "startedAt" TIMESTAMPTZ(3) NOT NULL,
    "expiresAt" TIMESTAMPTZ(3),
    "submittedAt" TIMESTAMPTZ(3),
    "autoScore" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "marksAwarded" DOUBLE PRECISION,
    "percentage" DOUBLE PRECISION,
    "passed" BOOLEAN,
    "gradingStatus" "GradingStatus" NOT NULL DEFAULT 'not_started',
    "feedback" VARCHAR(5000) NOT NULL DEFAULT '',
    "gradedBy" VARCHAR(24),
    "gradedAt" TIMESTAMPTZ(3),
    "activeKey" VARCHAR(64),
    "version" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "assessment_attempts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "assessment_attempt_questions" (
    "attemptId" VARCHAR(24) NOT NULL,
    "questionId" VARCHAR(24) NOT NULL,
    "position" INTEGER NOT NULL,

    CONSTRAINT "assessment_attempt_questions_pkey" PRIMARY KEY ("attemptId","position")
);

-- CreateTable
CREATE TABLE "assessment_answers" (
    "id" VARCHAR(24) NOT NULL DEFAULT substr(md5(gen_random_uuid()::text), 1, 24),
    "tenantId" VARCHAR(24) NOT NULL,
    "courseId" VARCHAR(24) NOT NULL,
    "assessmentId" VARCHAR(24) NOT NULL,
    "attemptId" VARCHAR(24) NOT NULL,
    "studentId" VARCHAR(24) NOT NULL,
    "questionId" VARCHAR(24) NOT NULL,
    "answer" JSONB,
    "markedForReview" BOOLEAN NOT NULL DEFAULT false,
    "marksAwarded" DOUBLE PRECISION,
    "feedback" VARCHAR(2000) NOT NULL DEFAULT '',
    "gradedBy" VARCHAR(24),
    "gradedAt" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "assessment_answers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "course_completions" (
    "id" VARCHAR(24) NOT NULL DEFAULT substr(md5(gen_random_uuid()::text), 1, 24),
    "tenantId" VARCHAR(24) NOT NULL,
    "courseId" VARCHAR(24) NOT NULL,
    "enrollmentId" VARCHAR(24) NOT NULL,
    "studentId" VARCHAR(24) NOT NULL,
    "status" "CompletionStatus" NOT NULL,
    "eligibleAt" TIMESTAMPTZ(3) NOT NULL,
    "completedAt" TIMESTAMPTZ(3),
    "approvedBy" VARCHAR(24),
    "policySnapshot" JSONB NOT NULL,
    "detailsSnapshot" JSONB NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "course_completions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "course_required_sections" (
    "courseId" VARCHAR(24) NOT NULL,
    "sectionId" VARCHAR(24) NOT NULL,

    CONSTRAINT "course_required_sections_pkey" PRIMARY KEY ("courseId","sectionId")
);

-- CreateTable
CREATE TABLE "course_required_assessments" (
    "courseId" VARCHAR(24) NOT NULL,
    "assessmentId" VARCHAR(24) NOT NULL,

    CONSTRAINT "course_required_assessments_pkey" PRIMARY KEY ("courseId","assessmentId")
);

-- CreateTable
CREATE TABLE "certificates" (
    "id" VARCHAR(24) NOT NULL DEFAULT substr(md5(gen_random_uuid()::text), 1, 24),
    "certificateId" VARCHAR(120) NOT NULL,
    "tenantId" VARCHAR(24) NOT NULL,
    "courseId" VARCHAR(24) NOT NULL,
    "enrollmentId" VARCHAR(24) NOT NULL,
    "completionId" VARCHAR(24) NOT NULL,
    "studentId" VARCHAR(24) NOT NULL,
    "verificationCodeHash" VARCHAR(64) NOT NULL,
    "verificationCode" VARCHAR(255) NOT NULL,
    "status" "CertificateStatus" NOT NULL DEFAULT 'ISSUED',
    "issuedAt" TIMESTAMPTZ(3) NOT NULL,
    "completedAt" TIMESTAMPTZ(3) NOT NULL,
    "expiresAt" TIMESTAMPTZ(3),
    "revokedAt" TIMESTAMPTZ(3),
    "revokedBy" VARCHAR(24),
    "revocationReason" VARCHAR(1000) NOT NULL DEFAULT '',
    "snapshot" JSONB NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "certificates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cart_items" (
    "id" VARCHAR(24) NOT NULL DEFAULT substr(md5(gen_random_uuid()::text), 1, 24),
    "userId" VARCHAR(24) NOT NULL,
    "courseId" VARCHAR(24) NOT NULL,
    "addedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "cart_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "coupons" (
    "id" VARCHAR(24) NOT NULL DEFAULT substr(md5(gen_random_uuid()::text), 1, 24),
    "code" VARCHAR(80) NOT NULL,
    "tenantId" VARCHAR(24),
    "discountType" "DiscountType" NOT NULL,
    "discountValue" BIGINT NOT NULL,
    "currency" VARCHAR(3) NOT NULL DEFAULT 'INR',
    "startsAt" TIMESTAMPTZ(3) NOT NULL,
    "endsAt" TIMESTAMPTZ(3) NOT NULL,
    "maxRedemptions" INTEGER,
    "redemptionCount" INTEGER NOT NULL DEFAULT 0,
    "perUserLimit" INTEGER NOT NULL DEFAULT 1,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdBy" VARCHAR(24) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "coupons_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "coupon_courses" (
    "couponId" VARCHAR(24) NOT NULL,
    "courseId" VARCHAR(24) NOT NULL,

    CONSTRAINT "coupon_courses_pkey" PRIMARY KEY ("couponId","courseId")
);

-- CreateTable
CREATE TABLE "coupon_redemptions" (
    "id" VARCHAR(24) NOT NULL DEFAULT substr(md5(gen_random_uuid()::text), 1, 24),
    "couponId" VARCHAR(24) NOT NULL,
    "userId" VARCHAR(24) NOT NULL,
    "orderId" VARCHAR(24) NOT NULL,
    "redeemedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "coupon_redemptions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "orders" (
    "id" VARCHAR(24) NOT NULL DEFAULT substr(md5(gen_random_uuid()::text), 1, 24),
    "orderNumber" VARCHAR(40) NOT NULL,
    "idempotencyKey" VARCHAR(200) NOT NULL,
    "userId" VARCHAR(24) NOT NULL,
    "currency" VARCHAR(3) NOT NULL,
    "subtotalPaise" BIGINT NOT NULL,
    "couponDiscountPaise" BIGINT NOT NULL,
    "totalPaise" BIGINT NOT NULL,
    "couponId" VARCHAR(24),
    "couponCode" VARCHAR(80),
    "paymentId" VARCHAR(24),
    "status" "OrderStatus" NOT NULL DEFAULT 'CREATED',
    "paidAt" TIMESTAMPTZ(3),
    "cancelledAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "orders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "order_items" (
    "id" VARCHAR(24) NOT NULL DEFAULT substr(md5(gen_random_uuid()::text), 1, 24),
    "orderId" VARCHAR(24) NOT NULL,
    "courseId" VARCHAR(24) NOT NULL,
    "tenantId" VARCHAR(24) NOT NULL,
    "instructorId" VARCHAR(24) NOT NULL,
    "titleSnapshot" VARCHAR(160) NOT NULL,
    "slugSnapshot" VARCHAR(120) NOT NULL,
    "unitPricePaise" BIGINT NOT NULL,
    "discountPaise" BIGINT NOT NULL,
    "platformFeePaise" BIGINT NOT NULL,
    "instructorNetPaise" BIGINT NOT NULL,
    "refundWindowDays" INTEGER NOT NULL,

    CONSTRAINT "order_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payments" (
    "id" VARCHAR(24) NOT NULL DEFAULT substr(md5(gen_random_uuid()::text), 1, 24),
    "orderId" VARCHAR(24) NOT NULL,
    "userId" VARCHAR(24) NOT NULL,
    "provider" "PaymentProvider" NOT NULL,
    "providerOrderId" VARCHAR(255),
    "providerPaymentId" VARCHAR(255),
    "providerOrderLockUntil" TIMESTAMPTZ(3),
    "amountPaise" BIGINT NOT NULL,
    "currency" VARCHAR(3) NOT NULL,
    "status" "PaymentStatus" NOT NULL DEFAULT 'PENDING',
    "capturedAt" TIMESTAMPTZ(3),
    "refundedPaise" BIGINT NOT NULL DEFAULT 0,
    "lastProviderEventAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "payments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "refunds" (
    "id" VARCHAR(24) NOT NULL DEFAULT substr(md5(gen_random_uuid()::text), 1, 24),
    "orderId" VARCHAR(24) NOT NULL,
    "paymentId" VARCHAR(24) NOT NULL,
    "userId" VARCHAR(24) NOT NULL,
    "amountPaise" BIGINT NOT NULL,
    "reason" VARCHAR(1000) NOT NULL,
    "status" "RefundStatus" NOT NULL DEFAULT 'REQUESTED',
    "providerRefundId" VARCHAR(255),
    "reviewedBy" VARCHAR(24),
    "reviewedAt" TIMESTAMPTZ(3),
    "failureCode" VARCHAR(100) NOT NULL DEFAULT '',
    "requestedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "settledAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "refunds_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payment_webhook_events" (
    "id" VARCHAR(24) NOT NULL DEFAULT substr(md5(gen_random_uuid()::text), 1, 24),
    "provider" "PaymentProvider" NOT NULL,
    "eventId" VARCHAR(100) NOT NULL,
    "eventType" VARCHAR(100) NOT NULL,
    "receivedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "processedAt" TIMESTAMPTZ(3),
    "processingResult" "WebhookProcessingResult" NOT NULL DEFAULT 'received',
    "processingLockUntil" TIMESTAMPTZ(3),
    "payloadHash" VARCHAR(64) NOT NULL,

    CONSTRAINT "payment_webhook_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "socialprofiles" (
    "id" VARCHAR(24) NOT NULL DEFAULT substr(md5(gen_random_uuid()::text), 1, 24),
    "userId" VARCHAR(24) NOT NULL,
    "headline" VARCHAR(160) NOT NULL DEFAULT '',
    "bio" VARCHAR(4000) NOT NULL DEFAULT '',
    "location" VARCHAR(120),
    "locationVisibility" "SocialVisibility" NOT NULL DEFAULT 'private',
    "visibility" "SocialVisibility" NOT NULL DEFAULT 'public',
    "skills" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "education" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "experience" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "links" JSONB NOT NULL DEFAULT '[]',
    "career" JSONB NOT NULL DEFAULT '{}',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "socialprofiles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "socialrelations" (
    "id" VARCHAR(24) NOT NULL DEFAULT substr(md5(gen_random_uuid()::text), 1, 24),
    "fromUserId" VARCHAR(24) NOT NULL,
    "toUserId" VARCHAR(24) NOT NULL,
    "kind" "RelationKind" NOT NULL,
    "status" "RelationStatus" NOT NULL DEFAULT 'accepted',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "socialrelations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "socialposts" (
    "id" VARCHAR(24) NOT NULL DEFAULT substr(md5(gen_random_uuid()::text), 1, 24),
    "authorId" VARCHAR(24) NOT NULL,
    "body" VARCHAR(5000) NOT NULL,
    "visibility" "PostVisibility" NOT NULL DEFAULT 'public',
    "organizationId" VARCHAR(24),
    "communityId" VARCHAR(24),
    "attachmentReferences" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "editedAt" TIMESTAMPTZ(3),
    "removedAt" TIMESTAMPTZ(3),
    "pinned" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "socialposts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "socialcomments" (
    "id" VARCHAR(24) NOT NULL DEFAULT substr(md5(gen_random_uuid()::text), 1, 24),
    "postId" VARCHAR(24) NOT NULL,
    "authorId" VARCHAR(24) NOT NULL,
    "parentId" VARCHAR(24),
    "body" VARCHAR(2000) NOT NULL,
    "editedAt" TIMESTAMPTZ(3),
    "removedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "socialcomments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "communities" (
    "id" VARCHAR(24) NOT NULL DEFAULT substr(md5(gen_random_uuid()::text), 1, 24),
    "ownerId" VARCHAR(24) NOT NULL,
    "organizationId" VARCHAR(24),
    "name" VARCHAR(100) NOT NULL,
    "description" VARCHAR(2000) NOT NULL DEFAULT '',
    "privacy" "CommunityPrivacy" NOT NULL,
    "rules" VARCHAR(4000) NOT NULL DEFAULT '',
    "membershipVersion" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "communities_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "communitymemberships" (
    "id" VARCHAR(24) NOT NULL DEFAULT substr(md5(gen_random_uuid()::text), 1, 24),
    "communityId" VARCHAR(24) NOT NULL,
    "userId" VARCHAR(24) NOT NULL,
    "role" "CommunityRole" NOT NULL,
    "status" "CommunityMembershipStatus" NOT NULL DEFAULT 'active',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "communitymemberships_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "conversations" (
    "id" VARCHAR(24) NOT NULL DEFAULT substr(md5(gen_random_uuid()::text), 1, 24),
    "creatorId" VARCHAR(24) NOT NULL,
    "title" VARCHAR(100),
    "group" BOOLEAN NOT NULL DEFAULT false,
    "lastMessageAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "conversations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "conversationmembers" (
    "id" VARCHAR(24) NOT NULL DEFAULT substr(md5(gen_random_uuid()::text), 1, 24),
    "conversationId" VARCHAR(24) NOT NULL,
    "userId" VARCHAR(24) NOT NULL,
    "role" "ConversationRole" NOT NULL DEFAULT 'MEMBER',
    "lastReadAt" TIMESTAMPTZ(3),
    "muted" BOOLEAN NOT NULL DEFAULT false,
    "archived" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "conversationmembers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "socialmessages" (
    "id" VARCHAR(24) NOT NULL DEFAULT substr(md5(gen_random_uuid()::text), 1, 24),
    "conversationId" VARCHAR(24) NOT NULL,
    "senderId" VARCHAR(24) NOT NULL,
    "body" VARCHAR(5000) NOT NULL,
    "replyToId" VARCHAR(24),
    "editedAt" TIMESTAMPTZ(3),
    "deletedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "socialmessages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "socialnotifications" (
    "id" VARCHAR(24) NOT NULL DEFAULT substr(md5(gen_random_uuid()::text), 1, 24),
    "userId" VARCHAR(24) NOT NULL,
    "actorId" VARCHAR(24),
    "kind" VARCHAR(80) NOT NULL,
    "resourceId" VARCHAR(24),
    "dedupeKey" VARCHAR(255) NOT NULL,
    "readAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "socialnotifications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "socialnotificationpreferences" (
    "id" VARCHAR(24) NOT NULL DEFAULT substr(md5(gen_random_uuid()::text), 1, 24),
    "userId" VARCHAR(24) NOT NULL,
    "follows" BOOLEAN NOT NULL DEFAULT true,
    "connections" BOOLEAN NOT NULL DEFAULT true,
    "mentions" BOOLEAN NOT NULL DEFAULT true,
    "comments" BOOLEAN NOT NULL DEFAULT true,
    "messages" BOOLEAN NOT NULL DEFAULT true,
    "communities" BOOLEAN NOT NULL DEFAULT true,
    "jobs" BOOLEAN NOT NULL DEFAULT true,
    "qa" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "socialnotificationpreferences_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "socialreports" (
    "id" VARCHAR(24) NOT NULL DEFAULT substr(md5(gen_random_uuid()::text), 1, 24),
    "reporterId" VARCHAR(24) NOT NULL,
    "targetType" "ReportTargetType" NOT NULL,
    "targetId" VARCHAR(24) NOT NULL,
    "reason" VARCHAR(1000) NOT NULL,
    "status" "ReportStatus" NOT NULL DEFAULT 'open',
    "resolution" VARCHAR(1000),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "socialreports_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "jobcompanyprofiles" (
    "id" VARCHAR(24) NOT NULL DEFAULT substr(md5(gen_random_uuid()::text), 1, 24),
    "organizationId" VARCHAR(24) NOT NULL,
    "displayName" VARCHAR(120) NOT NULL,
    "description" VARCHAR(5000) NOT NULL DEFAULT '',
    "website" VARCHAR(500),
    "industry" VARCHAR(100) NOT NULL DEFAULT '',
    "sizeRange" "JobSizeRange" NOT NULL DEFAULT 'undisclosed',
    "headquarters" VARCHAR(160) NOT NULL DEFAULT '',
    "operatingLocations" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "companyType" VARCHAR(80) NOT NULL DEFAULT '',
    "logoReference" VARCHAR(200),
    "public" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "jobcompanyprofiles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "joblistings" (
    "id" VARCHAR(24) NOT NULL DEFAULT substr(md5(gen_random_uuid()::text), 1, 24),
    "organizationId" VARCHAR(24) NOT NULL,
    "createdBy" VARCHAR(24) NOT NULL,
    "updatedBy" VARCHAR(24) NOT NULL,
    "title" VARCHAR(160) NOT NULL,
    "description" VARCHAR(12000) NOT NULL,
    "responsibilities" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "qualifications" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "preferredQualifications" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "skills" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "employmentType" "JobEmploymentType" NOT NULL,
    "opportunityType" "OpportunityType" NOT NULL,
    "experienceMinimum" INTEGER NOT NULL DEFAULT 0,
    "experienceMaximum" INTEGER NOT NULL DEFAULT 0,
    "educationRequirements" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "location" VARCHAR(160) NOT NULL DEFAULT '',
    "locationNormalized" VARCHAR(160) NOT NULL DEFAULT '',
    "locations" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "workMode" "WorkMode" NOT NULL,
    "openings" INTEGER NOT NULL DEFAULT 1,
    "compensation" JSONB,
    "benefits" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "applicationDeadline" TIMESTAMPTZ(3),
    "startDate" TIMESTAMPTZ(3),
    "applicationInstructions" VARCHAR(3000) NOT NULL DEFAULT '',
    "status" "JobStatus" NOT NULL DEFAULT 'DRAFT',
    "moderationReason" VARCHAR(1000),
    "publishedAt" TIMESTAMPTZ(3),
    "mutationVersion" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "joblistings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "job_application_questions" (
    "id" VARCHAR(24) NOT NULL DEFAULT substr(md5(gen_random_uuid()::text), 1, 24),
    "listingId" VARCHAR(24) NOT NULL,
    "questionKey" VARCHAR(40) NOT NULL,
    "prompt" VARCHAR(500) NOT NULL,
    "position" INTEGER NOT NULL,
    "required" BOOLEAN NOT NULL DEFAULT true,
    "type" VARCHAR(16) NOT NULL DEFAULT 'text',

    CONSTRAINT "job_application_questions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "jobapplications" (
    "id" VARCHAR(24) NOT NULL DEFAULT substr(md5(gen_random_uuid()::text), 1, 24),
    "listingId" VARCHAR(24) NOT NULL,
    "organizationId" VARCHAR(24) NOT NULL,
    "candidateId" VARCHAR(24) NOT NULL,
    "coverLetter" VARCHAR(5000) NOT NULL DEFAULT '',
    "resumeReference" VARCHAR(200),
    "status" "JobApplicationStatus" NOT NULL DEFAULT 'SUBMITTED',
    "version" INTEGER NOT NULL DEFAULT 0,
    "submittedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "withdrawnAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "jobapplications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "job_application_answers" (
    "id" VARCHAR(24) NOT NULL DEFAULT substr(md5(gen_random_uuid()::text), 1, 24),
    "applicationId" VARCHAR(24) NOT NULL,
    "questionId" VARCHAR(24) NOT NULL,
    "answer" VARCHAR(4000) NOT NULL DEFAULT '',

    CONSTRAINT "job_application_answers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "jobapplicationevents" (
    "id" VARCHAR(24) NOT NULL DEFAULT substr(md5(gen_random_uuid()::text), 1, 24),
    "applicationId" VARCHAR(24) NOT NULL,
    "organizationId" VARCHAR(24) NOT NULL,
    "actorId" VARCHAR(24) NOT NULL,
    "fromStatus" "JobApplicationStatus",
    "toStatus" "JobApplicationStatus",
    "kind" "JobApplicationEventKind" NOT NULL,
    "candidateVisible" BOOLEAN NOT NULL DEFAULT true,
    "note" VARCHAR(1000),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "jobapplicationevents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "jobapplicationnotes" (
    "id" VARCHAR(24) NOT NULL DEFAULT substr(md5(gen_random_uuid()::text), 1, 24),
    "applicationId" VARCHAR(24) NOT NULL,
    "organizationId" VARCHAR(24) NOT NULL,
    "authorId" VARCHAR(24) NOT NULL,
    "body" VARCHAR(4000) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "jobapplicationnotes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "savedjobs" (
    "id" VARCHAR(24) NOT NULL DEFAULT substr(md5(gen_random_uuid()::text), 1, 24),
    "userId" VARCHAR(24) NOT NULL,
    "listingId" VARCHAR(24) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "savedjobs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "jobinterviews" (
    "id" VARCHAR(24) NOT NULL DEFAULT substr(md5(gen_random_uuid()::text), 1, 24),
    "applicationId" VARCHAR(24) NOT NULL,
    "organizationId" VARCHAR(24) NOT NULL,
    "createdBy" VARCHAR(24) NOT NULL,
    "title" VARCHAR(160) NOT NULL,
    "type" "InterviewType" NOT NULL,
    "startsAt" TIMESTAMPTZ(3) NOT NULL,
    "durationMinutes" INTEGER NOT NULL,
    "timezone" VARCHAR(80) NOT NULL,
    "location" VARCHAR(500),
    "meetingDetails" VARCHAR(1000),
    "candidateInstructions" VARCHAR(2000) NOT NULL DEFAULT '',
    "status" "InterviewStatus" NOT NULL DEFAULT 'SCHEDULED',
    "internalFeedback" VARCHAR(4000),
    "candidateFeedback" VARCHAR(2000),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "jobinterviews_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "job_interview_interviewers" (
    "interviewId" VARCHAR(24) NOT NULL,
    "userId" VARCHAR(24) NOT NULL,

    CONSTRAINT "job_interview_interviewers_pkey" PRIMARY KEY ("interviewId","userId")
);

-- CreateIndex
CREATE UNIQUE INDEX "users_emailNormalized_key" ON "users"("emailNormalized");

-- CreateIndex
CREATE UNIQUE INDEX "usercredentials_userId_key" ON "usercredentials"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "authsessions_tokenHash_key" ON "authsessions"("tokenHash");

-- CreateIndex
CREATE INDEX "authsessions_userId_expiresAt_idx" ON "authsessions"("userId", "expiresAt");

-- CreateIndex
CREATE INDEX "authsessions_expiresAt_idx" ON "authsessions"("expiresAt");

-- CreateIndex
CREATE INDEX "platformgrants_userId_roleKey_revokedAt_startsAt_expiresAt_idx" ON "platformgrants"("userId", "roleKey", "revokedAt", "startsAt", "expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "organizations_slug_key" ON "organizations"("slug");

-- CreateIndex
CREATE INDEX "organizations_status_kind_idx" ON "organizations"("status", "kind");

-- CreateIndex
CREATE INDEX "organizationmemberships_userId_status_idx" ON "organizationmemberships"("userId", "status");

-- CreateIndex
CREATE INDEX "organizationmemberships_tenantId_status_idx" ON "organizationmemberships"("tenantId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "organizationmemberships_tenantId_userId_key" ON "organizationmemberships"("tenantId", "userId");

-- CreateIndex
CREATE INDEX "organization_membership_roles_role_membershipId_idx" ON "organization_membership_roles"("role", "membershipId");

-- CreateIndex
CREATE UNIQUE INDEX "organizationinvitations_tokenHash_key" ON "organizationinvitations"("tokenHash");

-- CreateIndex
CREATE INDEX "organizationinvitations_tenantId_emailNormalized_status_idx" ON "organizationinvitations"("tenantId", "emailNormalized", "status");

-- CreateIndex
CREATE INDEX "organizationinvitations_expiresAt_status_idx" ON "organizationinvitations"("expiresAt", "status");

-- CreateIndex
CREATE INDEX "auditevents_tenantId_occurredAt_idx" ON "auditevents"("tenantId", "occurredAt" DESC);

-- CreateIndex
CREATE INDEX "auditevents_actorId_occurredAt_idx" ON "auditevents"("actorId", "occurredAt" DESC);

-- CreateIndex
CREATE INDEX "auditevents_resourceType_resourceId_occurredAt_idx" ON "auditevents"("resourceType", "resourceId", "occurredAt" DESC);

-- CreateIndex
CREATE INDEX "courses_tenantId_status_createdAt_id_idx" ON "courses"("tenantId", "status", "createdAt" DESC, "id" DESC);

-- CreateIndex
CREATE INDEX "courses_tenantId_ownerId_updatedAt_id_idx" ON "courses"("tenantId", "ownerId", "updatedAt" DESC, "id" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "courses_tenantId_slug_key" ON "courses"("tenantId", "slug");

-- CreateIndex
CREATE INDEX "course_sections_courseId_position_idx" ON "course_sections"("courseId", "position");

-- CreateIndex
CREATE UNIQUE INDEX "course_sections_courseId_position_key" ON "course_sections"("courseId", "position");

-- CreateIndex
CREATE INDEX "lessons_tenantId_courseId_status_position_idx" ON "lessons"("tenantId", "courseId", "status", "position");

-- CreateIndex
CREATE UNIQUE INDEX "lessons_courseId_position_key" ON "lessons"("courseId", "position");

-- CreateIndex
CREATE INDEX "enrollments_studentId_status_updatedAt_id_idx" ON "enrollments"("studentId", "status", "updatedAt" DESC, "id" DESC);

-- CreateIndex
CREATE INDEX "enrollments_tenantId_courseId_status_idx" ON "enrollments"("tenantId", "courseId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "enrollments_tenantId_courseId_studentId_key" ON "enrollments"("tenantId", "courseId", "studentId");

-- CreateIndex
CREATE INDEX "lessonprogresses_tenantId_courseId_studentId_idx" ON "lessonprogresses"("tenantId", "courseId", "studentId");

-- CreateIndex
CREATE UNIQUE INDEX "lessonprogresses_enrollmentId_lessonId_key" ON "lessonprogresses"("enrollmentId", "lessonId");

-- CreateIndex
CREATE UNIQUE INDEX "mediaassets_providerAssetId_key" ON "mediaassets"("providerAssetId");

-- CreateIndex
CREATE UNIQUE INDEX "mediaassets_publicId_key" ON "mediaassets"("publicId");

-- CreateIndex
CREATE UNIQUE INDEX "mediaassets_intentId_key" ON "mediaassets"("intentId");

-- CreateIndex
CREATE INDEX "mediaassets_tenantId_courseId_lessonId_state_idx" ON "mediaassets"("tenantId", "courseId", "lessonId", "state");

-- CreateIndex
CREATE UNIQUE INDEX "mediauploadintents_publicId_key" ON "mediauploadintents"("publicId");

-- CreateIndex
CREATE INDEX "mediauploadintents_uploaderId_state_expiresAt_idx" ON "mediauploadintents"("uploaderId", "state", "expiresAt");

-- CreateIndex
CREATE INDEX "mediauploadintents_expiresAt_idx" ON "mediauploadintents"("expiresAt");

-- CreateIndex
CREATE INDEX "assessments_tenantId_courseId_status_availableFrom_availabl_idx" ON "assessments"("tenantId", "courseId", "status", "availableFrom", "availableUntil");

-- CreateIndex
CREATE INDEX "assessments_courseId_status_createdAt_idx" ON "assessments"("courseId", "status", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "assessment_questions_tenantId_courseId_assessmentId_idx" ON "assessment_questions"("tenantId", "courseId", "assessmentId");

-- CreateIndex
CREATE UNIQUE INDEX "assessment_questions_assessmentId_position_key" ON "assessment_questions"("assessmentId", "position");

-- CreateIndex
CREATE UNIQUE INDEX "assessment_question_options_questionId_optionKey_key" ON "assessment_question_options"("questionId", "optionKey");

-- CreateIndex
CREATE INDEX "assessment_attempts_tenantId_courseId_assessmentId_studentI_idx" ON "assessment_attempts"("tenantId", "courseId", "assessmentId", "studentId", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "assessment_attempts_tenantId_assessmentId_state_submittedAt_idx" ON "assessment_attempts"("tenantId", "assessmentId", "state", "submittedAt" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "assessment_attempts_assessmentId_studentId_attemptNumber_key" ON "assessment_attempts"("assessmentId", "studentId", "attemptNumber");

-- CreateIndex
CREATE UNIQUE INDEX "assessment_attempts_activeKey_key" ON "assessment_attempts"("activeKey");

-- CreateIndex
CREATE UNIQUE INDEX "assessment_attempt_questions_attemptId_questionId_key" ON "assessment_attempt_questions"("attemptId", "questionId");

-- CreateIndex
CREATE INDEX "assessment_answers_tenantId_courseId_assessmentId_studentId_idx" ON "assessment_answers"("tenantId", "courseId", "assessmentId", "studentId", "attemptId");

-- CreateIndex
CREATE UNIQUE INDEX "assessment_answers_attemptId_questionId_key" ON "assessment_answers"("attemptId", "questionId");

-- CreateIndex
CREATE UNIQUE INDEX "course_completions_enrollmentId_key" ON "course_completions"("enrollmentId");

-- CreateIndex
CREATE INDEX "course_completions_tenantId_courseId_status_eligibleAt_idx" ON "course_completions"("tenantId", "courseId", "status", "eligibleAt" DESC);

-- CreateIndex
CREATE INDEX "course_completions_studentId_completedAt_idx" ON "course_completions"("studentId", "completedAt" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "certificates_certificateId_key" ON "certificates"("certificateId");

-- CreateIndex
CREATE UNIQUE INDEX "certificates_enrollmentId_key" ON "certificates"("enrollmentId");

-- CreateIndex
CREATE UNIQUE INDEX "certificates_completionId_key" ON "certificates"("completionId");

-- CreateIndex
CREATE UNIQUE INDEX "certificates_verificationCodeHash_key" ON "certificates"("verificationCodeHash");

-- CreateIndex
CREATE INDEX "certificates_tenantId_courseId_issuedAt_idx" ON "certificates"("tenantId", "courseId", "issuedAt" DESC);

-- CreateIndex
CREATE INDEX "certificates_studentId_issuedAt_idx" ON "certificates"("studentId", "issuedAt" DESC);

-- CreateIndex
CREATE INDEX "certificates_tenantId_status_issuedAt_idx" ON "certificates"("tenantId", "status", "issuedAt" DESC);

-- CreateIndex
CREATE INDEX "cart_items_userId_addedAt_idx" ON "cart_items"("userId", "addedAt" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "cart_items_userId_courseId_key" ON "cart_items"("userId", "courseId");

-- CreateIndex
CREATE UNIQUE INDEX "coupons_code_key" ON "coupons"("code");

-- CreateIndex
CREATE INDEX "coupons_tenantId_active_startsAt_endsAt_idx" ON "coupons"("tenantId", "active", "startsAt", "endsAt");

-- CreateIndex
CREATE UNIQUE INDEX "coupon_redemptions_orderId_key" ON "coupon_redemptions"("orderId");

-- CreateIndex
CREATE INDEX "coupon_redemptions_couponId_userId_idx" ON "coupon_redemptions"("couponId", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "orders_orderNumber_key" ON "orders"("orderNumber");

-- CreateIndex
CREATE UNIQUE INDEX "orders_paymentId_key" ON "orders"("paymentId");

-- CreateIndex
CREATE INDEX "orders_userId_createdAt_idx" ON "orders"("userId", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "orders_status_createdAt_idx" ON "orders"("status", "createdAt" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "orders_userId_idempotencyKey_key" ON "orders"("userId", "idempotencyKey");

-- CreateIndex
CREATE INDEX "order_items_courseId_orderId_idx" ON "order_items"("courseId", "orderId");

-- CreateIndex
CREATE UNIQUE INDEX "payments_providerOrderId_key" ON "payments"("providerOrderId");

-- CreateIndex
CREATE UNIQUE INDEX "payments_providerPaymentId_key" ON "payments"("providerPaymentId");

-- CreateIndex
CREATE INDEX "payments_orderId_createdAt_idx" ON "payments"("orderId", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "payments_userId_createdAt_idx" ON "payments"("userId", "createdAt" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "refunds_providerRefundId_key" ON "refunds"("providerRefundId");

-- CreateIndex
CREATE INDEX "refunds_orderId_createdAt_idx" ON "refunds"("orderId", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "refunds_status_createdAt_idx" ON "refunds"("status", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "payment_webhook_events_receivedAt_idx" ON "payment_webhook_events"("receivedAt" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "payment_webhook_events_provider_eventId_key" ON "payment_webhook_events"("provider", "eventId");

-- CreateIndex
CREATE UNIQUE INDEX "socialprofiles_userId_key" ON "socialprofiles"("userId");

-- CreateIndex
CREATE INDEX "socialrelations_toUserId_kind_status_createdAt_idx" ON "socialrelations"("toUserId", "kind", "status", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "socialrelations_fromUserId_kind_status_createdAt_idx" ON "socialrelations"("fromUserId", "kind", "status", "createdAt" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "socialrelations_fromUserId_toUserId_kind_key" ON "socialrelations"("fromUserId", "toUserId", "kind");

-- CreateIndex
CREATE INDEX "socialposts_visibility_createdAt_id_idx" ON "socialposts"("visibility", "createdAt" DESC, "id" DESC);

-- CreateIndex
CREATE INDEX "socialposts_authorId_createdAt_id_idx" ON "socialposts"("authorId", "createdAt" DESC, "id" DESC);

-- CreateIndex
CREATE INDEX "socialposts_communityId_createdAt_id_idx" ON "socialposts"("communityId", "createdAt" DESC, "id" DESC);

-- CreateIndex
CREATE INDEX "socialcomments_postId_createdAt_id_idx" ON "socialcomments"("postId", "createdAt", "id");

-- CreateIndex
CREATE INDEX "communities_privacy_createdAt_idx" ON "communities"("privacy", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "communitymemberships_userId_status_idx" ON "communitymemberships"("userId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "communitymemberships_communityId_userId_key" ON "communitymemberships"("communityId", "userId");

-- CreateIndex
CREATE INDEX "conversationmembers_userId_archived_updatedAt_idx" ON "conversationmembers"("userId", "archived", "updatedAt" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "conversationmembers_conversationId_userId_key" ON "conversationmembers"("conversationId", "userId");

-- CreateIndex
CREATE INDEX "socialmessages_conversationId_createdAt_id_idx" ON "socialmessages"("conversationId", "createdAt" DESC, "id" DESC);

-- CreateIndex
CREATE INDEX "socialnotifications_userId_readAt_createdAt_idx" ON "socialnotifications"("userId", "readAt", "createdAt" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "socialnotifications_userId_dedupeKey_key" ON "socialnotifications"("userId", "dedupeKey");

-- CreateIndex
CREATE UNIQUE INDEX "socialnotificationpreferences_userId_key" ON "socialnotificationpreferences"("userId");

-- CreateIndex
CREATE INDEX "socialreports_status_createdAt_idx" ON "socialreports"("status", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "socialreports_reporterId_targetType_targetId_key" ON "socialreports"("reporterId", "targetType", "targetId");

-- CreateIndex
CREATE UNIQUE INDEX "jobcompanyprofiles_organizationId_key" ON "jobcompanyprofiles"("organizationId");

-- CreateIndex
CREATE INDEX "jobcompanyprofiles_displayName_idx" ON "jobcompanyprofiles"("displayName");

-- CreateIndex
CREATE INDEX "joblistings_status_createdAt_id_idx" ON "joblistings"("status", "createdAt" DESC, "id" DESC);

-- CreateIndex
CREATE INDEX "joblistings_organizationId_status_updatedAt_id_idx" ON "joblistings"("organizationId", "status", "updatedAt" DESC, "id" DESC);

-- CreateIndex
CREATE INDEX "joblistings_status_opportunityType_workMode_createdAt_id_idx" ON "joblistings"("status", "opportunityType", "workMode", "createdAt" DESC, "id" DESC);

-- CreateIndex
CREATE INDEX "joblistings_status_locationNormalized_createdAt_id_idx" ON "joblistings"("status", "locationNormalized", "createdAt" DESC, "id" DESC);

-- CreateIndex
CREATE INDEX "joblistings_status_applicationDeadline_id_idx" ON "joblistings"("status", "applicationDeadline", "id");

-- CreateIndex
CREATE UNIQUE INDEX "job_application_questions_listingId_questionKey_key" ON "job_application_questions"("listingId", "questionKey");

-- CreateIndex
CREATE UNIQUE INDEX "job_application_questions_listingId_position_key" ON "job_application_questions"("listingId", "position");

-- CreateIndex
CREATE INDEX "jobapplications_candidateId_createdAt_id_idx" ON "jobapplications"("candidateId", "createdAt" DESC, "id" DESC);

-- CreateIndex
CREATE INDEX "jobapplications_organizationId_listingId_status_createdAt_i_idx" ON "jobapplications"("organizationId", "listingId", "status", "createdAt" DESC, "id" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "jobapplications_listingId_candidateId_key" ON "jobapplications"("listingId", "candidateId");

-- CreateIndex
CREATE UNIQUE INDEX "job_application_answers_applicationId_questionId_key" ON "job_application_answers"("applicationId", "questionId");

-- CreateIndex
CREATE INDEX "jobapplicationevents_applicationId_createdAt_id_idx" ON "jobapplicationevents"("applicationId", "createdAt" DESC, "id" DESC);

-- CreateIndex
CREATE INDEX "jobapplicationnotes_organizationId_applicationId_createdAt__idx" ON "jobapplicationnotes"("organizationId", "applicationId", "createdAt" DESC, "id" DESC);

-- CreateIndex
CREATE INDEX "savedjobs_userId_createdAt_id_idx" ON "savedjobs"("userId", "createdAt" DESC, "id" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "savedjobs_userId_listingId_key" ON "savedjobs"("userId", "listingId");

-- CreateIndex
CREATE INDEX "jobinterviews_organizationId_startsAt_id_idx" ON "jobinterviews"("organizationId", "startsAt", "id");

-- CreateIndex
CREATE INDEX "jobinterviews_applicationId_startsAt_idx" ON "jobinterviews"("applicationId", "startsAt");

-- AddForeignKey
ALTER TABLE "usercredentials" ADD CONSTRAINT "usercredentials_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "usercredentials" ADD CONSTRAINT "usercredentials_pendingTotpSessionId_fkey" FOREIGN KEY ("pendingTotpSessionId") REFERENCES "authsessions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "authsessions" ADD CONSTRAINT "authsessions_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "platformgrants" ADD CONSTRAINT "platformgrants_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "organizations" ADD CONSTRAINT "organizations_createdBy_fkey" FOREIGN KEY ("createdBy") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "organizationmemberships" ADD CONSTRAINT "organizationmemberships_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "organizationmemberships" ADD CONSTRAINT "organizationmemberships_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "organizationmemberships" ADD CONSTRAINT "organizationmemberships_invitedBy_fkey" FOREIGN KEY ("invitedBy") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "organization_membership_roles" ADD CONSTRAINT "organization_membership_roles_membershipId_fkey" FOREIGN KEY ("membershipId") REFERENCES "organizationmemberships"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "organizationinvitations" ADD CONSTRAINT "organizationinvitations_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "organizationinvitations" ADD CONSTRAINT "organizationinvitations_invitedBy_fkey" FOREIGN KEY ("invitedBy") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "organizationinvitations" ADD CONSTRAINT "organizationinvitations_acceptedBy_fkey" FOREIGN KEY ("acceptedBy") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "organization_invitation_roles" ADD CONSTRAINT "organization_invitation_roles_invitationId_fkey" FOREIGN KEY ("invitationId") REFERENCES "organizationinvitations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "auditevents" ADD CONSTRAINT "auditevents_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "auditevents" ADD CONSTRAINT "auditevents_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "courses" ADD CONSTRAINT "courses_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "courses" ADD CONSTRAINT "courses_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "courses" ADD CONSTRAINT "courses_createdBy_fkey" FOREIGN KEY ("createdBy") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "course_sections" ADD CONSTRAINT "course_sections_courseId_fkey" FOREIGN KEY ("courseId") REFERENCES "courses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lessons" ADD CONSTRAINT "lessons_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lessons" ADD CONSTRAINT "lessons_courseId_fkey" FOREIGN KEY ("courseId") REFERENCES "courses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lessons" ADD CONSTRAINT "lessons_sectionId_fkey" FOREIGN KEY ("sectionId") REFERENCES "course_sections"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "enrollments" ADD CONSTRAINT "enrollments_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "enrollments" ADD CONSTRAINT "enrollments_courseId_fkey" FOREIGN KEY ("courseId") REFERENCES "courses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "enrollments" ADD CONSTRAINT "enrollments_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lessonprogresses" ADD CONSTRAINT "lessonprogresses_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lessonprogresses" ADD CONSTRAINT "lessonprogresses_courseId_fkey" FOREIGN KEY ("courseId") REFERENCES "courses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lessonprogresses" ADD CONSTRAINT "lessonprogresses_enrollmentId_fkey" FOREIGN KEY ("enrollmentId") REFERENCES "enrollments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lessonprogresses" ADD CONSTRAINT "lessonprogresses_lessonId_fkey" FOREIGN KEY ("lessonId") REFERENCES "lessons"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lessonprogresses" ADD CONSTRAINT "lessonprogresses_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mediaassets" ADD CONSTRAINT "mediaassets_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mediaassets" ADD CONSTRAINT "mediaassets_courseId_fkey" FOREIGN KEY ("courseId") REFERENCES "courses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mediaassets" ADD CONSTRAINT "mediaassets_lessonId_fkey" FOREIGN KEY ("lessonId") REFERENCES "lessons"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mediaassets" ADD CONSTRAINT "mediaassets_uploaderId_fkey" FOREIGN KEY ("uploaderId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mediaassets" ADD CONSTRAINT "mediaassets_intentId_fkey" FOREIGN KEY ("intentId") REFERENCES "mediauploadintents"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mediauploadintents" ADD CONSTRAINT "mediauploadintents_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mediauploadintents" ADD CONSTRAINT "mediauploadintents_courseId_fkey" FOREIGN KEY ("courseId") REFERENCES "courses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mediauploadintents" ADD CONSTRAINT "mediauploadintents_lessonId_fkey" FOREIGN KEY ("lessonId") REFERENCES "lessons"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mediauploadintents" ADD CONSTRAINT "mediauploadintents_uploaderId_fkey" FOREIGN KEY ("uploaderId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assessments" ADD CONSTRAINT "assessments_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assessments" ADD CONSTRAINT "assessments_courseId_fkey" FOREIGN KEY ("courseId") REFERENCES "courses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assessments" ADD CONSTRAINT "assessments_createdBy_fkey" FOREIGN KEY ("createdBy") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assessments" ADD CONSTRAINT "assessments_sectionId_fkey" FOREIGN KEY ("sectionId") REFERENCES "course_sections"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assessments" ADD CONSTRAINT "assessments_lessonId_fkey" FOREIGN KEY ("lessonId") REFERENCES "lessons"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assessment_questions" ADD CONSTRAINT "assessment_questions_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assessment_questions" ADD CONSTRAINT "assessment_questions_courseId_fkey" FOREIGN KEY ("courseId") REFERENCES "courses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assessment_questions" ADD CONSTRAINT "assessment_questions_assessmentId_fkey" FOREIGN KEY ("assessmentId") REFERENCES "assessments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assessment_question_options" ADD CONSTRAINT "assessment_question_options_questionId_fkey" FOREIGN KEY ("questionId") REFERENCES "assessment_questions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assessment_attempts" ADD CONSTRAINT "assessment_attempts_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assessment_attempts" ADD CONSTRAINT "assessment_attempts_courseId_fkey" FOREIGN KEY ("courseId") REFERENCES "courses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assessment_attempts" ADD CONSTRAINT "assessment_attempts_assessmentId_fkey" FOREIGN KEY ("assessmentId") REFERENCES "assessments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assessment_attempts" ADD CONSTRAINT "assessment_attempts_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assessment_attempts" ADD CONSTRAINT "assessment_attempts_gradedBy_fkey" FOREIGN KEY ("gradedBy") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assessment_attempt_questions" ADD CONSTRAINT "assessment_attempt_questions_attemptId_fkey" FOREIGN KEY ("attemptId") REFERENCES "assessment_attempts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assessment_attempt_questions" ADD CONSTRAINT "assessment_attempt_questions_questionId_fkey" FOREIGN KEY ("questionId") REFERENCES "assessment_questions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assessment_answers" ADD CONSTRAINT "assessment_answers_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assessment_answers" ADD CONSTRAINT "assessment_answers_courseId_fkey" FOREIGN KEY ("courseId") REFERENCES "courses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assessment_answers" ADD CONSTRAINT "assessment_answers_assessmentId_fkey" FOREIGN KEY ("assessmentId") REFERENCES "assessments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assessment_answers" ADD CONSTRAINT "assessment_answers_attemptId_fkey" FOREIGN KEY ("attemptId") REFERENCES "assessment_attempts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assessment_answers" ADD CONSTRAINT "assessment_answers_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assessment_answers" ADD CONSTRAINT "assessment_answers_questionId_fkey" FOREIGN KEY ("questionId") REFERENCES "assessment_questions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assessment_answers" ADD CONSTRAINT "assessment_answers_gradedBy_fkey" FOREIGN KEY ("gradedBy") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "course_completions" ADD CONSTRAINT "course_completions_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "course_completions" ADD CONSTRAINT "course_completions_courseId_fkey" FOREIGN KEY ("courseId") REFERENCES "courses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "course_completions" ADD CONSTRAINT "course_completions_enrollmentId_fkey" FOREIGN KEY ("enrollmentId") REFERENCES "enrollments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "course_completions" ADD CONSTRAINT "course_completions_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "course_completions" ADD CONSTRAINT "course_completions_approvedBy_fkey" FOREIGN KEY ("approvedBy") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "course_required_sections" ADD CONSTRAINT "course_required_sections_courseId_fkey" FOREIGN KEY ("courseId") REFERENCES "courses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "course_required_sections" ADD CONSTRAINT "course_required_sections_sectionId_fkey" FOREIGN KEY ("sectionId") REFERENCES "course_sections"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "course_required_assessments" ADD CONSTRAINT "course_required_assessments_courseId_fkey" FOREIGN KEY ("courseId") REFERENCES "courses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "course_required_assessments" ADD CONSTRAINT "course_required_assessments_assessmentId_fkey" FOREIGN KEY ("assessmentId") REFERENCES "assessments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "certificates" ADD CONSTRAINT "certificates_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "certificates" ADD CONSTRAINT "certificates_courseId_fkey" FOREIGN KEY ("courseId") REFERENCES "courses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "certificates" ADD CONSTRAINT "certificates_enrollmentId_fkey" FOREIGN KEY ("enrollmentId") REFERENCES "enrollments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "certificates" ADD CONSTRAINT "certificates_completionId_fkey" FOREIGN KEY ("completionId") REFERENCES "course_completions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "certificates" ADD CONSTRAINT "certificates_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "certificates" ADD CONSTRAINT "certificates_revokedBy_fkey" FOREIGN KEY ("revokedBy") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cart_items" ADD CONSTRAINT "cart_items_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cart_items" ADD CONSTRAINT "cart_items_courseId_fkey" FOREIGN KEY ("courseId") REFERENCES "courses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "coupons" ADD CONSTRAINT "coupons_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "coupons" ADD CONSTRAINT "coupons_createdBy_fkey" FOREIGN KEY ("createdBy") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "coupon_courses" ADD CONSTRAINT "coupon_courses_couponId_fkey" FOREIGN KEY ("couponId") REFERENCES "coupons"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "coupon_courses" ADD CONSTRAINT "coupon_courses_courseId_fkey" FOREIGN KEY ("courseId") REFERENCES "courses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "coupon_redemptions" ADD CONSTRAINT "coupon_redemptions_couponId_fkey" FOREIGN KEY ("couponId") REFERENCES "coupons"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "coupon_redemptions" ADD CONSTRAINT "coupon_redemptions_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "coupon_redemptions" ADD CONSTRAINT "coupon_redemptions_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "orders" ADD CONSTRAINT "orders_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "orders" ADD CONSTRAINT "orders_couponId_fkey" FOREIGN KEY ("couponId") REFERENCES "coupons"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "orders" ADD CONSTRAINT "orders_paymentId_fkey" FOREIGN KEY ("paymentId") REFERENCES "payments"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_courseId_fkey" FOREIGN KEY ("courseId") REFERENCES "courses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_instructorId_fkey" FOREIGN KEY ("instructorId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_paymentId_fkey" FOREIGN KEY ("paymentId") REFERENCES "payments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_reviewedBy_fkey" FOREIGN KEY ("reviewedBy") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "socialprofiles" ADD CONSTRAINT "socialprofiles_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "socialrelations" ADD CONSTRAINT "socialrelations_fromUserId_fkey" FOREIGN KEY ("fromUserId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "socialrelations" ADD CONSTRAINT "socialrelations_toUserId_fkey" FOREIGN KEY ("toUserId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "socialposts" ADD CONSTRAINT "socialposts_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "socialposts" ADD CONSTRAINT "socialposts_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "socialposts" ADD CONSTRAINT "socialposts_communityId_fkey" FOREIGN KEY ("communityId") REFERENCES "communities"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "socialcomments" ADD CONSTRAINT "socialcomments_postId_fkey" FOREIGN KEY ("postId") REFERENCES "socialposts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "socialcomments" ADD CONSTRAINT "socialcomments_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "socialcomments" ADD CONSTRAINT "socialcomments_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "socialcomments"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "communities" ADD CONSTRAINT "communities_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "communities" ADD CONSTRAINT "communities_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "communitymemberships" ADD CONSTRAINT "communitymemberships_communityId_fkey" FOREIGN KEY ("communityId") REFERENCES "communities"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "communitymemberships" ADD CONSTRAINT "communitymemberships_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_creatorId_fkey" FOREIGN KEY ("creatorId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "conversationmembers" ADD CONSTRAINT "conversationmembers_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "conversations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "conversationmembers" ADD CONSTRAINT "conversationmembers_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "socialmessages" ADD CONSTRAINT "socialmessages_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "conversations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "socialmessages" ADD CONSTRAINT "socialmessages_senderId_fkey" FOREIGN KEY ("senderId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "socialmessages" ADD CONSTRAINT "socialmessages_replyToId_fkey" FOREIGN KEY ("replyToId") REFERENCES "socialmessages"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "socialnotifications" ADD CONSTRAINT "socialnotifications_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "socialnotifications" ADD CONSTRAINT "socialnotifications_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "socialnotificationpreferences" ADD CONSTRAINT "socialnotificationpreferences_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "socialreports" ADD CONSTRAINT "socialreports_reporterId_fkey" FOREIGN KEY ("reporterId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "jobcompanyprofiles" ADD CONSTRAINT "jobcompanyprofiles_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "joblistings" ADD CONSTRAINT "joblistings_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "joblistings" ADD CONSTRAINT "joblistings_createdBy_fkey" FOREIGN KEY ("createdBy") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "joblistings" ADD CONSTRAINT "joblistings_updatedBy_fkey" FOREIGN KEY ("updatedBy") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "job_application_questions" ADD CONSTRAINT "job_application_questions_listingId_fkey" FOREIGN KEY ("listingId") REFERENCES "joblistings"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "jobapplications" ADD CONSTRAINT "jobapplications_listingId_fkey" FOREIGN KEY ("listingId") REFERENCES "joblistings"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "jobapplications" ADD CONSTRAINT "jobapplications_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "jobapplications" ADD CONSTRAINT "jobapplications_candidateId_fkey" FOREIGN KEY ("candidateId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "job_application_answers" ADD CONSTRAINT "job_application_answers_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "jobapplications"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "job_application_answers" ADD CONSTRAINT "job_application_answers_questionId_fkey" FOREIGN KEY ("questionId") REFERENCES "job_application_questions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "jobapplicationevents" ADD CONSTRAINT "jobapplicationevents_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "jobapplications"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "jobapplicationevents" ADD CONSTRAINT "jobapplicationevents_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "jobapplicationevents" ADD CONSTRAINT "jobapplicationevents_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "jobapplicationnotes" ADD CONSTRAINT "jobapplicationnotes_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "jobapplications"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "jobapplicationnotes" ADD CONSTRAINT "jobapplicationnotes_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "jobapplicationnotes" ADD CONSTRAINT "jobapplicationnotes_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "savedjobs" ADD CONSTRAINT "savedjobs_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "savedjobs" ADD CONSTRAINT "savedjobs_listingId_fkey" FOREIGN KEY ("listingId") REFERENCES "joblistings"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "jobinterviews" ADD CONSTRAINT "jobinterviews_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "jobapplications"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "jobinterviews" ADD CONSTRAINT "jobinterviews_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "jobinterviews" ADD CONSTRAINT "jobinterviews_createdBy_fkey" FOREIGN KEY ("createdBy") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "job_interview_interviewers" ADD CONSTRAINT "job_interview_interviewers_interviewId_fkey" FOREIGN KEY ("interviewId") REFERENCES "jobinterviews"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "job_interview_interviewers" ADD CONSTRAINT "job_interview_interviewers_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Prisma cannot represent partial unique indexes. These preserve the source
-- course slug rules for platform-owned and organization-owned courses.
CREATE UNIQUE INDEX "courses_platform_slug_key" ON "courses" ("slug") WHERE "ownerScope" = 'platform';

-- Platform courses have no tenant; organization courses always do.
ALTER TABLE "courses" ADD CONSTRAINT "courses_owner_scope_tenant_check"
  CHECK (("ownerScope" = 'platform' AND "tenantId" IS NULL)
      OR ("ownerScope" = 'organization' AND "tenantId" IS NOT NULL));

-- Weighted, language-neutral job discovery index replacing Mongo text search.
CREATE FUNCTION public.learnsphere_join_text_array(input_values TEXT[], separator TEXT)
RETURNS TEXT
LANGUAGE plpgsql
IMMUTABLE
PARALLEL SAFE
SET search_path = pg_catalog
AS $function$
DECLARE
    input_value TEXT;
    joined_values TEXT := '';
    has_value BOOLEAN := FALSE;
BEGIN
    IF input_values IS NULL THEN
        RETURN NULL;
    END IF;

    FOREACH input_value IN ARRAY input_values
    LOOP
        IF input_value IS NOT NULL THEN
            IF has_value THEN
                joined_values := joined_values || COALESCE(separator, '');
            END IF;
            joined_values := joined_values || input_value;
            has_value := TRUE;
        END IF;
    END LOOP;

    RETURN joined_values;
END;
$function$;

CREATE INDEX "joblistings_search_idx" ON "joblistings" USING GIN (
  (setweight(to_tsvector('simple', coalesce("title", '')), 'A') ||
   setweight(to_tsvector('simple', coalesce(public.learnsphere_join_text_array("skills", ' '), '')), 'B') ||
   setweight(to_tsvector('simple', coalesce("description", '')), 'C'))
) WHERE "status" = 'PUBLISHED';
