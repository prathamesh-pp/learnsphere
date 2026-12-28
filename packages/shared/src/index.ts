export type UserRole = "student" | "instructor" | "admin";

export const API_PREFIX = "/api/v1";

/** Legacy values remain readable from persisted memberships, but are not assignable. */
export const LEGACY_ORGANIZATION_ROLES = [
  "RECRUITER",
  "HIRING_MANAGER",
  "RECRUITMENT_REVIEWER",
  "RECRUITMENT_ADMIN",
  "COMPANY_ADMIN",
  "MENTOR",
] as const;

export const ASSIGNABLE_ORGANIZATION_ROLES = [
  "STUDENT",
  "INSTRUCTOR",
  "PLACEMENT_COORDINATOR",
  "ORGANIZATION_ADMIN",
] as const;

export const ORGANIZATION_ROLES = [...ASSIGNABLE_ORGANIZATION_ROLES, ...LEGACY_ORGANIZATION_ROLES] as const;
export type AssignableOrganizationRole = (typeof ASSIGNABLE_ORGANIZATION_ROLES)[number];
export type OrganizationRole = (typeof ORGANIZATION_ROLES)[number];

export const INSTRUCTOR_ROLES: readonly OrganizationRole[] = [
  "INSTRUCTOR",
  "ORGANIZATION_ADMIN",
];

export const PLACEMENT_ROLES: readonly OrganizationRole[] = ["PLACEMENT_COORDINATOR"];

export interface ApiErrorResponse {
  error: {
    code: string;
    message: string;
    requestId?: string;
  };
}

export interface UserDto {
  id: string;
  email: string;
  displayName: string;
  emailVerifiedAt?: string | Date | null;
  createdAt?: string | Date;
  platformPermissions?: string[];
}

export interface OrganizationSummaryDto {
  id: string;
  name: string;
  kind: string;
  slug: string;
  roles: OrganizationRole[];
  joinedAt?: string | null;
}

export type CourseDifficulty = "beginner" | "intermediate" | "advanced";
export type CourseStatus = "draft" | "published" | "archived";

export interface CoursePricingDto {
  mode: "FREE" | "PAID";
  pricePaise: number;
  originalPricePaise?: number | null;
  offerStartsAt?: string | null;
  offerEndsAt?: string | null;
  currentPricePaise?: number;
  currency?: string;
  onOffer?: boolean;
  refundWindowDays?: number;
  available?: boolean;
}

export interface CourseSectionDto {
  id: string;
  title: string;
  description: string;
  position: number;
  status: "draft" | "published";
}

export interface CourseDto {
  id: string;
  tenantId: string;
  ownerId: string;
  title: string;
  slug: string;
  shortDescription: string;
  description: string;
  learningObjectives: string[];
  prerequisites: string[];
  category: string;
  difficulty: CourseDifficulty;
  language: string;
  thumbnailReference?: string;
  status: CourseStatus;
  publishedAt?: string;
  estimatedDurationMinutes: number;
  tags: string[];
  sections?: CourseSectionDto[];
  createdAt: string;
  updatedAt: string;
  organizationName?: string;
  subcategory?: string;
  pricing?: CoursePricingDto;
}

export type LessonContentType =
  | "text"
  | "video"
  | "document"
  | "resource"
  | "external_link"
  | "external_video"
  | "resources";

export type LessonContentData =
  | {
      type: "text";
      blocks: (
        | { type: "heading"; level: 2 | 3; text: string }
        | { type: "paragraph"; text: string }
        | { type: "bulleted_list" | "numbered_list"; items: string[] }
        | { type: "code"; language: string; code: string }
        | { type: "link"; title: string; url: string }
      )[];
    }
  | { type: "video"; source: "external"; title: string; url: string; durationSeconds: number }
  | { type: "video"; source: "asset"; assetId: string; durationSeconds: number }
  | { type: "document"; assetId: string; fileName: string; mimeType: "application/pdf"; sizeBytes: number }
  | {
      type: "resource";
      files: { assetId: string; title: string; description: string; fileName: string; mimeType: string; sizeBytes: number }[];
    }
  | { type: "external_link"; title: string; description: string; url: string };

export interface LessonProgressDto {
  isComplete: boolean;
  completedAt: string | null;
  lastAccessedAt: string | null;
  videoProgress?: {
    watchedSeconds: number;
    lastPositionSeconds: number;
    lastHeartbeatAt?: string;
  } | null;
}

export interface LessonMetadataDto {
  id: string;
  sectionId?: string | null;
  title: string;
  description: string;
  contentType: LessonContentType;
  estimatedDurationMinutes: number;
  position: number;
  progress?: LessonProgressDto;
}

export interface LessonInputDto {
  title: string;
  description: string;
  contentType: LessonContentType;
  contentData?: LessonContentData;
  content?: string;
  externalUrl?: string;
  resourceLinks: { title: string; url: string }[];
  estimatedDurationMinutes: number;
  sectionId?: string | null;
}

export type ManagedLessonDto = LessonInputDto & {
  id: string;
  sectionId?: string | null;
  position: number;
  status: "draft" | "published";
};

export interface EnrollmentDto {
  id: string;
  status: "active" | "completed";
  progress: {
    completedLessons: number;
    totalLessons: number;
    percent: number;
  };
  startedAt?: string;
  completedAt?: string | null;
}

export interface AssessmentSummaryDto {
  id: string;
  title: string;
  description: string;
  instructions: string;
  type: "practice_quiz" | "graded_quiz" | "timed_exam" | "assignment";
  status: "draft" | "published" | "archived";
  totalMarks: number;
  passingPercentage: number;
  durationMinutes: number | null;
  attemptLimit: number;
  attemptsRemaining?: number;
  currentlyAvailable?: boolean;
  availableFrom?: string | null;
  availableUntil?: string | null;
  randomizeQuestions: boolean;
  allowAnswerReview: boolean;
  resultVisibility: "immediate" | "after_grading" | "instructor_only";
}

export interface AssessmentSubmissionDto {
  attempt: {
    id: string;
    attemptNumber: number;
    state: string;
    gradingStatus: string;
    marksAwarded: number | null;
    percentage: number | null;
    passed: boolean | null;
    feedback?: string;
  };
  student: { id: string; displayName: string; email?: string } | null;
  questions: {
    id: string;
    type: string;
    text: string;
    marks: number;
    autoGrade: boolean;
    answer: string | string[] | null;
    correctAnswers?: string[];
    marksAwarded: number | null;
    feedback: string;
  }[];
}
