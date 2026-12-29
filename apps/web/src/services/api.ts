import { createApi, fetchBaseQuery, type BaseQueryApi, type BaseQueryFn, type FetchArgs, type FetchBaseQueryError } from "@reduxjs/toolkit/query/react";
import {
  type CourseDto as Course,
  type CoursePricingDto,
  type CourseSectionDto as Section,
  type EnrollmentDto as Enrollment,
  type LessonContentData,
  type LessonContentType,
  type LessonInputDto as LessonInput,
  type LessonMetadataDto as LessonMetadata,
  type ManagedLessonDto as ManagedLesson,
  type OrganizationRole,
  type OrganizationSummaryDto as Organization,
  type UserDto as User,
} from "@lms/shared";
import { sessionExpired, sessionRestored } from "../features/auth/sessionSlice";

const localHosts = new Set(["localhost", "127.0.0.1", "::1"]);
export function resolveApiBaseUrl(pageHostname: string, configured?: string): string {
  const pageHost = pageHostname.replace(/^\[|\]$/g, "") || "localhost";
  const explicit = configured?.trim();
  if (!explicit) {
    const urlHost = pageHost.includes(":") ? `[${pageHost}]` : pageHost;
    return `http://${urlHost}:4000/api/v1`;
  }
  try {
    const url = new URL(explicit);
    const targetHost = url.hostname.replace(/^\[|\]$/g, "");
    if (localHosts.has(pageHost) && localHosts.has(targetHost) && pageHost !== targetHost) {
      url.hostname = pageHost;
      return url.toString().replace(/\/$/, "");
    }
  } catch {
    return explicit;
  }
  return explicit;
}

const apiBaseUrl = resolveApiBaseUrl(window.location.hostname, import.meta.env.VITE_API_BASE_URL);
const rawBaseQuery = fetchBaseQuery({ baseUrl: apiBaseUrl, credentials: "include" });
export function createSessionAwareBaseQuery(rawQuery: BaseQueryFn<string | FetchArgs, unknown, FetchBaseQueryError>, onUnauthorized: (api: BaseQueryApi) => void, onSessionRestored: (api: BaseQueryApi) => void = () => undefined): BaseQueryFn<string | FetchArgs, unknown, FetchBaseQueryError> {
  let expiryHandled = false;
  const inspect = (result: Awaited<ReturnType<typeof rawQuery>>, api: BaseQueryApi, skipSessionExpiry: boolean, restoreSession = false) => {
    if (restoreSession && !result.error) { expiryHandled = false; onSessionRestored(api); }
    if (!skipSessionExpiry && result.error?.status === 401 && !expiryHandled) { expiryHandled = true; onUnauthorized(api); }
    return result;
  };
  return async (args, api, extraOptions) => {
    const request = typeof args === "string" ? { url: args } : args;
    const method = (request.method ?? "GET").toUpperCase();
    const skipCsrf = request.url === "/auth/login" || request.url === "/auth/register" || request.url === "/auth/recovery" || request.url === "/auth/recovery/confirm" || request.url === "/auth/invitations/accept";
    const skipSessionExpiry = request.url === "/auth/login" || request.url === "/auth/register" || request.url === "/auth/recovery" || request.url === "/auth/recovery/confirm" || request.url === "/auth/invitations/accept";
    if (["GET", "HEAD", "OPTIONS"].includes(method) || skipCsrf) return inspect(await rawQuery(args, api, extraOptions), api, skipSessionExpiry, request.url === "/auth/login" || request.url === "/auth/register");
    const csrfResponse = await rawQuery({ url: "/auth/csrf", method: "GET" }, api, extraOptions);
    if (csrfResponse.error) return inspect(csrfResponse, api, false);
    const payload = csrfResponse.data as { data?: { csrfToken?: string } };
    if (!payload.data?.csrfToken) return { error: { status: "CUSTOM_ERROR", error: "The session could not be verified." } };
    const headers = new Headers(request.headers as HeadersInit);
    headers.set("x-csrf-token", payload.data.csrfToken);
    return inspect(await rawQuery({ ...request, headers }, api, extraOptions), api, false);
  };
}

let resetApiCache: () => { type: string } = () => ({ type: "api/resetApiState" });
const baseQueryWithCsrf = createSessionAwareBaseQuery(rawBaseQuery, (baseQueryApi) => {
  baseQueryApi.dispatch(sessionExpired());
  baseQueryApi.dispatch(resetApiCache());
}, (baseQueryApi) => { baseQueryApi.dispatch(sessionRestored()); });

export type { Course, CoursePricingDto, Section, LessonContentData, LessonContentType, LessonMetadata, LessonInput, ManagedLesson };
export interface SupportTicket { id: string; reference: string; requesterId: string; subject: string; description: string; category: string; priority: string; status: string; tenantId: string | null; organization: { id: string; name: string } | null; requester: { id: string; displayName: string }; assignee: { id: string; displayName: string } | null; _count?: { replies: number }; updatedAt: string }
export interface SupportTicketPage { items: SupportTicket[]; page: number; limit: number; total: number; pages: number }
export interface SupportTicketDetail extends SupportTicket { replies: { id: string; body: string; createdAt: string; author: { id: string; displayName: string } }[] }
export interface SubscriptionPlan { id: string; name: string; code: string; description: string; active: boolean; studentLimit: number | null; instructorLimit: number | null; courseLimit: number | null; storageLimitBytes: string | number | null; features: string[] }
export type SubscriptionPlanInput = Omit<SubscriptionPlan, "id">;
export interface OrganizationSubscription { id: string; tenantId: string; planId: string; status: string; startsAt: string; endsAt: string | null; plan: SubscriptionPlan; organization?: { id: string; name: string; kind: string; status: string } }
export interface OrganizationSubscriptionOverview { subscription: OrganizationSubscription | null; usage: { students: number; instructors: number; courses: number; storageBytes: number } }
export type OnboardingType = "INSTRUCTOR" | "ORGANIZATION";
export type OnboardingRequestType = OnboardingType | "RECRUITER";
export interface OnboardingRequest { id: string; type: OnboardingRequestType; status: "DRAFT" | "PENDING" | "APPROVED" | "REJECTED"; details: Record<string, unknown>; organizationId: string | null; reviewNote: string | null; submittedAt: string | null; reviewedAt: string | null; createdAt: string; updatedAt: string }
export interface CourseInput { title: string; slug: string; shortDescription: string; description: string; learningObjectives: string[]; prerequisites: string[]; category: string; subcategory?: string; difficulty: Course["difficulty"]; language: string; thumbnailReference?: string; estimatedDurationMinutes: number; tags: string[]; pricing?: CoursePricingDto }
export interface MediaUploadGrant { intentId: string; uploadUrl: string; expiresAt: string; maxSizeBytes: number }
interface Envelope<T> { data: T }
interface CoursePage { items: Course[]; nextCursor: string | null; hasMore: boolean; page?: number; pages?: number; total?: number }

export const api = createApi({
  reducerPath: "api",
  baseQuery: baseQueryWithCsrf,
  tagTypes: ["Session", "Organizations", "Course", "ManagedCourses", "Enrollments", "Lessons", "Assessments", "AssessmentAttempts", "Certificates", "Completion", "Cart", "Purchases", "Social", "Jobs", "Onboarding", "AdminUsers", "Support", "Subscription"],
  endpoints: (build) => ({
    socialFeed: build.query<Envelope<{ items: SocialPost[]; hasMore: boolean; nextCursor: string | null }>, string | void>({ query: (cursor) => ({ url: "/social/feed", params: cursor ? { cursor } : undefined }), providesTags: ["Social"] }),
    socialProfile: build.query<Envelope<{ user: { id: string; displayName: string }; profile: SocialProfile | null }>, void>({ query: () => "/social/profile", providesTags: ["Social"] }),
    saveSocialProfile: build.mutation<Envelope<SocialProfile>, Partial<SocialProfile>>({ query: (body) => ({ url: "/social/profile", method: "PUT", body }), invalidatesTags: ["Social"] }),
    createSocialPost: build.mutation<Envelope<SocialPost>, { body: string; visibility: "public" | "connections" }>({ query: (body) => ({ url: "/social/posts", method: "POST", body }), invalidatesTags: ["Social"] }),
    updateSocialPost: build.mutation<Envelope<SocialPost>, { postId: string; body: string }>({ query: ({ postId, body }) => ({ url: `/social/posts/${postId}`, method: "PATCH", body: { body } }), invalidatesTags: ["Social"] }),
    deleteSocialPost: build.mutation<void, string>({ query: (id) => ({ url: `/social/posts/${id}`, method: "DELETE" }), invalidatesTags: ["Social"] }),
    socialComments: build.query<Envelope<{ items: SocialComment[]; hasMore: boolean }>, string>({ query: (id) => `/social/posts/${id}/comments`, providesTags: (_result, _error, id) => [{ type: "Social", id: `comments-${id}` }] }),
    createSocialComment: build.mutation<Envelope<SocialComment>, { postId: string; body: string }>({ query: ({ postId, body }) => ({ url: `/social/posts/${postId}/comments`, method: "POST", body }), invalidatesTags: (_result, _error, arg) => [{ type: "Social", id: `comments-${arg.postId}` }] }),
    updateSocialComment: build.mutation<Envelope<SocialComment>, { commentId: string; body: string; postId: string }>({ query: ({ commentId, body }) => ({ url: `/social/comments/${commentId}`, method: "PATCH", body: { body } }), invalidatesTags: (_result, _error, arg) => [{ type: "Social", id: `comments-${arg.postId}` }] }),
    deleteSocialComment: build.mutation<void, { commentId: string; postId: string }>({ query: ({ commentId }) => ({ url: `/social/comments/${commentId}`, method: "DELETE" }), invalidatesTags: (_result, _error, arg) => [{ type: "Social", id: `comments-${arg.postId}` }] }),
    socialCommunities: build.query<Envelope<SocialCommunity[]>, void>({ query: () => "/communities", providesTags: ["Social"] }),
    createSocialCommunity: build.mutation<Envelope<SocialCommunity>, { name: string; description: string; privacy: "public" | "private" }>({ query: (body) => ({ url: "/communities", method: "POST", body }), invalidatesTags: ["Social"] }),
    joinSocialCommunity: build.mutation<Envelope<{ status: "active" | "pending" }>, string>({ query: (id) => ({ url: `/communities/${id}/membership`, method: "POST" }), invalidatesTags: ["Social"] }),
    socialCommunityMembers: build.query<Envelope<SocialCommunityMember[]>, string>({ query: (id) => `/communities/${id}/members`, providesTags: (_result, _error, id) => [{ type: "Social", id: `members-${id}` }] }),
    socialCommunityRequests: build.query<Envelope<SocialCommunityRequest[]>, string>({ query: (id) => `/communities/${id}/membership-requests`, providesTags: (_result, _error, id) => [{ type: "Social", id: `requests-${id}` }] }),
    respondSocialMembership: build.mutation<Envelope<{ status: "active" | "removed" }>, { communityId: string; userId: string; action: "approve" | "reject" }>({ query: ({ communityId, userId, action }) => ({ url: `/communities/${communityId}/membership-requests/${userId}/respond`, method: "POST", body: { action } }), invalidatesTags: (_result, _error, arg) => ["Social", { type: "Social", id: `requests-${arg.communityId}` }, { type: "Social", id: `members-${arg.communityId}` }] }),
    removeSocialCommunityMember: build.mutation<void, { communityId: string; userId: string }>({ query: ({ communityId, userId }) => ({ url: `/communities/${communityId}/members/${userId}`, method: "DELETE" }), invalidatesTags: (_result, _error, arg) => ["Social", { type: "Social", id: `members-${arg.communityId}` }] }),
    socialNotifications: build.query<Envelope<{ items: SocialNotification[]; unreadCount: number }>, void>({ query: () => "/notifications", providesTags: ["Social"] }),
    markSocialNotificationRead: build.mutation<Envelope<SocialNotification>, string>({ query: (id) => ({ url: `/notifications/${id}/read`, method: "POST" }), invalidatesTags: ["Social"] }),
    markAllSocialNotificationsRead: build.mutation<Envelope<{ updated: number }>, void>({ query: () => ({ url: "/notifications/read-all", method: "POST" }), invalidatesTags: ["Social"] }),
    socialNotificationPreferences: build.query<Envelope<Record<string, boolean>>, void>({ query: () => "/notifications/preferences", providesTags: ["Social"] }),
    saveSocialNotificationPreferences: build.mutation<Envelope<Record<string, boolean>>, Record<string, boolean>>({ query: (body) => ({ url: "/notifications/preferences", method: "PUT", body }), invalidatesTags: ["Social"] }),
    socialPeople: build.query<Envelope<{ id: string; displayName: string }[]>, string>({ query: (q) => ({ url: "/social/people", params: { q } }) }),
    socialConnectionRequests: build.query<Envelope<SocialConnectionRequest[]>, void>({ query: () => "/social/connection-requests", providesTags: ["Social"] }),
    socialConnections: build.query<Envelope<{ outgoing: SocialConnectionRequest[]; connections: SocialConnectionRequest[] }>, void>({ query: () => "/social/connections", providesTags: ["Social"] }),
    sendSocialConnectionRequest: build.mutation<Envelope<{ id: string; status: "pending" | "accepted" }>, string>({ query: (userId) => ({ url: `/social/users/${userId}/connections`, method: "POST" }), invalidatesTags: ["Social"] }),
    respondSocialConnection: build.mutation<Envelope<{ status: "accepted" | "rejected" }>, { requestId: string; action: "accept" | "reject" }>({ query: ({ requestId, action }) => ({ url: `/social/connection-requests/${requestId}/respond`, method: "POST", body: { action } }), invalidatesTags: ["Social"] }),
    removeSocialConnection: build.mutation<void, string>({ query: (requestId) => ({ url: `/social/connection-requests/${requestId}`, method: "DELETE" }), invalidatesTags: ["Social"] }),
    conversations: build.query<Envelope<SocialConversation[]>, void>({ query: () => "/conversations", providesTags: ["Social"] }),
    conversationMessages: build.query<Envelope<{ items: SocialMessage[]; hasMore: boolean }>, string>({ query: (id) => `/conversations/${id}/messages`, providesTags: (_r, _e, id) => [{ type: "Social", id }] }),
    createConversation: build.mutation<Envelope<{ id: string; title: string | null; group: boolean }>, { memberIds: string[] }>({ query: (body) => ({ url: "/conversations", method: "POST", body }), invalidatesTags: ["Social"] }),
    markConversationRead: build.mutation<Envelope<{ readAt: string }>, string>({ query: (id) => ({ url: `/conversations/${id}/read`, method: "POST" }), invalidatesTags: ["Social"] }),
    sendSocialMessage: build.mutation<Envelope<SocialMessage>, { conversationId: string; body: string }>({ query: ({ conversationId, body }) => ({ url: `/conversations/${conversationId}/messages`, method: "POST", body }), invalidatesTags: (_r, _e, arg) => [{ type: "Social", id: arg.conversationId }, "Social"] }),
    updateSocialMessage: build.mutation<Envelope<SocialMessage>, { messageId: string; body: string }>({ query: ({ messageId, body }) => ({ url: `/messages/${messageId}`, method: "PATCH", body: { body } }), invalidatesTags: ["Social"] }),
    deleteSocialMessage: build.mutation<void, string>({ query: (messageId) => ({ url: `/messages/${messageId}`, method: "DELETE" }), invalidatesTags: ["Social"] }),
    currentUser: build.query<Envelope<{ user: User }>, void>({ query: () => "/auth/me", providesTags: ["Session"] }),
    updateCurrentUser: build.mutation<Envelope<{ user: User }>, { displayName: string }>({ query: (body) => ({ url: "/auth/me", method: "PATCH", body }), invalidatesTags: ["Session"] }),
    myCertificates: build.query<Envelope<CertificateRecord[]>, void>({ query: () => "/certificates/me", providesTags: ["Certificates"] }),
    courseCompletion: build.query<Envelope<CourseCompletionStatus>, string>({ query: (courseId) => `/courses/${courseId}/completion`, providesTags: (_r, _e, id) => [{ type: "Completion", id }] }),
    instructorCertificates: build.query<Envelope<CertificateRecord[]>, string>({ query: (courseId) => `/instructor/courses/${courseId}/certificates`, providesTags: (_r, _e, id) => [{ type: "Certificates", id }] }),
    eligibleCompletions: build.query<Envelope<{ studentId: string; studentDisplayName: string; eligibleAt: string; status: "pending_approval" | "completed" }[]>, string>({ query: (courseId) => `/instructor/courses/${courseId}/completions/eligible`, providesTags: (_r, _e, id) => [{ type: "Completion", id }] }),
    completionPolicy: build.query<Envelope<{ completionPolicy: CompletionPolicy; sections: { id: string; title: string; requiredForCompletion: boolean }[] }>, string>({ query: (courseId) => `/instructor/courses/${courseId}/completion-policy`, providesTags: (_r, _e, id) => [{ type: "Completion", id }] }),
    updateCompletionPolicy: build.mutation<Envelope<unknown>, { courseId: string; policy: CompletionPolicy }>({ query: ({ courseId, policy }) => ({ url: `/instructor/courses/${courseId}/completion-policy`, method: "PUT", body: policy }), invalidatesTags: (_r, _e, arg) => [{ type: "Completion", id: arg.courseId }] }),
    approveCourseCompletion: build.mutation<Envelope<unknown>, { courseId: string; studentId: string }>({ query: ({ courseId, studentId }) => ({ url: `/instructor/courses/${courseId}/completions/${studentId}/approve`, method: "POST" }), invalidatesTags: (_r, _e, arg) => [{ type: "Completion", id: arg.courseId }, { type: "Certificates", id: arg.courseId }] }),
    issueCourseCertificate: build.mutation<Envelope<unknown>, { courseId: string; studentId: string }>({ query: ({ courseId, studentId }) => ({ url: `/instructor/courses/${courseId}/certificates/issue`, method: "POST", body: { studentId } }), invalidatesTags: (_r, _e, arg) => [{ type: "Certificates", id: arg.courseId }] }),
    revokeCourseCertificate: build.mutation<Envelope<unknown>, { courseId: string; certificateId: string; reason: string }>({ query: ({ courseId, certificateId, reason }) => ({ url: `/instructor/courses/${courseId}/certificates/${encodeURIComponent(certificateId)}/revoke`, method: "POST", body: { reason } }), invalidatesTags: (_r, _e, arg) => [{ type: "Certificates", id: arg.courseId }] }),
    login: build.mutation<Envelope<{ user: User }>, { email: string; password: string; totpCode?: string; recoveryCode?: string }>({
      query: (body) => ({ url: "/auth/login", method: "POST", body }), invalidatesTags: ["Session"],
      async onQueryStarted(_arg, { queryFulfilled }) { try { await queryFulfilled; } catch { /* Login errors stay in the mutation result and do not alter session state. */ } },
    }),
    register: build.mutation<Envelope<{ message: string }>, { email: string; displayName: string; password: string }>({
      query: (body) => ({ url: "/auth/register", method: "POST", body }), invalidatesTags: ["Session"],
    }),
    previewInvitation: build.query<Envelope<{ organizationName: string; organizationKind: string; email: string; roles: string[]; expiresAt: string; existingAccount: boolean; accountSuspended: boolean }>, string>({
      query: (token) => ({ url: "/auth/invitations/preview", params: { token } }),
    }),
    acceptInvitationWithPassword: build.mutation<Envelope<{ activated: boolean; organizationName: string; roles: string[] }>, { token: string; displayName?: string; password: string }>({
      query: (body) => ({ url: "/auth/invitations/accept", method: "POST", body }),
    }),
    adminOverview: build.query<Envelope<{ totalUsers: number; suspendedUsers: number; instructors: number; recruiters: number; organizations: number; suspendedOrganizations: number; roleDistribution: { students: number; instructors: number; organizationAdmins: number; placementCoordinators: number; platformAdmins: number; legacyRecruiters: number }; pendingInvitations: number; recentAuditEvents: number }>, void>({
      query: () => "/admin/overview",
      providesTags: ["AdminUsers"],
    }),
    adminUsers: build.query<Envelope<{ id: string; email: string; displayName: string; status: "active" | "suspended"; createdAt: string; isPlatformAdmin: boolean; memberships: { id: string; organizationId: string; organizationName: string; organizationKind: string; roles: string[] }[] }[]>, { role?: string; status?: "active" | "suspended"; search?: string; page?: number } | void>({
      query: (params) => ({ url: "/admin/users", ...(params ? { params } : {}) }),
      providesTags: ["AdminUsers"],
    }),
    adminUpdateUserStatus: build.mutation<Envelope<{ id: string; status: string }>, { userId: string; status: "active" | "suspended" }>({
      query: ({ userId, status }) => ({ url: `/admin/users/${userId}/status`, method: "PATCH", body: { status } }),
      invalidatesTags: ["AdminUsers"],
    }),
    adminOrganizations: build.query<Envelope<{ id: string; name: string; slug: string; kind: string; status: string; activeMembers: number; createdAt: string }[]>, { search?: string; status?: "active" | "suspended"; page?: number } | void>({
      query: (params) => ({ url: "/admin/organizations", ...(params ? { params } : {}) }),
      providesTags: ["AdminUsers"],
    }),
    adminOrganizationDetail: build.query<Envelope<{ organization: { id: string; name: string; slug: string; kind: string; status: string; settings: Record<string, unknown>; createdAt: string; activeMembers: number }; members: { id: string; user: { id: string; displayName: string; emailNormalized: string; status: string }; status: string; roles: string[]; joinedAt: string }[] }>, string>({ query: (id) => `/admin/organizations/${id}`, providesTags: (_r, _e, id) => [{ type: "AdminUsers", id: `org-${id}` }] }),
    adminUpdateOrganizationStatus: build.mutation<Envelope<{ id: string; name: string; status: string }>, { organizationId: string; status: "active" | "suspended" }>({ query: ({ organizationId, status }) => ({ url: `/admin/organizations/${organizationId}/status`, method: "PATCH", body: { status } }), invalidatesTags: ["AdminUsers", "Organizations"] }),
    adminCreateOrganization: build.mutation<Envelope<{ organization: { id: string; name: string; slug: string; kind: string }; adminInvitation: { id: string; devInviteUrl?: string; deliveredByEmail: boolean } | null }>, { name: string; slug: string; kind: "company" | "institution" | "program"; adminEmail?: string }>({
      query: (body) => ({ url: "/admin/organizations", method: "POST", body }),
      invalidatesTags: ["AdminUsers", "Organizations"],
    }),
    adminInvitations: build.query<Envelope<{ id: string; organizationId: string; organizationName: string; email: string; roles: string[]; status: string; invitedBy: string; expiresAt: string; acceptedAt: string | null; createdAt: string }[]>, void>({
      query: () => "/admin/invitations",
      providesTags: ["AdminUsers"],
    }),
    adminCreateInvitation: build.mutation<Envelope<{ id: string; organizationName: string; email: string; roles: string[]; expiresAt: string; deliveredByEmail: boolean; devInviteUrl?: string }>, { organizationId: string; email: string; roles: string[] }>({
      query: (body) => ({ url: "/admin/invitations", method: "POST", body }),
      invalidatesTags: ["AdminUsers"],
    }),
    adminRevokeInvitation: build.mutation<Envelope<{ id: string; status: string }>, string>({
      query: (invitationId) => ({ url: `/admin/invitations/${invitationId}`, method: "DELETE" }),
      invalidatesTags: ["AdminUsers"],
    }),
    adminAuditLogs: build.query<Envelope<{ id: string; action: string; resourceType: string; resourceId: string | null; actorName: string; organizationName: string | null; occurredAt: string }[]>, void>({
      query: () => "/admin/audit-logs",
      providesTags: ["AdminUsers"],
    }),
    adminCourses: build.query<Envelope<{ id: string; title: string; slug: string; status: string; difficulty: string; category: string; pricingMode: string; pricePaise: number; organizationName: string; instructorName: string; enrollmentsCount: number; updatedAt: string }[]>, void>({
      query: () => "/admin/courses",
      providesTags: ["AdminUsers"],
    }),
    adminCommerce: build.query<Envelope<{ ordersCount: number; capturedPaymentsCount: number; grossRevenuePaise: number; refundsCount: number; recentOrders: { id: string; orderNumber: string; status: string; totalPaise: number; buyerName: string; buyerEmail: string; createdAt: string }[] }>, void>({
      query: () => "/admin/commerce",
      providesTags: ["AdminUsers"],
    }),
    organizationDetail: build.query<Envelope<{ organization: { id: string; name: string; slug: string; kind: string; status: string; settings: Record<string, unknown>; createdAt: string } }>, string>({
      query: (organizationId) => `/organizations/${organizationId}`,
      providesTags: (_r, _e, id) => [{ type: "Organizations", id }],
    }),
    updateOrganization: build.mutation<Envelope<{ organization: { id: string; name: string; settings: Record<string, unknown> } }>, { organizationId: string; name?: string; settings?: Record<string, unknown> }>({
      query: ({ organizationId, ...body }) => ({ url: `/organizations/${organizationId}`, method: "PATCH", body }),
      invalidatesTags: (_r, _e, arg) => ["Organizations", { type: "Organizations", id: arg.organizationId }],
    }),
    organizationMembers: build.query<Envelope<{ items: { id: string; userId: string; roles: OrganizationRole[]; joinedAt: string }[]; hasMore: boolean; nextCursor: string | null }>, string>({
      query: (organizationId) => `/organizations/${organizationId}/members?limit=50`,
      providesTags: (_r, _e, id) => [{ type: "Organizations", id: `members-${id}` }],
    }),
    organizationBatches: build.query<Envelope<{ id: string; name: string; code: string; description: string; startsAt: string | null; endsAt: string | null; status: string; courses: { course: { id: string; title: string; status: string } }[]; memberships: { userId: string; role: "STUDENT" | "INSTRUCTOR"; user: { id: string; displayName: string } }[] }[]>, string>({
      query: (organizationId) => `/organizations/${organizationId}/batches`,
      providesTags: (_r, _e, id) => [{ type: "Organizations", id: `batches-${id}` }],
    }),
    myBatches: build.query<Envelope<{ id: string; tenantId: string; name: string; code: string; description: string; startsAt: string | null; endsAt: string | null; courses: { course: { id: string; title: string; status: string } }[]; memberships: { userId: string; role: "STUDENT" | "INSTRUCTOR" }[]; roster: { id: string; displayName: string }[] }[]>, void>({
      query: () => "/batches/mine",
      providesTags: ["Organizations"],
    }),
    createOrganizationBatch: build.mutation<Envelope<{ id: string; name: string; code: string; status: string }>, { organizationId: string; name: string; code: string; description?: string; startsAt?: string | null; endsAt?: string | null }>({
      query: ({ organizationId, ...body }) => ({ url: `/organizations/${organizationId}/batches`, method: "POST", body }),
      invalidatesTags: (_r, _e, arg) => [{ type: "Organizations", id: `batches-${arg.organizationId}` }],
    }),
    assignBatchCourse: build.mutation<Envelope<unknown>, { organizationId: string; batchId: string; courseId: string }>({
      query: ({ organizationId, batchId, courseId }) => ({ url: `/organizations/${organizationId}/batches/${batchId}/courses/${courseId}`, method: "PUT" }),
      invalidatesTags: (_r, _e, arg) => [{ type: "Organizations", id: `batches-${arg.organizationId}` }],
    }),
    assignBatchMember: build.mutation<Envelope<unknown>, { organizationId: string; batchId: string; userId: string; role: "STUDENT" | "INSTRUCTOR" }>({
      query: ({ organizationId, batchId, userId, role }) => ({ url: `/organizations/${organizationId}/batches/${batchId}/members/${userId}`, method: "PUT", body: { role } }),
      invalidatesTags: (_r, _e, arg) => [{ type: "Organizations", id: `batches-${arg.organizationId}` }],
    }),
    organizationInvitations: build.query<Envelope<{ id: string; email: string; roles: string[]; status: string; expiresAt: string; createdAt: string }[]>, string>({
      query: (organizationId) => `/organizations/${organizationId}/invitations`,
      providesTags: (_r, _e, organizationId) => [{ type: "Organizations", id: `invitations-${organizationId}` }],
    }),
    inviteOrganizationMember: build.mutation<Envelope<{ id: string; email: string; roles: OrganizationRole[]; status: string; expiresAt: string; delivery: "sent" | "not_configured" | "failed"; shareTokenOnce: string }>, { organizationId: string; email: string; roles: OrganizationRole[] }>({
      query: ({ organizationId, ...body }) => ({ url: `/organizations/${organizationId}/invitations`, method: "POST", body }),
      invalidatesTags: (_r, _e, arg) => [{ type: "Organizations", id: `invitations-${arg.organizationId}` }],
    }),
    revokeOrganizationInvitation: build.mutation<Envelope<{ id: string; status: string }>, { organizationId: string; invitationId: string }>({
      query: ({ organizationId, invitationId }) => ({ url: `/organizations/${organizationId}/invitations/${invitationId}`, method: "DELETE" }),
      invalidatesTags: (_r, _e, arg) => [{ type: "Organizations", id: `invitations-${arg.organizationId}` }],
    }),
    updateOrganizationMemberRoles: build.mutation<Envelope<{ id: string; userId: string; roles: OrganizationRole[] }>, { organizationId: string; userId: string; roles: OrganizationRole[] }>({
      query: ({ organizationId, userId, roles }) => ({ url: `/organizations/${organizationId}/members/${userId}`, method: "PATCH", body: { roles } }),
      invalidatesTags: (_r, _e, arg) => ["Organizations", { type: "Organizations", id: `members-${arg.organizationId}` }],
    }),
    removeOrganizationMember: build.mutation<void, { organizationId: string; userId: string }>({
      query: ({ organizationId, userId }) => ({ url: `/organizations/${organizationId}/members/${userId}`, method: "DELETE" }),
      invalidatesTags: (_r, _e, arg) => ["Organizations", { type: "Organizations", id: `members-${arg.organizationId}` }],
    }),
    myOnboardingRequests: build.query<Envelope<OnboardingRequest[]>, void>({ query: () => "/onboarding/requests", providesTags: ["Onboarding"] }),
    submitOnboardingRequest: build.mutation<Envelope<OnboardingRequest>, { type: OnboardingType; details: Record<string, unknown> }>({ query: (body) => ({ url: "/onboarding/requests", method: "POST", body }), invalidatesTags: ["Onboarding"] }),
    pendingOnboardingRequests: build.query<Envelope<(OnboardingRequest & { applicant: { id: string; emailNormalized: string; displayName: string }; organizations: { id: string; name: string; kind: string }[] })[]>, void>({ query: () => "/admin/onboarding/requests", providesTags: ["Onboarding"] }),
    reviewOnboardingRequest: build.mutation<Envelope<OnboardingRequest>, { requestId: string; decision: "APPROVED" | "REJECTED"; organizationId?: string; note?: string }>({ query: ({ requestId, ...body }) => ({ url: `/admin/onboarding/requests/${requestId}`, method: "PATCH", body }), invalidatesTags: ["Onboarding", "Organizations"] }),
    requestAccountRecovery: build.mutation<Envelope<{ message: string }>, { email: string }>({
      query: (body) => ({ url: "/auth/recovery", method: "POST", body }),
    }),
    confirmAccountRecovery: build.mutation<Envelope<{ reset: boolean }>, { token: string; password: string }>({
      query: (body) => ({ url: "/auth/recovery/confirm", method: "POST", body }),
    }),
    mfaStatus: build.query<Envelope<{ enabled: boolean; required: boolean }>, void>({ query: () => "/auth/mfa/totp", providesTags: ["Session"] }),
    reauthenticateMfa: build.mutation<Envelope<{ verified: true; verifiedAt: string }>, { totpCode?: string; recoveryCode?: string }>({ query: (body) => ({ url: "/auth/mfa/reauthenticate", method: "POST", body }), invalidatesTags: ["Session"] }),
    beginMfaSetup: build.mutation<Envelope<{ secret: string; otpauthUri: string }>, void>({
      query: () => ({ url: "/auth/mfa/totp/setup", method: "POST" }),
    }),
    confirmMfaSetup: build.mutation<Envelope<{ enabled: true; recoveryCodes: string[] }>, { code: string }>({
      query: (body) => ({ url: "/auth/mfa/totp/confirm", method: "POST", body }),
      invalidatesTags: ["Session"],
    }),
    disableMfa: build.mutation<Envelope<{ enabled: false; sessionsRevoked: true }>, { password: string; totpCode?: string; recoveryCode?: string }>({
      query: (body) => ({ url: "/auth/mfa/totp/disable", method: "POST", body }),
      invalidatesTags: ["Session"],
    }),
    rotateSession: build.mutation<void, void>({
      query: () => ({ url: "/auth/session/rotate", method: "POST" }),
    }),
    logout: build.mutation<void, void>({
      query: () => ({ url: "/auth/logout", method: "POST" }),
      invalidatesTags: ["Session", "Organizations", "Enrollments", "Social", "Jobs"],
      async onQueryStarted(_arg, { dispatch, queryFulfilled }) {
        try {
          await queryFulfilled;
          dispatch(sessionExpired());
          dispatch(api.util.resetApiState());
        } catch { /* The authenticated view stays active when logout fails. */ }
      },
    }),
    myOrganizations: build.query<Envelope<{ organizations: Organization[] }>, void>({ query: () => "/users/me/organizations", providesTags: ["Organizations"] }),
    careerProfile: build.query<Envelope<CareerProfile | null>, void>({ query: () => "/career/profile", providesTags: ["Jobs"] }),
    saveCareerProfile: build.mutation<Envelope<CareerProfile>, Partial<CareerProfile>>({ query: (body) => ({ url: "/career/profile", method: "PUT", body }), invalidatesTags: ["Jobs"] }),
    jobSearch: build.query<Envelope<JobSearchResult>, JobSearchFilters | void>({ query: (params) => ({ url: "/jobs", params: params ?? undefined }), providesTags: ["Jobs"] }),
    jobListing: build.query<Envelope<JobListing>, string>({ query: (id) => `/jobs/${id}`, providesTags: (_result, _error, id) => [{ type: "Jobs", id }] }),
    savedJobs: build.query<Envelope<{ savedAt: string; listing: JobListing }[]>, void>({ query: () => "/jobs/saved", providesTags: ["Jobs"] }),
    saveJob: build.mutation<Envelope<{ saved: boolean }>, string>({ query: (id) => ({ url: `/jobs/${id}/save`, method: "POST" }), invalidatesTags: ["Jobs"] }),
    unsaveJob: build.mutation<void, string>({ query: (id) => ({ url: `/jobs/${id}/save`, method: "DELETE" }), invalidatesTags: ["Jobs"] }),
    applyToJob: build.mutation<Envelope<JobApplication>, { jobId: string; coverLetter: string; answers: { questionId: string; answer: string }[] }>({ query: ({ jobId, ...body }) => ({ url: `/jobs/${jobId}/applications`, method: "POST", body }), invalidatesTags: ["Jobs"] }),
    myApplications: build.query<Envelope<JobApplication[]>, void>({ query: () => "/applications/me", providesTags: ["Jobs"] }),
    withdrawApplication: build.mutation<Envelope<JobApplication>, string>({ query: (id) => ({ url: `/applications/${id}/withdraw`, method: "POST" }), invalidatesTags: ["Jobs"] }),
    applicationEvents: build.query<Envelope<{ kind: string; fromStatus?: string; toStatus?: string; createdAt: string }[]>, string>({ query: (id) => `/applications/${id}/events`, providesTags: (_result, _error, id) => [{ type: "Jobs", id: `events-${id}` }] }),
    candidateInterviews: build.query<Envelope<JobInterview[]>, string>({ query: (id) => `/applications/${id}/interviews`, providesTags: (_result, _error, id) => [{ type: "Jobs", id: `interviews-${id}` }] }),
    companyRecruitmentProfile: build.query<Envelope<JobCompanyProfile>, string>({ query: (organizationId) => `/organizations/${organizationId}/recruitment/company`, providesTags: (_result, _error, id) => [{ type: "Jobs", id: `company-${id}` }] }),
    saveCompanyRecruitmentProfile: build.mutation<Envelope<JobCompanyProfile>, { organizationId: string; body: JobCompanyProfile }>({ query: ({ organizationId, body }) => ({ url: `/organizations/${organizationId}/recruitment/company`, method: "PUT", body }), invalidatesTags: (_result, _error, arg) => [{ type: "Jobs", id: `company-${arg.organizationId}` }, "Jobs"] }),
    recruiterListings: build.query<Envelope<JobListing[]>, string>({ query: (organizationId) => `/organizations/${organizationId}/recruitment/jobs`, providesTags: (_result, _error, id) => [{ type: "Jobs", id: `org-listings-${id}` }] }),
    createRecruiterListing: build.mutation<Envelope<JobListing>, { organizationId: string; body: JobListingInput }>({ query: ({ organizationId, body }) => ({ url: `/organizations/${organizationId}/recruitment/jobs`, method: "POST", body }), invalidatesTags: (_result, _error, arg) => [{ type: "Jobs", id: `org-listings-${arg.organizationId}` }] }),
    updateRecruiterListing: build.mutation<Envelope<JobListing>, { organizationId: string; jobId: string; body: JobListingInput }>({ query: ({ organizationId, jobId, body }) => ({ url: `/organizations/${organizationId}/recruitment/jobs/${jobId}`, method: "PATCH", body }), invalidatesTags: (_result, _error, arg) => [{ type: "Jobs", id: `org-listings-${arg.organizationId}` }] }),
    duplicateRecruiterListing: build.mutation<Envelope<JobListing>, { organizationId: string; jobId: string }>({ query: ({ organizationId, jobId }) => ({ url: `/organizations/${organizationId}/recruitment/jobs/${jobId}/duplicate`, method: "POST" }), invalidatesTags: (_result, _error, arg) => [{ type: "Jobs", id: `org-listings-${arg.organizationId}` }] }),
    deleteRecruiterListing: build.mutation<void, { organizationId: string; jobId: string }>({ query: ({ organizationId, jobId }) => ({ url: `/organizations/${organizationId}/recruitment/jobs/${jobId}`, method: "DELETE" }), invalidatesTags: (_result, _error, arg) => [{ type: "Jobs", id: `org-listings-${arg.organizationId}` }] }),
    recruiterListingAction: build.mutation<Envelope<JobListing>, { organizationId: string; jobId: string; action: "submit" | "pause" | "resume" | "close" | "archive" }>({ query: ({ organizationId, jobId, action }) => ({ url: `/organizations/${organizationId}/recruitment/jobs/${jobId}/actions`, method: "POST", body: { action } }), invalidatesTags: (_result, _error, arg) => [{ type: "Jobs", id: `org-listings-${arg.organizationId}` }, "Jobs"] }),
    recruiterApplications: build.query<Envelope<JobApplication[]>, { organizationId: string; jobId: string }>({ query: ({ organizationId, jobId }) => `/organizations/${organizationId}/recruitment/jobs/${jobId}/applications`, providesTags: (_result, _error, arg) => [{ type: "Jobs", id: `applications-${arg.jobId}` }] }),
    updateRecruiterApplication: build.mutation<Envelope<JobApplication>, { organizationId: string; applicationId: string; status: string; version: number }>({ query: ({ organizationId, applicationId, status, version }) => ({ url: `/organizations/${organizationId}/recruitment/applications/${applicationId}/status`, method: "PATCH", body: { status, version } }), invalidatesTags: (_result, _error, arg) => [{ type: "Jobs", id: `applications-${arg.applicationId}` }, "Jobs"] }),
    recruiterNotes: build.query<Envelope<JobApplicationNote[]>, { organizationId: string; applicationId: string }>({ query: ({ organizationId, applicationId }) => `/organizations/${organizationId}/recruitment/applications/${applicationId}/notes`, providesTags: (_result, _error, arg) => [{ type: "Jobs", id: `notes-${arg.applicationId}` }] }),
    addRecruiterNote: build.mutation<Envelope<JobApplicationNote>, { organizationId: string; applicationId: string; body: string }>({ query: ({ organizationId, applicationId, body }) => ({ url: `/organizations/${organizationId}/recruitment/applications/${applicationId}/notes`, method: "POST", body: { body } }), invalidatesTags: (_result, _error, arg) => [{ type: "Jobs", id: `notes-${arg.applicationId}` }] }),
    createJobInterview: build.mutation<Envelope<JobInterview>, { organizationId: string; applicationId: string; body: Omit<JobInterview, "_id" | "applicationId" | "organizationId" | "createdBy" | "createdAt" | "updatedAt" | "status"> }>({ query: ({ organizationId, applicationId, body }) => ({ url: `/organizations/${organizationId}/recruitment/applications/${applicationId}/interviews`, method: "POST", body }), invalidatesTags: (_result, _error, arg) => [{ type: "Jobs", id: `interviews-${arg.applicationId}` }] }),
    recruiterInterviews: build.query<Envelope<JobInterview[]>, string>({ query: (organizationId) => `/organizations/${organizationId}/recruitment/interviews`, providesTags: (_result, _error, id) => [{ type: "Jobs", id: `org-interviews-${id}` }] }),
    updateRecruiterInterview: build.mutation<Envelope<JobInterview>, { organizationId: string; interviewId: string; body: Partial<JobInterview> }>({ query: ({ organizationId, interviewId, body }) => ({ url: `/organizations/${organizationId}/recruitment/interviews/${interviewId}`, method: "PATCH", body }), invalidatesTags: (_result, _error, arg) => [{ type: "Jobs", id: `org-interviews-${arg.organizationId}` }, { type: "Jobs", id: `interviews-${arg.interviewId}` }] }),
    placementOverview: build.query<Envelope<{ companies: number; activeVacancies: number; activeDrives: number; applications: number; selected: number; placed: number; eligibleStudents: number; totalStudents: number; placementRate: number }>, string>({ query: (id) => `/organizations/${id}/placement/overview`, providesTags: (_result, _error, id) => [{ type: "Jobs", id: `placement-${id}` }] }),
    placementReport: build.query<Envelope<{ companies: number; activeVacancies: number; activeDrives: number; applications: number; shortlisted: number; interviewed: number; selected: number; placed: number; eligibleStudents: number; totalStudents: number; placementRate: number; packageStats: { offersWithPackage: number; minPaise: number; maxPaise: number; avgPaise: number } }>, string>({ query: (id) => `/organizations/${id}/placement/report`, providesTags: (_result, _error, id) => [{ type: "Jobs", id: `placement-${id}` }] }),
    placementCompanies: build.query<Envelope<Array<{ id: string; companyName: string; industry: string; website: string | null; address: string; description: string; contactName: string; contactEmail: string; contactPhone: string; internalNotes: string; companyProfile: { displayName: string; description: string; industry: string; website: string | null; headquarters: string } | null; _count: { vacancies: number; drives: number } }>>, { organizationId: string; q?: string }>({ query: ({ organizationId, q }) => `/organizations/${organizationId}/placement/companies${q ? `?q=${encodeURIComponent(q)}` : ""}`, providesTags: (_r, _e, arg) => [{ type: "Jobs", id: `placement-companies-${arg.organizationId}` }] }),
    createPlacementCompany: build.mutation<Envelope<unknown>, { organizationId: string; body: { companyName: string; industry?: string; website?: string; address?: string; description?: string; contactName?: string; contactEmail?: string; contactPhone?: string; internalNotes?: string } }>({ query: ({ organizationId, body }) => ({ url: `/organizations/${organizationId}/placement/companies`, method: "POST", body }), invalidatesTags: (_r, _e, arg) => [{ type: "Jobs", id: `placement-companies-${arg.organizationId}` }, { type: "Jobs", id: `placement-${arg.organizationId}` }] }),
    updatePlacementCompanyLink: build.mutation<Envelope<unknown>, { organizationId: string; linkId: string; body: { companyName?: string; industry?: string; website?: string | null; address?: string; description?: string; contactName?: string; contactEmail?: string; contactPhone?: string; internalNotes?: string } }>({ query: ({ organizationId, linkId, body }) => ({ url: `/organizations/${organizationId}/placement/companies/${linkId}`, method: "PATCH", body }), invalidatesTags: (_r, _e, arg) => [{ type: "Jobs", id: `placement-companies-${arg.organizationId}` }, { type: "Jobs", id: `placement-vacancies-${arg.organizationId}` }, { type: "Jobs", id: `placement-drives-${arg.organizationId}` }] }),
    placementVacancies: build.query<Envelope<Array<{ id: string; title: string; status: string; workMode: string; opportunityType: string; location: string; applicationDeadline: string | null; placementCompany?: { companyName: string; companyProfile: { displayName: string } | null } | null; placementEligibility?: { minimumPercentage: number | null; minimumCgpa: number | null; maximumBacklogs: number | null; graduationYear: number | null; requiredSkills: string[] } | null; _count: { applications: number } }>>, string>({ query: (id) => `/organizations/${id}/placement/vacancies`, providesTags: (_r, _e, id) => [{ type: "Jobs", id: `placement-vacancies-${id}` }] }),
    createPlacementVacancy: build.mutation<Envelope<unknown>, { organizationId: string; body: Record<string, unknown> }>({ query: ({ organizationId, body }) => ({ url: `/organizations/${organizationId}/placement/vacancies`, method: "POST", body }), invalidatesTags: (_r, _e, arg) => [{ type: "Jobs", id: `placement-vacancies-${arg.organizationId}` }, { type: "Jobs", id: `placement-${arg.organizationId}` }] }),
    placementVacancyAction: build.mutation<Envelope<unknown>, { organizationId: string; listingId: string; action: "publish" | "close" | "archive" }>({ query: ({ organizationId, listingId, action }) => ({ url: `/organizations/${organizationId}/placement/vacancies/${listingId}/${action}`, method: "POST" }), invalidatesTags: (_r, _e, arg) => [{ type: "Jobs", id: `placement-vacancies-${arg.organizationId}` }, { type: "Jobs", id: `placement-${arg.organizationId}` }] }),
    placementDrives: build.query<Envelope<Array<{ id: string; name: string; description: string; status: string; startsAt: string | null; location: string; company: { companyName: string; companyProfile: { displayName: string } | null }; rounds: Array<{ id: string; name: string; type: string; position: number }>; vacancies: Array<{ listing: { id: string; title: string; status: string } }>; _count: { applications: number } }>>, string>({ query: (id) => `/organizations/${id}/placement/drives`, providesTags: (_r, _e, id) => [{ type: "Jobs", id: `placement-drives-${id}` }] }),
    createPlacementDrive: build.mutation<Envelope<unknown>, { organizationId: string; body: Record<string, unknown> }>({ query: ({ organizationId, body }) => ({ url: `/organizations/${organizationId}/placement/drives`, method: "POST", body }), invalidatesTags: (_r, _e, arg) => [{ type: "Jobs", id: `placement-drives-${arg.organizationId}` }, { type: "Jobs", id: `placement-${arg.organizationId}` }] }),
    updatePlacementDriveStatus: build.mutation<Envelope<unknown>, { organizationId: string; driveId: string; status: string }>({ query: ({ organizationId, driveId, status }) => ({ url: `/organizations/${organizationId}/placement/drives/${driveId}/status`, method: "PATCH", body: { status } }), invalidatesTags: (_r, _e, arg) => [{ type: "Jobs", id: `placement-drives-${arg.organizationId}` }, { type: "Jobs", id: `placement-${arg.organizationId}` }] }),
    placementStudents: build.query<Envelope<Array<{ studentId: string; displayName: string; email: string; academicProfile: { graduationYear: number; percentage: number | null; cgpa: number | null; activeBacklogs: number; skills: string[] } | null; batches: Array<{ id: string; name: string; code: string }> }>>, string>({ query: (id) => `/organizations/${id}/placement/students`, providesTags: (_r, _e, id) => [{ type: "Jobs", id: `placement-students-${id}` }] }),
    placementCoordinatorApplications: build.query<Envelope<Array<{ id: string; status: string; version: number; submittedAt: string; candidate: { id: string; displayName: string; emailNormalized: string }; listing: { id: string; title: string; placementCompany?: { companyName: string; companyProfile: { displayName: string } | null } | null }; interviews: Array<{ id: string; title: string; startsAt: string; status: string }>; placementOutcome: { status: string; annualPackagePaise: number | null; studentVisible: boolean } | null }>>, string>({ query: (id) => `/organizations/${id}/placement/applications`, providesTags: (_r, _e, id) => [{ type: "Jobs", id: `placement-coord-apps-${id}` }] }),
    updatePlacementApplicationStatus: build.mutation<Envelope<unknown>, { organizationId: string; applicationId: string; status: string; version: number }>({ query: ({ organizationId, applicationId, status, version }) => ({ url: `/organizations/${organizationId}/placement/applications/${applicationId}/status`, method: "PATCH", body: { status, version } }), invalidatesTags: (_r, _e, arg) => [{ type: "Jobs", id: `placement-coord-apps-${arg.organizationId}` }, { type: "Jobs", id: `placement-${arg.organizationId}` }] }),
    recordPlacementOutcome: build.mutation<Envelope<unknown>, { organizationId: string; applicationId: string; body: { status: string; annualPackagePaise?: number; internalNotes?: string; studentVisible?: boolean } }>({ query: ({ organizationId, applicationId, body }) => ({ url: `/organizations/${organizationId}/placement/applications/${applicationId}/outcome`, method: "PUT", body }), invalidatesTags: (_r, _e, arg) => [{ type: "Jobs", id: `placement-coord-apps-${arg.organizationId}` }, { type: "Jobs", id: `placement-${arg.organizationId}` }] }),
    placementInterviews: build.query<Envelope<Array<{ id: string; title: string; type: string; startsAt: string; durationMinutes: number; timezone: string; status: string; location: string | null; meetingDetails: string | null; internalFeedback: string | null; candidateFeedback: string | null; application: { id: string; candidate: { id: string; displayName: string }; listing: { id: string; title: string } }; placementRound: { id: string; name: string; type: string } | null }>>, string>({ query: (id) => `/organizations/${id}/placement/interviews`, providesTags: (_r, _e, id) => [{ type: "Jobs", id: `placement-interviews-${id}` }] }),
    schedulePlacementInterview: build.mutation<Envelope<unknown>, { organizationId: string; applicationId: string; body: Record<string, unknown> }>({ query: ({ organizationId, applicationId, body }) => ({ url: `/organizations/${organizationId}/placement/applications/${applicationId}/interviews`, method: "POST", body }), invalidatesTags: (_r, _e, arg) => [{ type: "Jobs", id: `placement-interviews-${arg.organizationId}` }, { type: "Jobs", id: `placement-coord-apps-${arg.organizationId}` }] }),
    updatePlacementInterview: build.mutation<Envelope<unknown>, { organizationId: string; interviewId: string; body: Record<string, unknown> }>({ query: ({ organizationId, interviewId, body }) => ({ url: `/organizations/${organizationId}/placement/interviews/${interviewId}`, method: "PATCH", body }), invalidatesTags: (_r, _e, arg) => [{ type: "Jobs", id: `placement-interviews-${arg.organizationId}` }] }),
    placementOpportunities: build.query<Envelope<Array<{ id: string; title: string; description: string; location: string; workMode: string; skills: string[]; eligible: boolean; eligibilityReasons: string[]; application: { id: string; status: string } | null; company: { displayName: string; industry: string; website: string | null; address: string; description: string } | null }>>, string>({ query: (id) => `/organizations/${id}/placement/opportunities`, providesTags: (_result, _error, id) => [{ type: "Jobs", id: `placement-opps-${id}` }] }),
    placementApplications: build.query<Envelope<Array<{ id: string; status: string; listing: { title: string; placementCompany?: { companyName: string; companyProfile: { displayName: string } | null } | null }; interviews: Array<{ id: string; title: string; startsAt: string; status: string }>; placementOutcome: { status: string; annualPackagePaise: number | null } | null }>>, string>({ query: (id) => `/organizations/${id}/placement/applications/me`, providesTags: (_result, _error, id) => [{ type: "Jobs", id: `placement-apps-${id}` }] }),
    savePlacementProfile: build.mutation<Envelope<unknown>, { organizationId: string; body: { graduationYear: number; percentage?: number; cgpa?: number; activeBacklogs: number; skills: string[]; experienceYears: number } }>({ query: ({ organizationId, body }) => ({ url: `/organizations/${organizationId}/placement/profile`, method: "PUT", body }), invalidatesTags: (_result, _error, arg) => [{ type: "Jobs", id: `placement-opps-${arg.organizationId}` }] }),
    pendingJobModeration: build.query<Envelope<JobListing[]>, void>({ query: () => "/admin/jobs/pending", providesTags: ["Jobs"] }),
    moderateJob: build.mutation<Envelope<JobListing>, { jobId: string; action: "approve" | "reject"; reason: string }>({ query: ({ jobId, ...body }) => ({ url: `/admin/jobs/${jobId}/moderation`, method: "POST", body }), invalidatesTags: ["Jobs"] }),
    discoverCourses: build.query<Envelope<CoursePage>, { q?: string; category?: string; subcategory?: string; difficulty?: string; language?: string; instructor?: string; minPricePaise?: number; maxPricePaise?: number; sort?: string; page?: number; cursor?: string; limit?: number }>({
      query: (params) => ({ url: "/courses", params }), providesTags: (result) => result ? [...result.data.items.map((item) => ({ type: "Course" as const, id: item.id })), "Course"] : ["Course"],
    }),
    cart: build.query<Envelope<{ items: { courseId: string; title: string; slug: string; currentPricePaise: number; currency: string }[]; subtotalPaise: number; currency: string }>, void>({ query: () => "/cart", providesTags: ["Cart"] }),
    addCartItem: build.mutation<Envelope<unknown>, string>({ query: (courseId) => ({ url: "/cart/items", method: "POST", body: { courseId } }), invalidatesTags: ["Cart"] }),
    removeCartItem: build.mutation<Envelope<unknown>, string>({ query: (courseId) => ({ url: `/cart/items/${courseId}`, method: "DELETE" }), invalidatesTags: ["Cart"] }),
    couponQuote: build.mutation<Envelope<{ subtotalPaise: number; discountPaise: number; totalPaise: number; currency: string }>, { code: string }>({ query: (body) => ({ url: "/cart/coupon-quote", method: "POST", body }) }),
    createCheckoutOrder: build.mutation<Envelope<{ order: unknown; freeEnrollmentIds: string[]; checkout: { provider: "razorpay"; keyId: string; orderId: string; amountPaise: number; currency: string } | null }>, { couponCode?: string; idempotencyKey: string }>({ query: ({ idempotencyKey, ...body }) => ({ url: "/checkout/orders", method: "POST", body, headers: { "idempotency-key": idempotencyKey } }), invalidatesTags: ["Cart", "Purchases", "Enrollments"] }),
    verifyCheckout: build.mutation<Envelope<unknown>, { providerOrderId: string; providerPaymentId: string; signature: string }>({ query: (body) => ({ url: "/checkout/verify", method: "POST", body }), invalidatesTags: ["Purchases", "Enrollments"] }),
    purchaseHistory: build.query<Envelope<unknown[]>, void>({ query: () => "/purchases", providesTags: ["Purchases"] }),
    requestRefund: build.mutation<Envelope<unknown>, { orderId: string; reason: string }>({ query: ({ orderId, reason }) => ({ url: `/purchases/${orderId}/refunds`, method: "POST", body: { reason } }), invalidatesTags: ["Purchases"] }),
    instructorRevenue: build.query<Envelope<{ currency: string; capturedSales: number; grossPaise: number; refundsPaise: number; netRevenuePaise: number; withdrawablePaise: number; payoutAvailable: boolean; recentTransactions: { orderNumber: string; paidAt: string; grossPaise: number; platformFeePaise: number; capturedNetPaise: number; refundedNetPaise: number; netPaise: number; status: string }[] }>, string>({ query: (courseId) => `/instructor/courses/${courseId}/revenue` }),
    publishedCourse: build.query<Envelope<{ course: Course; lessons: LessonMetadata[]; sections?: Section[]; enrollment: Enrollment | null }>, string>({ query: (id) => `/courses/${id}`, providesTags: (_result, _error, id) => [{ type: "Course", id }] }),
    managedCourses: build.query<Envelope<CoursePage>, { cursor?: string; limit?: number }>({ query: (params) => ({ url: "/instructor/courses", params }), providesTags: ["ManagedCourses"] }),
    managedCourse: build.query<Envelope<{ course: Course; lessons: ManagedLesson[] }>, string>({ query: (id) => `/instructor/courses/${id}`, providesTags: (_result, _error, id) => [{ type: "Course", id }, "Lessons"] }),
    createCourse: build.mutation<Envelope<{ course: Course }>, { organizationId: string; input: CourseInput }>({ query: ({ organizationId, input }) => ({ url: `/organizations/${organizationId}/courses`, method: "POST", body: input }), invalidatesTags: ["ManagedCourses"] }),
    updateCourse: build.mutation<Envelope<{ course: Course }>, { courseId: string; input: Partial<CourseInput> }>({ query: ({ courseId, input }) => ({ url: `/instructor/courses/${courseId}`, method: "PATCH", body: input }), invalidatesTags: (_result, _error, arg) => ["ManagedCourses", { type: "Course", id: arg.courseId }] }),
    publishCourse: build.mutation<Envelope<{ course: Course }>, string>({ query: (id) => ({ url: `/instructor/courses/${id}/publish`, method: "POST" }), invalidatesTags: (_result, _error, id) => ["ManagedCourses", "Course", { type: "Course", id }] }),
    archiveCourse: build.mutation<Envelope<{ course: Course }>, string>({ query: (id) => ({ url: `/instructor/courses/${id}/archive`, method: "POST" }), invalidatesTags: (_result, _error, id) => ["ManagedCourses", "Course", { type: "Course", id }] }),
    managedLessons: build.query<Envelope<{ lessons: (LessonInput & { id: string; position: number; status: string })[] }>, string>({ query: (id) => `/instructor/courses/${id}/lessons`, providesTags: (_result, _error, id) => [{ type: "Lessons", id }] }),
    createLesson: build.mutation<Envelope<{ lesson: LessonInput & { id: string } }>, { courseId: string; input: LessonInput }>({ query: ({ courseId, input }) => ({ url: `/instructor/courses/${courseId}/lessons`, method: "POST", body: input }), invalidatesTags: (_result, _error, arg) => ["ManagedCourses", { type: "Lessons", id: arg.courseId }, { type: "Course", id: arg.courseId }] }),
    updateLesson: build.mutation<Envelope<{ lesson: LessonInput & { id: string } }>, { courseId: string; lessonId: string; input: LessonInput }>({ query: ({ courseId, lessonId, input }) => ({ url: `/instructor/courses/${courseId}/lessons/${lessonId}`, method: "PATCH", body: input }), invalidatesTags: (_result, _error, arg) => [{ type: "Lessons", id: arg.courseId }, { type: "Course", id: arg.courseId }] }),
    deleteLesson: build.mutation<void, { courseId: string; lessonId: string }>({ query: ({ courseId, lessonId }) => ({ url: `/instructor/courses/${courseId}/lessons/${lessonId}`, method: "DELETE" }), invalidatesTags: (_result, _error, arg) => [{ type: "Lessons", id: arg.courseId }, { type: "Course", id: arg.courseId }] }),
    reorderLessons: build.mutation<Envelope<{ lessons: unknown[] }>, { courseId: string; lessonIds: string[] }>({ query: ({ courseId, lessonIds }) => ({ url: `/instructor/courses/${courseId}/lessons/order`, method: "PUT", body: { lessonIds } }), invalidatesTags: (_result, _error, arg) => [{ type: "Lessons", id: arg.courseId }] }),
    createSection: build.mutation<Envelope<{ section: Section }>, { courseId: string; input: { title: string; description: string } }>({ query: ({ courseId, input }) => ({ url: `/instructor/courses/${courseId}/sections`, method: "POST", body: input }), invalidatesTags: (_result, _error, arg) => [{ type: "Course", id: arg.courseId }, { type: "Lessons", id: arg.courseId }] }),
    updateSection: build.mutation<Envelope<{ section: Section }>, { courseId: string; sectionId: string; input: { title: string; description: string } }>({ query: ({ courseId, sectionId, input }) => ({ url: `/instructor/courses/${courseId}/sections/${sectionId}`, method: "PATCH", body: input }), invalidatesTags: (_result, _error, arg) => [{ type: "Course", id: arg.courseId }] }),
    deleteSection: build.mutation<void, { courseId: string; sectionId: string }>({ query: ({ courseId, sectionId }) => ({ url: `/instructor/courses/${courseId}/sections/${sectionId}`, method: "DELETE" }), invalidatesTags: (_result, _error, arg) => [{ type: "Course", id: arg.courseId }] }),
    reorderSections: build.mutation<Envelope<{ sections: Section[] }>, { courseId: string; sectionIds: string[] }>({ query: ({ courseId, sectionIds }) => ({ url: `/instructor/courses/${courseId}/sections/order`, method: "PUT", body: { sectionIds } }), invalidatesTags: (_result, _error, arg) => [{ type: "Course", id: arg.courseId }] }),
    moveLesson: build.mutation<Envelope<{ lesson: ManagedLesson }>, { courseId: string; lessonId: string; sectionId: string | null; position: number }>({ query: ({ courseId, lessonId, sectionId, position }) => ({ url: `/instructor/courses/${courseId}/lessons/${lessonId}/move`, method: "PUT", body: { sectionId, position } }), invalidatesTags: (_result, _error, arg) => [{ type: "Course", id: arg.courseId }, { type: "Lessons", id: arg.courseId }] }),
    enroll: build.mutation<Envelope<{ enrollment: Enrollment; created: boolean }>, string>({ query: (id) => ({ url: `/courses/${id}/enrollments`, method: "POST" }), invalidatesTags: ["Enrollments", "Course"] }),
    myEnrollments: build.query<Envelope<{ enrollments: { enrollment: Enrollment; course: Course }[] }>, void>({ query: () => "/users/me/enrollments", providesTags: ["Enrollments"] }),
    studentOverview: build.query<Envelope<{ recentLessons: { lessonId: string; lessonTitle: string; contentType: string; courseId: string; courseTitle: string; enrollmentId: string; isComplete: boolean; lastAccessedAt: string }[]; upcomingAssessments: { id: string; title: string; type: string; courseId: string; courseTitle: string; enrollmentId: string; availableUntil: string | null; attemptLimit: number; attemptsUsed: number; totalMarks: number }[]; grades: { attemptId: string; assessmentId: string; assessmentTitle: string; type: string; courseId: string; courseTitle: string; enrollmentId: string; state: string; gradingStatus: string; marksAwarded: number | null; totalMarks: number; percentage: number | null; passed: boolean | null; feedback: string; submittedAt: string | null; gradedAt: string | null }[] }>, void>({ query: () => "/users/me/student-overview", providesTags: ["Enrollments", "AssessmentAttempts"] }),
    studentAssignments: build.query<Envelope<{ id: string; title: string; description: string; instructions: string; courseId: string; enrollmentId: string; courseTitle: string; availableUntil: string | null; totalMarks: number; attemptLimit: number; attemptsRemaining: number; currentlyAvailable: boolean; status: "not_started" | "overdue" | "submitted" | "graded"; latestAttempt: { id: string; attemptNumber: number; state: string; gradingStatus: string; marksAwarded: number | null; feedback: string | null; submittedAt: string | null; gradedAt: string | null } | null; resubmissionAllowed: boolean }[]>, void>({ query: () => "/users/me/assignments", providesTags: ["AssessmentAttempts"] }),
    myEnrollment: build.query<Envelope<{ enrollment: Enrollment; course: Course; lessons: LessonMetadata[] }>, string>({ query: (id) => `/users/me/enrollments/${id}`, providesTags: (_result, _error, id) => [{ type: "Enrollments", id }] }),
    lessonContent: build.query<Envelope<{ lesson: LessonInput & { id: string; position: number } }>, { courseId: string; lessonId: string }>({ query: ({ courseId, lessonId }) => `/courses/${courseId}/lessons/${lessonId}`, providesTags: (_result, _error, arg) => [{ type: "Lessons", id: arg.lessonId }] }),
    completeLesson: build.mutation<Envelope<{ enrollment: Enrollment; progress: { lessonId: string; isComplete: boolean; completedAt: string }; course: Course }>, { courseId: string; lessonId: string }>({ query: ({ courseId, lessonId }) => ({ url: `/courses/${courseId}/lessons/${lessonId}/progress`, method: "PUT" }), invalidatesTags: ["Enrollments", "Course"] }),
    recordVideoProgress: build.mutation<Envelope<{ progress: { lessonId: string; durationSeconds: number; watchedSeconds: number; completionThresholdSeconds: number } }>, { courseId: string; lessonId: string; positionSeconds: number }>({ query: ({ courseId, lessonId, positionSeconds }) => ({ url: `/courses/${courseId}/lessons/${lessonId}/video-progress`, method: "PUT", body: { positionSeconds } }), invalidatesTags: (_result, _error, arg) => [{ type: "Enrollments" }, { type: "Lessons", id: arg.lessonId }] }),
    createMediaUploadGrant: build.mutation<Envelope<{ grant: MediaUploadGrant }>, { courseId: string; lessonId: string; purpose: "video" | "document" | "resource"; fileName: string; contentType: string; sizeBytes: number }>({ query: ({ courseId, lessonId, ...body }) => ({ url: `/instructor/courses/${courseId}/lessons/${lessonId}/media-upload-grants`, method: "POST", body }), invalidatesTags: (_result, _error, arg) => [{ type: "Lessons", id: arg.courseId }] }),
    createAssignmentUploadGrant: build.mutation<Envelope<{ grant: MediaUploadGrant }>, { courseId: string; attemptId: string; fileName: string; contentType: string; sizeBytes: number }>({ query: ({ courseId, attemptId, ...body }) => ({ url: `/courses/${courseId}/assignment-attempts/${attemptId}/attachment-grants`, method: "POST", body }), invalidatesTags: (_r, _e, arg) => [{ type: "AssessmentAttempts", id: arg.attemptId }] }),
    assignmentAttachmentAccess: build.query<Envelope<{ grant: { url: string; expiresAt: string } }>, string>({ query: (assetId) => `/assignment-attachments/${assetId}/access`, providesTags: (_r, _e, id) => [{ type: "AssessmentAttempts", id }] }),
    removeAssignmentAttachment: build.mutation<Envelope<{ removed: boolean }>, string>({ query: (assetId) => ({ url: `/assignment-attachments/${assetId}`, method: "DELETE" }), invalidatesTags: ["AssessmentAttempts"] }),
    studentMediaAccess: build.query<Envelope<{ grant: { url: string; expiresAt: string } }>, { courseId: string; lessonId: string; assetId: string; disposition?: "inline" | "attachment" }>({ query: ({ courseId, lessonId, assetId, disposition = "inline" }) => ({ url: `/courses/${courseId}/lessons/${lessonId}/media-assets/${assetId}/access`, params: { disposition } }) }),
    studentAssessments: build.query<Envelope<{ assessments: AssessmentSummary[] }>, string>({ query: (courseId) => `/courses/${courseId}/assessments`, transformResponse: (response: Envelope<AssessmentSummary[]>) => ({ data: { assessments: response.data } }), providesTags: (_result, _error, courseId) => [{ type: "Assessments", id: courseId }] }),
    instructorAssessments: build.query<Envelope<{ assessments: AssessmentSummary[] }>, string>({ query: (courseId) => `/instructor/courses/${courseId}/assessments`, transformResponse: (response: Envelope<AssessmentSummary[]>) => ({ data: { assessments: response.data } }), providesTags: (_result, _error, courseId) => [{ type: "Assessments", id: courseId }] }),
    createAssessment: build.mutation<Envelope<AssessmentSummary>, { courseId: string; input: AssessmentInput }>({ query: ({ courseId, input }) => ({ url: `/instructor/courses/${courseId}/assessments`, method: "POST", body: input }), invalidatesTags: (_r, _e, arg) => [{ type: "Assessments", id: arg.courseId }] }),
    updateAssessment: build.mutation<Envelope<AssessmentSummary>, { courseId: string; assessmentId: string; input: Partial<AssessmentInput> }>({ query: ({ courseId, assessmentId, input }) => ({ url: `/instructor/courses/${courseId}/assessments/${assessmentId}`, method: "PATCH", body: input }), invalidatesTags: (_r, _e, arg) => [{ type: "Assessments", id: arg.courseId }] }),
    publishAssessment: build.mutation<Envelope<AssessmentSummary>, { courseId: string; assessmentId: string; action: "publish" | "unpublish" | "archive" }>({ query: ({ courseId, assessmentId, action }) => ({ url: `/instructor/courses/${courseId}/assessments/${assessmentId}/${action}`, method: "POST" }), invalidatesTags: (_r, _e, arg) => [{ type: "Assessments", id: arg.courseId }] }),
    assessmentQuestions: build.query<Envelope<{ questions: AssessmentQuestion[] }>, { courseId: string; assessmentId: string }>({ query: ({ courseId, assessmentId }) => `/instructor/courses/${courseId}/assessments/${assessmentId}/questions`, transformResponse: (response: Envelope<AssessmentQuestion[]>) => ({ data: { questions: response.data } }), providesTags: (_r, _e, arg) => [{ type: "Assessments", id: arg.assessmentId }] }),
    createAssessmentQuestion: build.mutation<Envelope<AssessmentQuestion>, { courseId: string; assessmentId: string; input: QuestionInput }>({ query: ({ courseId, assessmentId, input }) => ({ url: `/instructor/courses/${courseId}/assessments/${assessmentId}/questions`, method: "POST", body: input }), invalidatesTags: (_r, _e, arg) => [{ type: "Assessments", id: arg.assessmentId }] }),
    updateAssessmentQuestion: build.mutation<Envelope<AssessmentQuestion>, { courseId: string; assessmentId: string; questionId: string; input: Partial<QuestionInput> }>({ query: ({ courseId, assessmentId, questionId, input }) => ({ url: `/instructor/courses/${courseId}/assessments/${assessmentId}/questions/${questionId}`, method: "PATCH", body: input }), invalidatesTags: (_r, _e, arg) => [{ type: "Assessments", id: arg.assessmentId }] }),
    deleteAssessmentQuestion: build.mutation<Envelope<{ deleted: boolean }>, { courseId: string; assessmentId: string; questionId: string }>({ query: ({ courseId, assessmentId, questionId }) => ({ url: `/instructor/courses/${courseId}/assessments/${assessmentId}/questions/${questionId}`, method: "DELETE" }), invalidatesTags: (_r, _e, arg) => [{ type: "Assessments", id: arg.assessmentId }] }),
    assessmentSubmissions: build.query<Envelope<{ attempts: AssessmentAttempt[] }>, { courseId: string; assessmentId: string }>({ query: ({ courseId, assessmentId }) => `/instructor/courses/${courseId}/assessments/${assessmentId}/submissions`, transformResponse: (response: Envelope<AssessmentAttempt[]>) => ({ data: { attempts: response.data } }), providesTags: (_r, _e, arg) => [{ type: "AssessmentAttempts", id: arg.assessmentId }] }),
    assessmentSubmission: build.query<Envelope<AssessmentSubmission>, { courseId: string; assessmentId: string; attemptId: string }>({ query: ({ courseId, assessmentId, attemptId }) => `/instructor/courses/${courseId}/assessments/${assessmentId}/submissions/${attemptId}` }),
    gradeAssessmentAnswer: build.mutation<Envelope<unknown>, { courseId: string; assessmentId: string; attemptId: string; questionId: string; marksAwarded: number; feedback: string }>({ query: ({ courseId, assessmentId, attemptId, questionId, marksAwarded, feedback }) => ({ url: `/instructor/courses/${courseId}/assessments/${assessmentId}/submissions/${attemptId}/questions/${questionId}/grade`, method: "PUT", body: { marksAwarded, feedback } }), invalidatesTags: (_r, _e, arg) => [{ type: "AssessmentAttempts", id: arg.assessmentId }] }),
    finalizeAssessmentGrade: build.mutation<Envelope<AssessmentAttempt>, { courseId: string; assessmentId: string; attemptId: string; feedback: string }>({ query: ({ courseId, assessmentId, attemptId, feedback }) => ({ url: `/instructor/courses/${courseId}/assessments/${assessmentId}/submissions/${attemptId}/finalize`, method: "POST", body: { feedback } }), invalidatesTags: (_r, _e, arg) => [{ type: "AssessmentAttempts", id: arg.assessmentId }] }),
    supportTickets: build.query<Envelope<SupportTicketPage>, { status?: string; category?: string; search?: string; page?: number; limit?: number } | void>({ query: (params) => ({ url: "/support/tickets", ...(params ? { params } : {}) }), providesTags: ["Support"] }),
    supportTicket: build.query<Envelope<SupportTicketDetail>, string>({ query: (id) => `/support/tickets/${id}`, providesTags: (_r, _e, id) => [{ type: "Support", id }] }),
    createSupportTicket: build.mutation<Envelope<SupportTicket>, { tenantId?: string; subject: string; description: string; category: string; priority?: string }>({ query: (body) => ({ url: "/support/tickets", method: "POST", body }), invalidatesTags: ["Support"] }),
    replySupportTicket: build.mutation<Envelope<unknown>, { ticketId: string; body: string }>({ query: ({ ticketId, body }) => ({ url: `/support/tickets/${ticketId}/replies`, method: "POST", body: { body } }), invalidatesTags: (_r, _e, arg) => ["Support", { type: "Support", id: arg.ticketId }] }),
    updateSupportTicket: build.mutation<Envelope<unknown>, { ticketId: string; status?: string; priority?: string; assignedToId?: string | null }>({ query: ({ ticketId, ...body }) => ({ url: `/support/tickets/${ticketId}`, method: "PATCH", body }), invalidatesTags: (_r, _e, arg) => ["Support", { type: "Support", id: arg.ticketId }] }),
    adminPlans: build.query<Envelope<SubscriptionPlan[]>, void>({ query: () => "/admin/plans", providesTags: ["Subscription"] }),
    saveAdminPlan: build.mutation<Envelope<SubscriptionPlan>, { plan: SubscriptionPlanInput; id?: string }>({ query: ({ plan, id }) => ({ url: id ? `/admin/plans/${id}` : "/admin/plans", method: id ? "PATCH" : "POST", body: plan }), invalidatesTags: ["Subscription"] }),
    adminSubscriptions: build.query<Envelope<OrganizationSubscription[]>, void>({ query: () => "/admin/subscriptions", providesTags: ["Subscription"] }),
    assignAdminSubscription: build.mutation<Envelope<OrganizationSubscription>, { tenantId: string; planId: string; status: "TRIAL" | "ACTIVE" | "SUSPENDED"; startsAt: string; endsAt: string | null }>({ query: (body) => ({ url: "/admin/subscriptions", method: "POST", body }), invalidatesTags: ["Subscription", "AdminUsers"] }),
    updateAdminSubscriptionStatus: build.mutation<Envelope<OrganizationSubscription>, { subscriptionId: string; status: "TRIAL" | "ACTIVE" | "EXPIRED" | "SUSPENDED" | "CANCELLED" }>({ query: ({ subscriptionId, status }) => ({ url: `/admin/subscriptions/${subscriptionId}/status`, method: "PATCH", body: { status } }), invalidatesTags: ["Subscription"] }),
    organizationSubscription: build.query<Envelope<OrganizationSubscriptionOverview>, string>({ query: (id) => `/organizations/${id}/subscription`, providesTags: (_r, _e, id) => [{ type: "Subscription", id }] }),
    assessmentHistory: build.query<Envelope<{ attempts: AssessmentAttempt[] }>, { courseId: string; assessmentId: string }>({ query: ({ courseId, assessmentId }) => `/courses/${courseId}/assessments/${assessmentId}/results`, transformResponse: (response: Envelope<AssessmentAttempt[]>) => ({ data: { attempts: response.data } }), providesTags: (_r, _e, arg) => [{ type: "AssessmentAttempts", id: arg.assessmentId }] }),
    startAssessmentAttempt: build.mutation<Envelope<AssessmentAttempt>, { courseId: string; assessmentId: string }>({ query: ({ courseId, assessmentId }) => ({ url: `/courses/${courseId}/assessments/${assessmentId}/attempts`, method: "POST" }), invalidatesTags: (_r, _e, arg) => [{ type: "AssessmentAttempts", id: arg.assessmentId }, { type: "Assessments", id: arg.courseId }] }),
    assessmentAttempt: build.query<Envelope<AssessmentAttemptView>, { courseId: string; assessmentId: string; attemptId: string }>({ query: ({ courseId, assessmentId, attemptId }) => `/courses/${courseId}/assessments/${assessmentId}/attempts/${attemptId}`, providesTags: (_r, _e, arg) => [{ type: "AssessmentAttempts", id: arg.attemptId }] }),
    saveAssessmentAnswer: build.mutation<Envelope<unknown>, { courseId: string; assessmentId: string; attemptId: string; questionId: string; answer: string | string[] | null; markedForReview: boolean }>({ query: ({ courseId, assessmentId, attemptId, questionId, answer, markedForReview }) => ({ url: `/courses/${courseId}/assessments/${assessmentId}/attempts/${attemptId}/answers/${questionId}`, method: "PUT", body: { answer, markedForReview } }), invalidatesTags: (_r, _e, arg) => [{ type: "AssessmentAttempts", id: arg.attemptId }] }),
    submitAssessmentAttempt: build.mutation<Envelope<AssessmentAttemptView>, { courseId: string; assessmentId: string; attemptId: string }>({ query: ({ courseId, assessmentId, attemptId }) => ({ url: `/courses/${courseId}/assessments/${assessmentId}/attempts/${attemptId}/submit`, method: "POST" }), invalidatesTags: (_r, _e, arg) => [{ type: "AssessmentAttempts", id: arg.attemptId }, { type: "AssessmentAttempts", id: arg.assessmentId }] }),
  }),
});
resetApiCache = api.util.resetApiState;

export const {
  useSocialFeedQuery, useLazySocialFeedQuery, useSocialProfileQuery, useSaveSocialProfileMutation, useCreateSocialPostMutation, useUpdateSocialPostMutation, useDeleteSocialPostMutation, useSocialCommentsQuery, useCreateSocialCommentMutation, useUpdateSocialCommentMutation, useDeleteSocialCommentMutation, useSocialCommunitiesQuery, useCreateSocialCommunityMutation, useJoinSocialCommunityMutation, useSocialCommunityMembersQuery, useSocialCommunityRequestsQuery, useRespondSocialMembershipMutation, useRemoveSocialCommunityMemberMutation, useSocialNotificationsQuery, useMarkSocialNotificationReadMutation, useMarkAllSocialNotificationsReadMutation, useSocialNotificationPreferencesQuery, useSaveSocialNotificationPreferencesMutation, useSocialPeopleQuery, useSocialConnectionRequestsQuery, useSocialConnectionsQuery, useSendSocialConnectionRequestMutation, useRespondSocialConnectionMutation, useRemoveSocialConnectionMutation, useConversationsQuery, useConversationMessagesQuery, useCreateConversationMutation, useSendSocialMessageMutation, useUpdateSocialMessageMutation, useDeleteSocialMessageMutation, useMarkConversationReadMutation,
  useCareerProfileQuery, useSaveCareerProfileMutation, useJobSearchQuery, useLazyJobSearchQuery, useJobListingQuery, useSavedJobsQuery, useSaveJobMutation, useUnsaveJobMutation, useApplyToJobMutation, useMyApplicationsQuery, useWithdrawApplicationMutation, useApplicationEventsQuery, useCandidateInterviewsQuery,
  useCompanyRecruitmentProfileQuery, useSaveCompanyRecruitmentProfileMutation, useRecruiterListingsQuery, useCreateRecruiterListingMutation, useUpdateRecruiterListingMutation, useDuplicateRecruiterListingMutation, useDeleteRecruiterListingMutation, useRecruiterListingActionMutation, useRecruiterApplicationsQuery, useUpdateRecruiterApplicationMutation, useRecruiterNotesQuery, useAddRecruiterNoteMutation, useCreateJobInterviewMutation, useRecruiterInterviewsQuery, useUpdateRecruiterInterviewMutation, usePendingJobModerationQuery, useModerateJobMutation,
  usePlacementOverviewQuery, usePlacementReportQuery, usePlacementCompaniesQuery, useCreatePlacementCompanyMutation, useUpdatePlacementCompanyLinkMutation, usePlacementVacanciesQuery, useCreatePlacementVacancyMutation, usePlacementVacancyActionMutation, usePlacementDrivesQuery, useCreatePlacementDriveMutation, useUpdatePlacementDriveStatusMutation, usePlacementStudentsQuery, usePlacementCoordinatorApplicationsQuery, useUpdatePlacementApplicationStatusMutation, useRecordPlacementOutcomeMutation, usePlacementInterviewsQuery, useSchedulePlacementInterviewMutation, useUpdatePlacementInterviewMutation, usePlacementOpportunitiesQuery, usePlacementApplicationsQuery, useSavePlacementProfileMutation,
  useCurrentUserQuery, useLazyCurrentUserQuery, useUpdateCurrentUserMutation, useStudentOverviewQuery, useStudentAssignmentsQuery, useLoginMutation, useRegisterMutation, usePreviewInvitationQuery, useAcceptInvitationWithPasswordMutation, useAdminOverviewQuery, useAdminUsersQuery, useAdminUpdateUserStatusMutation, useAdminOrganizationsQuery, useAdminCreateOrganizationMutation, useAdminInvitationsQuery, useAdminCreateInvitationMutation, useAdminRevokeInvitationMutation, useAdminAuditLogsQuery, useAdminCoursesQuery, useAdminCommerceQuery, useOrganizationDetailQuery, useUpdateOrganizationMutation, useOrganizationMembersQuery, useOrganizationInvitationsQuery, useRevokeOrganizationInvitationMutation, useOrganizationBatchesQuery, useMyBatchesQuery, useCreateOrganizationBatchMutation, useAssignBatchCourseMutation, useAssignBatchMemberMutation, useInviteOrganizationMemberMutation, useUpdateOrganizationMemberRolesMutation, useRemoveOrganizationMemberMutation, useMyOnboardingRequestsQuery, useSubmitOnboardingRequestMutation, usePendingOnboardingRequestsQuery, useReviewOnboardingRequestMutation, useRequestAccountRecoveryMutation, useConfirmAccountRecoveryMutation, useMfaStatusQuery, useReauthenticateMfaMutation, useBeginMfaSetupMutation, useConfirmMfaSetupMutation, useDisableMfaMutation, useRotateSessionMutation, useLogoutMutation, useMyOrganizationsQuery, useDiscoverCoursesQuery, usePublishedCourseQuery, useManagedCoursesQuery, useManagedCourseQuery,
  useAdminOrganizationDetailQuery, useAdminUpdateOrganizationStatusMutation,
  useCartQuery, useAddCartItemMutation, useRemoveCartItemMutation, useCouponQuoteMutation, useCreateCheckoutOrderMutation, useVerifyCheckoutMutation, usePurchaseHistoryQuery, useRequestRefundMutation, useInstructorRevenueQuery,
  useCreateCourseMutation, useUpdateCourseMutation, usePublishCourseMutation, useArchiveCourseMutation, useManagedLessonsQuery, useCreateLessonMutation,
  useUpdateLessonMutation, useDeleteLessonMutation, useReorderLessonsMutation, useCreateSectionMutation, useUpdateSectionMutation, useDeleteSectionMutation, useReorderSectionsMutation, useMoveLessonMutation, useEnrollMutation, useMyEnrollmentsQuery, useMyEnrollmentQuery,
  useLessonContentQuery, useCompleteLessonMutation, useRecordVideoProgressMutation, useCreateMediaUploadGrantMutation, useCreateAssignmentUploadGrantMutation, useAssignmentAttachmentAccessQuery, useRemoveAssignmentAttachmentMutation, useStudentMediaAccessQuery,
  useStudentAssessmentsQuery, useInstructorAssessmentsQuery, useCreateAssessmentMutation, useUpdateAssessmentMutation, usePublishAssessmentMutation,
  useAssessmentQuestionsQuery, useCreateAssessmentQuestionMutation, useUpdateAssessmentQuestionMutation, useDeleteAssessmentQuestionMutation,
  useAssessmentSubmissionsQuery, useAssessmentSubmissionQuery, useGradeAssessmentAnswerMutation, useFinalizeAssessmentGradeMutation,
  useAssessmentHistoryQuery, useStartAssessmentAttemptMutation, useAssessmentAttemptQuery, useSaveAssessmentAnswerMutation, useSubmitAssessmentAttemptMutation,
  useMyCertificatesQuery, useCourseCompletionQuery, useInstructorCertificatesQuery, useEligibleCompletionsQuery, useCompletionPolicyQuery,
  useUpdateCompletionPolicyMutation, useApproveCourseCompletionMutation, useIssueCourseCertificateMutation, useRevokeCourseCertificateMutation,
  useSupportTicketsQuery, useSupportTicketQuery, useCreateSupportTicketMutation, useReplySupportTicketMutation, useUpdateSupportTicketMutation,
  useAdminPlansQuery, useSaveAdminPlanMutation, useAdminSubscriptionsQuery, useAssignAdminSubscriptionMutation, useOrganizationSubscriptionQuery,
  useUpdateAdminSubscriptionStatusMutation,
} = api;

export interface SocialProfile { headline: string; bio: string; location?: string; locationVisibility: "public" | "connections" | "private"; visibility: "public" | "connections" | "private"; skills: string[]; education: string[]; experience: string[]; links: { label: string; url: string }[] }
export interface SocialPost { _id: string; body: string; visibility: string; createdAt: string; author: { id: string; displayName: string } }
export interface SocialComment { _id: string; body: string; createdAt: string; author: { id: string; displayName: string } }
export interface SocialCommunity { _id: string; name: string; description: string; privacy: "public" | "private"; membership: { role: "OWNER" | "MODERATOR" | "MEMBER"; status: "active" | "pending" } | null }
export interface SocialConnectionRequest { id: string; createdAt: string; user: { id: string; displayName: string } }
export interface SocialCommunityMember { id: string; displayName: string; role: "OWNER" | "MODERATOR" | "MEMBER"; joinedAt: string }
export interface SocialCommunityRequest { id: string; displayName: string; requestedAt: string }
export interface SocialNotification { _id: string; kind: string; createdAt: string; readAt?: string | null; actor?: { id: string; displayName: string } | null; resourceId?: string | null }
export interface SocialConversation { id: string; title: string | null; group: boolean; participants: { id: string; displayName: string }[]; unreadCount: number }
export interface SocialMessage { _id?: string; id?: string; senderId: string; body: string; createdAt: string; replyToId?: string | null }
export interface CareerProfile { headline?: string; about?: string; location?: string; preferredLocations?: string[]; skills?: string[]; skillLevels?: { skill: string; level: string }[]; education?: string[]; experience?: string[]; projects?: { name: string; description?: string; url?: string }[]; certifications?: string[]; languages?: string[]; employmentStatus?: string; yearsExperience?: number; jobPreferences?: { opportunityTypes: ("JOB" | "INTERNSHIP")[]; workModes: ("remote" | "hybrid" | "onsite")[]; locations: string[]; skills: string[]; active: boolean }; availability?: { noticePeriodDays?: number; availableFrom?: string }; expectedCompensation?: { currency: string; minimum?: number; maximum?: number; period: "annual" | "monthly" | "hourly" | "stipend" }; recruiterDiscovery?: boolean; visibility?: "private" | "connections" | "public" }
export interface JobCompanyProfile { displayName: string; description?: string; website?: string; industry?: string; sizeRange?: string; headquarters?: string; operatingLocations?: string[]; companyType?: string; public?: boolean }
export interface JobListingInput { title: string; description: string; responsibilities: string[]; qualifications: string[]; preferredQualifications: string[]; skills: string[]; employmentType: string; opportunityType: "JOB" | "INTERNSHIP"; experienceMinimum: number; experienceMaximum: number; educationRequirements: string[]; location: string; locations: string[]; workMode: "remote" | "hybrid" | "onsite"; openings: number; compensation?: { currency: string; minimum?: number; maximum?: number; period: "annual" | "monthly" | "hourly" | "stipend" }; benefits: string[]; applicationDeadline?: string; startDate?: string; applicationInstructions: string; applicationQuestions: { id: string; prompt: string; required: boolean; type: "text" | "boolean" }[] }
export interface JobListing extends JobListingInput { _id: string; status: string; createdAt: string; updatedAt: string; company?: { name: string; description?: string; industry?: string; website?: string; headquarters?: string } }
export interface JobSearchFilters { q?: string; type?: "JOB" | "INTERNSHIP"; location?: string; workMode?: "remote" | "hybrid" | "onsite"; employmentType?: string; skill?: string; company?: string; experienceMaximum?: number; salaryMinimum?: number; postedWithinDays?: number; education?: string; sort?: "newest" | "deadline"; cursor?: string; limit?: number }
export interface JobSearchResult { items: JobListing[]; count: number; hasMore: boolean; nextCursor: string | null }
export interface JobApplication { _id: string; listingId: string; organizationId: string; candidateId?: string; coverLetter: string; answers: { questionId: string; answer: string }[]; status: string; version: number; submittedAt: string; createdAt: string; listing?: { title: string; opportunityType: string; location: string; workMode: string; companyName?: string }; candidate?: { id: string; displayName: string; headline?: string; skills?: string[]; location?: string; experience?: string[] } }
export interface JobApplicationNote { _id: string; authorId: string; body: string; createdAt: string }
export interface JobInterview { _id: string; applicationId: string; title: string; type: "online" | "phone" | "in_person"; startsAt: string; durationMinutes: number; timezone: string; location?: string; meetingDetails?: string; candidateInstructions?: string; internalFeedback?: string; candidateFeedback?: string; interviewerIds?: string[]; status: "SCHEDULED" | "CANCELLED" | "COMPLETED" }

export interface AssessmentInput { title: string; description: string; instructions: string; type: "practice_quiz" | "graded_quiz" | "timed_exam" | "assignment"; passingPercentage: number; durationMinutes: number | null; attemptLimit: number; availableFrom: string | null; availableUntil: string | null; randomizeQuestions: boolean; allowAnswerReview: boolean; resultVisibility: "immediate" | "after_grading" | "instructor_only" }
export interface QuestionInput { type: "single_choice" | "multiple_select" | "true_false" | "short_answer" | "long_answer" | "fill_blank"; text: string; explanation: string; marks: number; required: boolean; options: { id: string; text: string }[]; correctAnswers: string[]; autoGrade: boolean; caseSensitive: boolean }
export interface AssessmentSummary { id: string; title: string; description: string; instructions: string; type: AssessmentInput["type"]; status: "draft" | "published" | "archived"; totalMarks: number; passingPercentage: number; durationMinutes: number | null; attemptLimit: number; availableFrom?: string | null; availableUntil?: string | null; randomizeQuestions?: boolean; attemptCount?: number; attemptsRemaining?: number; activeAttemptId?: string | null; currentlyAvailable?: boolean; allowAnswerReview: boolean; resultVisibility: AssessmentInput["resultVisibility"] }
export interface AssessmentQuestion { id: string; type: QuestionInput["type"]; text: string; explanation: string; marks: number; position: number; required: boolean; options: QuestionInput["options"]; correctAnswers?: string[]; autoGrade: boolean }
export interface AssessmentAttempt { id: string; attemptNumber: number; state: string; startedAt: string; expiresAt: string | null; submittedAt: string | null; marksAwarded?: number | null; percentage?: number | null; passed?: boolean | null; feedback?: string; gradingStatus: string; student?: { id: string; displayName: string; email: string } }
export interface AssignmentAttachment { id: string; format: string; mimeType: string; sizeBytes: number; createdAt: string; intent: { fileName: string } }
export interface AssessmentAttemptView { assessment: AssessmentSummary; attempt: AssessmentAttempt; attachments?: AssignmentAttachment[]; questions: (AssessmentQuestion & { answer: string | string[] | null; markedForReview: boolean; marksAwarded?: number | null; feedback?: string })[]; canReview: boolean }
export interface CertificateRecord { certificateId: string; status: "ISSUED" | "REVOKED" | "EXPIRED"; studentDisplayName: string; courseTitle: string; organizationName: string; issuerDisplayName: string; issuedAt: string; completedAt: string; expiresAt: string | null; revokedAt: string | null; verificationCode?: string }
export interface CertificateVerification { valid: boolean; status: "INVALID" | "ISSUED" | "REVOKED" | "EXPIRED"; certificate?: Omit<CertificateRecord, "verificationCode"> }
export interface CourseCompletionStatus { status: "in_progress" | "pending_approval" | "completed"; eligible: boolean; eligibleAt: string | null; completedAt: string | null; policy: unknown; details: unknown }
export interface CompletionPolicy { requiredLessonPercentage: number; requiredSectionIds: string[]; requiredAssessmentIds: string[]; minimumAssessmentPercentage: number; instructorApprovalRequired: boolean; certificateIssuance: "automatic" | "instructor"; certificateExpiryDays: number | null }
export interface AssessmentSubmission extends AssessmentAttemptView { student: { displayName: string; email: string } }

export async function uploadMediaWithProgress(input: { uploadUrl: string; file: File; contentType: string; onProgress: (percent: number) => void }): Promise<{ data: { asset: { id: string; format: string; sizeBytes: number; state: string } } }> {
  const csrfResponse = await fetch(`${apiBaseUrl}/auth/csrf`, { credentials: "include" });
  if (!csrfResponse.ok) throw new Error("The upload session could not be verified. Sign in again and retry.");
  const csrfPayload = await csrfResponse.json() as { data?: { csrfToken?: string } };
  if (!csrfPayload.data?.csrfToken) throw new Error("The upload session could not be verified. Sign in again and retry.");
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest(); request.open("PUT", new URL(input.uploadUrl, apiBaseUrl).toString()); request.withCredentials = true;
    request.setRequestHeader("x-csrf-token", csrfPayload.data!.csrfToken!); request.setRequestHeader("content-type", input.contentType);
    request.upload.onprogress = (event) => { if (event.lengthComputable) input.onProgress(Math.min(99, Math.round(event.loaded * 100 / event.total))); };
    request.onerror = () => reject(new Error("The upload could not reach the media service. Retry when your connection is available."));
    request.onload = () => {
      if (request.status < 200 || request.status >= 300) {
        try { const response = JSON.parse(request.responseText) as { error?: { message?: string } }; reject(new Error(response.error?.message ?? "The media upload failed. Retry.")); }
        catch { reject(new Error("The media upload failed. Retry.")); }
        return;
      }
      try { resolve(JSON.parse(request.responseText) as { data: { asset: { id: string; format: string; sizeBytes: number; state: string } } }); input.onProgress(100); }
      catch { reject(new Error("The server could not verify this upload. Retry.")); }
    };
    request.send(input.file);
  });
}
