import { z } from "zod";
import { acceptInviteWithPasswordSchema, adminCreateOrganizationSchema, adminInviteSchema, adminOrganizationStatusSchema, adminUserStatusSchema, loginSchema, mfaReauthenticateSchema, onboardingDecisionSchema, onboardingSubmitSchema, recoveryInitiationSchema, recoveryResetSchema, registrationSchema, totpDisableSchema, totpVerifySchema, updateProfileSchema } from "../validators/auth.validators.js";
import { createOrganizationSchema, invitationSchema, acceptInvitationSchema, memberRolesSchema, memberQuerySchema, updateOrganizationSchema } from "../validators/organization.validators.js";
import { createCourseSchema, updateCourseSchema, createLessonSchema, lessonSchema, sectionSchema, updateSectionSchema, sectionOrderSchema, lessonMoveSchema, lessonOrderSchema, videoProgressSchema, discoveryQuerySchema, cursorQuerySchema, marketplaceQuerySchema } from "../validators/course.validators.js";
import { uploadGrantSchema } from "../validators/media.validators.js";
import { assessmentInputSchema, answerInputSchema, finalizeGradeSchema, gradeAnswerSchema, questionInputSchema, updateAssessmentSchema, updateQuestionSchema } from "../validators/assessment.validators.js";
import { certificateIssueSchema, certificateRevocationSchema, certificateSettingsSchema, completionPolicySchema } from "../validators/certificate.validators.js";
import { cartItemSchema, checkoutOrderSchema, checkoutVerifySchema, couponCreateSchema, couponQuoteSchema, couponStatusSchema, pendingOrderReservationReleaseSchema, refundRequestSchema } from "../validators/payment.validators.js";
import { commentSchema, communitySchema, connectionResponseSchema, conversationSchema, membershipResponseSchema, messageSchema, notificationPreferencesSchema, postSchema, profileSchema, reportSchema } from "../validators/community.validators.js";
import { applicationNoteSchema, applicationSchema, applicationStatusSchema, careerProfileSchema, companyProfileSchema, interviewSchema, interviewUpdateSchema, jobListingSchema, listingActionSchema, listingSearchSchema, moderationSchema } from "../modules/jobs/jobs.validators.js";
import { assignBatchMemberSchema, createBatchSchema } from "../validators/batch.validators.js";
import { supportReplySchema, supportTicketQuerySchema, supportTicketSchema, supportUpdateSchema } from "../validators/support.validators.js";
import { assignSubscriptionSchema, planSchema, subscriptionStatusSchema } from "../validators/subscription.validators.js";

type RouteDoc = {
  method: string;
  path: string;
  summary: string;
  tag: string;
  auth?: boolean;
  permission?: string;
  mfa?: string;
  body?: string;
  query?: string;
  success?: number;
  description?: string;
  mediaUpload?: boolean;
  rateLimit?: string;
  idempotency?: boolean;
  webhookSignature?: boolean;
  responseKind?: "health";
};

const routes: RouteDoc[] = [];
const add = (method: string, path: string, summary: string, tag: string, options: Omit<RouteDoc, "method" | "path" | "summary" | "tag"> = {}) => routes.push({ method, path, summary, tag, ...options });

// Authentication routes are mounted below /api/v1/auth.
add("post", "/auth/register", "Register an account", "Authentication", { auth: false, body: "Registration", success: 202, rateLimit: "3 requests per 60 minutes per source IP, shared through PostgreSQL." });
add("post", "/auth/login", "Create a session", "Authentication", { auth: false, body: "Login", success: 200, rateLimit: "10 requests per 15 minutes per source IP, shared through PostgreSQL.", description: "Email and password are sufficient when MFA is disabled. Enabled MFA accounts receive an MFA_REQUIRED challenge. Platform administrators must enable MFA before sign-in; organization administrators can sign in to configure MFA, while privileged organization actions remain MFA-gated. MFA code and recovery code are mutually exclusive." });
add("post", "/auth/recovery", "Request account recovery", "Authentication", { auth: false, body: "RecoveryRequest", success: 202, rateLimit: "3 requests per 60 minutes per source IP, shared through PostgreSQL.", description: "Always returns a generic 202 response to prevent account enumeration; sends a reset link via Resend when configured." });
add("post", "/auth/recovery/confirm", "Reset password using a recovery token", "Authentication", { auth: false, body: "RecoveryConfirm", success: 200, rateLimit: "3 requests per 60 minutes per source IP, shared through PostgreSQL." });
add("get", "/auth/csrf", "Get the current CSRF token", "Authentication", { success: 200 });
add("get", "/auth/me", "Get the current user", "Authentication", { success: 200 });
add("patch", "/auth/me", "Update current user display name", "Authentication", { body: "UpdateProfile", success: 200 });
add("post", "/auth/logout", "Revoke the current session", "Authentication", { success: 204 });
add("post", "/auth/session/rotate", "Rotate the current session", "Authentication", { success: 204 });
add("get", "/auth/mfa/totp", "Get TOTP status", "Authentication", { success: 200 });
add("post", "/auth/mfa/totp/setup", "Begin TOTP setup", "Authentication", { success: 200, rateLimit: "5 requests per 15 minutes per client.", mfa: "Recent MFA reauthentication may be required." });
add("post", "/auth/mfa/reauthenticate", "Refresh recent MFA verification for the current session", "Authentication", { body: "MfaReauthentication", success: 200, rateLimit: "5 requests per 15 minutes per client.", description: "Requires a valid current TOTP code or unused recovery code. The session verification timestamp is refreshed only after successful factor verification." });
add("post", "/auth/mfa/totp/confirm", "Confirm TOTP setup", "Authentication", { body: "TotpVerify", success: 200, rateLimit: "5 requests per 15 minutes per client." });
add("post", "/auth/mfa/totp/disable", "Disable optional TOTP", "Authentication", { body: "TotpDisable", success: 200, rateLimit: "5 requests per 15 minutes per client.", description: "Requires the current password and one valid TOTP or unused recovery code. Revokes all active sessions. Privileged accounts cannot disable MFA." });
add("get", "/auth/invitations/preview", "Preview an organization invitation", "Authentication", { auth: false, success: 200, rateLimit: "15 requests per 15 minutes per source IP, in this process." });
add("post", "/auth/invitations/accept", "Accept an invitation and set password", "Authentication", { auth: false, body: "AcceptInviteWithPassword", success: 200, rateLimit: "15 requests per 15 minutes per source IP, in this process." });

// Platform Admin user, organization, invitation, and audit management routes.
add("get", "/admin/overview", "Get platform admin overview metrics", "Organizations", { permission: "users.manage" });
add("get", "/admin/users", "List platform users", "Organizations", { permission: "users.manage" });
add("patch", "/admin/users/{userId}/status", "Suspend or reactivate a user", "Organizations", { permission: "users.manage", mfa: "Requires recent privileged MFA.", body: "AdminUserStatus" });
add("get", "/admin/organizations", "List organizations", "Organizations", { permission: "users.manage" });
add("get", "/admin/organizations/{organizationId}", "Inspect an organization and its membership", "Organizations", { permission: "users.manage" });
add("patch", "/admin/organizations/{organizationId}/status", "Suspend or reactivate an organization", "Organizations", { permission: "users.manage", mfa: "Requires recent privileged MFA.", body: "AdminOrganizationStatus" });
add("post", "/admin/organizations", "Create organization and optionally invite initial admin", "Organizations", { permission: "users.manage", mfa: "Requires recent privileged MFA.", body: "AdminCreateOrganization", success: 201 });
add("get", "/admin/invitations", "List organization invitations", "Organizations", { permission: "users.manage" });
add("post", "/admin/invitations", "Create an organization invitation", "Organizations", { permission: "users.manage", mfa: "Requires recent privileged MFA.", body: "AdminInvite", success: 201 });
add("delete", "/admin/invitations/{invitationId}", "Revoke a pending invitation", "Organizations", { permission: "users.manage", mfa: "Requires recent privileged MFA." });
add("get", "/admin/audit-logs", "List recent audit events", "Organizations", { permission: "users.manage" });
add("get", "/admin/courses", "List platform courses", "Organizations", { permission: "users.manage" });
add("get", "/admin/commerce", "Get platform commerce summary", "Organizations", { permission: "users.manage" });
add("get", "/admin/plans", "List subscription plans", "Subscriptions", { permission: "users.manage" });
add("post", "/admin/plans", "Create a subscription plan", "Subscriptions", { permission: "users.manage", mfa: "Requires recent privileged MFA.", body: "SubscriptionPlan", success: 201 });
add("patch", "/admin/plans/{planId}", "Update a subscription plan", "Subscriptions", { permission: "users.manage", mfa: "Requires recent privileged MFA.", body: "SubscriptionPlan" });
add("get", "/admin/subscriptions", "List organization subscriptions", "Subscriptions", { permission: "users.manage" });
add("post", "/admin/subscriptions", "Assign a plan to an organization", "Subscriptions", { permission: "users.manage", mfa: "Requires recent privileged MFA.", body: "AssignSubscription", success: 201 });
add("patch", "/admin/subscriptions/{subscriptionId}/status", "Change an organization subscription status", "Subscriptions", { permission: "users.manage", mfa: "Requires recent privileged MFA.", body: "SubscriptionStatus" });
add("get", "/organizations/{organizationId}/subscription", "Read organization plan and entitlement usage", "Subscriptions", { permission: "organization.read" });

add("get", "/support/tickets", "Search and paginate support tickets visible to the current user", "Support", { query: "SupportTicketQuery" });
add("post", "/support/tickets", "Create a support ticket", "Support", { body: "SupportTicket", success: 201 });
add("get", "/support/tickets/{ticketId}", "Read a support ticket conversation", "Support");
add("post", "/support/tickets/{ticketId}/replies", "Reply to a support ticket", "Support", { body: "SupportReply", success: 201 });
add("patch", "/support/tickets/{ticketId}", "Update support status, priority, or assignment", "Support", { permission: "users.manage", mfa: "Requires recent privileged MFA.", body: "SupportTicketUpdate" });

// Organization and membership routes are session-authenticated. Tenant permission checks are server-side.
add("get", "/onboarding/requests", "List my onboarding requests", "Organizations");
add("post", "/onboarding/requests", "Submit an onboarding request", "Organizations", { body: "OnboardingSubmit", success: 201 });
add("get", "/admin/onboarding/requests", "List pending onboarding requests", "Organizations", { permission: "onboarding.review" });
add("patch", "/admin/onboarding/requests/{requestId}", "Review an onboarding request", "Organizations", { permission: "onboarding.review", mfa: "Requires recent privileged MFA.", body: "OnboardingDecision" });
add("get", "/users/me/organizations", "List my organizations", "Organizations");
add("post", "/organizations", "Create an organization", "Organizations", { body: "CreateOrganization", success: 201, mfa: "Requires recent privileged MFA." });
add("post", "/organization-invitations/accept", "Accept an organization invitation", "Organizations", { body: "AcceptInvitation", success: 201, description: "Requires an authenticated account whose normalized email matches the invitation." });
add("get", "/organizations/{organizationId}", "Get an organization", "Organizations", { permission: "organization.read" });
add("patch", "/organizations/{organizationId}", "Update an organization", "Organizations", { permission: "organization.manage", body: "UpdateOrganization" });
add("post", "/organizations/{organizationId}/invitations", "Invite a member", "Organizations", { permission: "member.invite", body: "CreateInvitation", success: 201 });
add("get", "/organizations/{organizationId}/invitations", "List organization invitations", "Organizations", { permission: "member.invite" });
add("delete", "/organizations/{organizationId}/invitations/{invitationId}", "Revoke a pending organization invitation", "Organizations", { permission: "member.invite" });
add("get", "/organizations/{organizationId}/members", "List organization members", "Organizations", { permission: "organization.members.read", query: "MemberQuery", description: "Cursor pagination ordered by membership ID. Response data contains items, nextCursor, and hasMore." });
add("patch", "/organizations/{organizationId}/members/{userId}", "Change member roles", "Organizations", { permission: "member.manage", body: "MemberRoles" });
add("delete", "/organizations/{organizationId}/members/{userId}", "Remove a member", "Organizations", { permission: "member.manage", success: 204 });
add("get", "/organizations/{organizationId}/batches", "List organization batches and assigned courses and members", "Organizations", { permission: "batch.read" });
  add("get", "/batches/mine", "List the authenticated user's batches, assigned courses, and permitted roster", "Courses");
add("post", "/organizations/{organizationId}/batches", "Create an organization batch", "Organizations", { permission: "batch.manage", body: "CreateBatch", success: 201 });
add("put", "/organizations/{organizationId}/batches/{batchId}/courses/{courseId}", "Assign an organization course to a batch", "Organizations", { permission: "batch.manage", success: 201 });
add("delete", "/organizations/{organizationId}/batches/{batchId}/courses/{courseId}", "Remove a course from a batch", "Organizations", { permission: "batch.manage" });
add("put", "/organizations/{organizationId}/batches/{batchId}/members/{userId}", "Assign an organization student or instructor to a batch", "Organizations", { permission: "batch.manage", body: "BatchMemberRole", success: 201 });
add("delete", "/organizations/{organizationId}/batches/{batchId}/members/{userId}", "Remove a member from a batch", "Organizations", { permission: "batch.manage" });

// Course, curriculum, enrollment, progress, and media routes use the authenticated router.
add("post", "/organizations/{organizationId}/courses", "Create a course", "Courses", { permission: "course.create", body: "CreateCourse", success: 201 });
add("get", "/instructor/courses", "List managed courses", "Courses", { query: "CursorQuery", description: "Cursor pagination. Response data contains items, nextCursor, and hasMore. Results are limited to courses the authenticated instructor or organization manager may manage." });
add("get", "/instructor/courses/{courseId}", "Get a managed course", "Courses");
add("patch", "/instructor/courses/{courseId}", "Update a course", "Courses", { body: "UpdateCourse", description: "Requires at least one supplied course field." });
add("post", "/instructor/courses/{courseId}/publish", "Publish a course", "Courses");
add("post", "/instructor/courses/{courseId}/archive", "Archive a course", "Courses");
add("get", "/instructor/courses/{courseId}/lessons", "List course lessons for authoring", "Curriculum");
add("post", "/instructor/courses/{courseId}/lessons/{lessonId}/media-upload-grants", "Create a lesson media upload intent", "Media", { body: "UploadGrant", success: 201, description: "The API checks course and lesson authorization, MIME/extension pairing, and per-purpose size limits (100,000,000 bytes for video; 10,000,000 for documents and resources) before accepting the streamed upload lifecycle." });
add("put", "/instructor/courses/{courseId}/lessons/{lessonId}/media-upload-intents/{intentId}/content", "Upload and verify lesson media", "Media", { success: 201, mediaUpload: true, description: "Requires Content-Length and the matching content type. The server verifies provider metadata before attaching the private asset." });
add("delete", "/instructor/courses/{courseId}/lessons/{lessonId}/media-assets/{assetId}", "Delete a lesson media asset", "Media", { success: 204 });
add("post", "/instructor/courses/{courseId}/sections", "Create a curriculum section", "Curriculum", { body: "Section", success: 201 });
add("patch", "/instructor/courses/{courseId}/sections/{sectionId}", "Update a curriculum section", "Curriculum", { body: "UpdateSection", description: "Requires at least one supplied section field." });
add("delete", "/instructor/courses/{courseId}/sections/{sectionId}", "Delete a curriculum section", "Curriculum", { success: 204 });
add("put", "/instructor/courses/{courseId}/sections/order", "Reorder curriculum sections", "Curriculum", { body: "SectionOrder" });
add("post", "/instructor/courses/{courseId}/lessons", "Create a lesson", "Curriculum", { body: "CreateLesson", success: 201, description: "Runtime refinements ensure contentData matches contentType, text lessons contain text, external URLs are HTTPS, and server-owned private assets cannot be attached by clients." });
add("put", "/instructor/courses/{courseId}/lessons/{lessonId}/move", "Move a lesson", "Curriculum", { body: "LessonMove" });
add("put", "/instructor/courses/{courseId}/lessons/order", "Reorder lessons", "Curriculum", { body: "LessonOrder" });
add("patch", "/instructor/courses/{courseId}/lessons/{lessonId}", "Update a lesson", "Curriculum", { body: "Lesson", description: "Runtime refinements ensure contentData matches contentType, text lessons contain text, external URLs are HTTPS, and server-owned private assets cannot be attached by clients." });
add("delete", "/instructor/courses/{courseId}/lessons/{lessonId}", "Delete a lesson", "Curriculum", { success: 204 });
add("get", "/courses", "Discover published marketplace courses", "Marketplace", { auth: false, query: "MarketplaceQuery", description: "Returns only published courses in active, marketplace-visible organizations. Supports text, category, subcategory, difficulty, language, instructor, price, sort, and page filters; curriculum content and tenant identifiers are not exposed." });
add("get", "/courses/{courseId}", "Get a public published course", "Marketplace", { auth: false, description: "Returns a safe course summary and published curriculum outline. Lesson content remains protected; an authenticated learner's enrollment status is included when present." });
add("post", "/courses/{courseId}/enrollments", "Enroll in a free course", "Learning", { success: 201, description: "Only free courses can use this endpoint. Paid course enrollment is fulfilled after verified provider payment." });
add("get", "/users/me/enrollments", "List my enrollments", "Learning");
add("get", "/users/me/student-overview", "Get student dashboard overview, recent lessons, upcoming assessments, and grades", "Learning");
add("get", "/users/me/assignments", "List assignments from my enrolled courses", "Learning");
add("post", "/courses/{courseId}/assignment-attempts/{attemptId}/attachment-grants", "Create an assignment attachment upload grant", "Media");
add("put", "/courses/{courseId}/assignment-attempts/{attemptId}/upload-intents/{intentId}/content", "Upload an assignment attachment", "Media");
add("get", "/assignment-attachments/{assetId}/access", "Get authorized assignment attachment access", "Media");
add("delete", "/assignment-attachments/{assetId}", "Remove an unsubmitted assignment attachment", "Media");
add("get", "/users/me/enrollments/{enrollmentId}", "Get an enrollment", "Learning");
add("get", "/courses/{courseId}/lessons/{lessonId}", "Access an enrolled lesson", "Learning");
add("get", "/courses/{courseId}/lessons/{lessonId}/media-assets/{assetId}/access", "Get protected media access", "Media", { description: "Returns a short-lived provider grant only after enrollment and asset authorization. The response is private and non-cacheable. Private delivery is fail-closed until Cloudinary account verification." });
add("put", "/courses/{courseId}/lessons/{lessonId}/video-progress", "Record video progress", "Learning", { body: "VideoProgress" });
add("put", "/courses/{courseId}/lessons/{lessonId}/progress", "Complete a lesson", "Learning");

add("get", "/cart", "Read my cart", "Payments");
add("post", "/cart/items", "Add a course to my cart", "Payments", { body: "CartItem", success: 201 });
add("delete", "/cart/items/{courseId}", "Remove a course from my cart", "Payments");
add("post", "/cart/coupon-quote", "Quote a cart coupon", "Payments", { body: "CouponQuote" });
add("post", "/checkout/orders", "Create an idempotent checkout order", "Payments", { body: "CheckoutOrder", success: 201, idempotency: true, rateLimit: "10 requests per minute per source IP, in this process.", description: "The server recalculates course prices and discounts. Paid checkout returns a Razorpay test order; free cart checkout enrolls without creating a payment transaction. Requires Idempotency-Key." });
add("post", "/checkout/verify", "Verify a captured checkout payment", "Payments", { body: "CheckoutVerify", rateLimit: "20 requests per minute per source IP, in this process.", description: "The server verifies the checkout signature and fetches the provider payment before fulfilling the order." });
add("post", "/payments/webhooks/razorpay", "Receive a Razorpay webhook", "Payments", { auth: false, webhookSignature: true, description: "Requires the provider HMAC signature over the exact raw request body. Event IDs are idempotent and failed processing can be retried." });
add("get", "/purchases", "List my purchase history", "Payments");
add("get", "/purchases/{orderNumber}/receipt.pdf", "Download my purchase receipt PDF", "Payments", { description: "Returns a private, no-store receipt PDF for the authenticated purchaser. The document is an order receipt, not a tax invoice." });
add("get", "/purchases/{orderNumber}", "Get my purchase details", "Payments");
add("post", "/purchases/{orderId}/refunds", "Request a course purchase refund", "Payments", { body: "RefundRequest", success: 201 });
add("get", "/instructor/courses/{courseId}/revenue", "Read course revenue totals", "Payments", { permission: "course.manage", description: "Returns aggregate instructor revenue totals without buyer identities or payment details." });
add("get", "/admin/payments", "List payments for platform administration", "Payments", { permission: "payments.read" });
add("get", "/admin/refunds", "Review refund requests", "Payments", { permission: "payments.manage" });
add("get", "/admin/coupons", "List platform coupons", "Payments", { permission: "payments.manage" });
add("post", "/admin/coupons", "Create a platform coupon", "Payments", { permission: "payments.manage", body: "CouponCreate", success: 201 });
add("patch", "/admin/coupons/{couponId}", "Activate or deactivate a coupon", "Payments", { permission: "payments.manage", body: "CouponStatus" });
add("post", "/admin/refunds/{refundId}/process", "Initiate a provider refund", "Payments", { permission: "payments.manage", description: "Marks the request pending provider settlement; success is recorded only from a verified provider webhook." });
add("post", "/admin/refunds/{refundId}/reject", "Reject a refund request", "Payments", { permission: "payments.manage", body: "RefundRequest" });
add("post", "/admin/orders/{orderId}/release-reservation", "Release a confirmed terminal payment reservation", "Payments", { permission: "payments.manage", mfa: "Recent MFA required for this sensitive action.", body: "PendingOrderReservationRelease", description: "Requires an operator to confirm terminal provider status out of band and submit an evidence reference. A payment.failed event alone does not release the reservation." });

add("get", "/courses/{courseId}/completion", "Get course completion status", "Certificates");
add("get", "/certificates/me", "List my certificates", "Certificates");
add("get", "/certificates/{certificateId}/pdf", "Download a certificate PDF", "Certificates");
add("get", "/certificates/verify/{code}", "Verify a certificate", "Certificates", { auth: false, rateLimit: "30 requests per hour per source IP, in this process." });
add("get", "/instructor/courses/{courseId}/completion-policy", "Read course completion policy", "Certificates", { permission: "course.manage" });
add("put", "/instructor/courses/{courseId}/completion-policy", "Update course completion policy", "Certificates", { permission: "course.manage", body: "CompletionPolicy" });
add("get", "/instructor/courses/{courseId}/certificates", "List course certificates", "Certificates", { permission: "course.manage" });
add("get", "/instructor/courses/{courseId}/completions/eligible", "List eligible completions awaiting certificate issuance", "Certificates", { permission: "course.manage" });
add("post", "/instructor/courses/{courseId}/certificates/issue", "Issue an eligible certificate", "Certificates", { permission: "course.manage", body: "CertificateIssue", success: 201 });
add("post", "/instructor/courses/{courseId}/completions/{studentId}/approve", "Approve course completion", "Certificates", { permission: "course.manage" });
add("post", "/instructor/courses/{courseId}/certificates/{certificateId}/revoke", "Revoke a course certificate", "Certificates", { permission: "course.manage", body: "CertificateRevocation" });
add("get", "/organizations/{organizationId}/certificates", "List organization certificates", "Certificates", { permission: "organization.certificates.read" });
add("get", "/organizations/{organizationId}/certificate-history", "List certificate audit history", "Certificates", { permission: "organization.certificates.read" });
add("put", "/organizations/{organizationId}/certificate-settings", "Update certificate issuer display", "Certificates", { permission: "organization.manage", body: "CertificateSettings" });

add("get", "/social/profile", "Read my professional profile", "Community");
add("put", "/social/profile", "Update my professional profile", "Community", { body: "SocialProfile" });
add("get", "/social/profile/{userId}", "Read a privacy-filtered profile", "Community");
add("get", "/social/profiles/{userId}", "Read a privacy-filtered profile", "Community");
add("get", "/social/people", "Search platform members", "Community");
add("post", "/social/users/{userId}/follow", "Follow a member", "Community", { success: 201, rateLimit: "20 requests per minute per source IP, in this process." });
add("delete", "/social/users/{userId}/follow", "Unfollow a member", "Community", { success: 204 });
add("post", "/social/users/{userId}/connections", "Request a connection", "Community", { success: 201, rateLimit: "20 requests per minute per source IP, in this process." });
add("get", "/social/connection-requests", "List incoming connection requests", "Community"); add("get", "/social/connections", "List my outgoing requests and accepted connections", "Community"); add("post", "/social/connection-requests/{requestId}/respond", "Respond to a connection request", "Community", { body: "ConnectionResponse" }); add("delete", "/social/connection-requests/{requestId}", "Cancel or remove a connection", "Community", { success: 204 });
add("post", "/social/users/{userId}/block", "Block a member", "Community"); add("delete", "/social/users/{userId}/block", "Unblock a member", "Community", { success: 204 });
add("get", "/social/feed", "Read the chronological community feed", "Community"); add("post", "/social/posts", "Publish a post", "Community", { body: "SocialPost", success: 201, rateLimit: "20 requests per minute per source IP, in this process." });
add("patch", "/social/posts/{postId}", "Edit my post", "Community", { body: "SocialPost" }); add("delete", "/social/posts/{postId}", "Remove my post", "Community", { success: 204 });
add("get", "/social/posts/{postId}/comments", "List post comments", "Community"); add("post", "/social/posts/{postId}/comments", "Comment on a post", "Community", { body: "SocialComment", success: 201 }); add("patch", "/social/comments/{commentId}", "Edit my comment", "Community", { body: "SocialComment" }); add("delete", "/social/comments/{commentId}", "Remove my comment", "Community", { success: 204 });
add("get", "/communities", "List visible communities", "Community"); add("post", "/communities", "Create a community", "Community", { body: "CommunityCreate", success: 201 }); add("post", "/communities/{communityId}/membership", "Request or activate community membership", "Community", { success: 201 }); add("get", "/communities/{communityId}/members", "List active community members", "Community"); add("get", "/communities/{communityId}/membership-requests", "List pending membership requests for owners and moderators", "Community"); add("post", "/communities/{communityId}/membership-requests/{userId}/respond", "Approve or reject a membership request", "Community", { body: "MembershipResponse" }); add("delete", "/communities/{communityId}/members/{userId}", "Remove a community member", "Community", { success: 204 });
add("get", "/conversations", "List my conversations", "Messaging"); add("post", "/conversations", "Create a conversation", "Messaging", { body: "ConversationCreate", success: 201 });
add("get", "/conversations/{conversationId}/messages", "List messages in a conversation", "Messaging"); add("post", "/conversations/{conversationId}/messages", "Send a persistent message", "Messaging", { body: "SocialMessage", success: 201, rateLimit: "60 requests per minute per source IP, in this process." }); add("post", "/conversations/{conversationId}/read", "Mark conversation as read", "Messaging"); add("patch", "/messages/{messageId}", "Edit my message within 15 minutes", "Messaging", { body: "SocialMessage" }); add("delete", "/messages/{messageId}", "Delete my message", "Messaging", { success: 204 });
add("get", "/notifications", "List my notifications", "Community"); add("post", "/notifications/{notificationId}/read", "Mark a notification as read", "Community"); add("post", "/notifications/read-all", "Mark all my notifications as read", "Community"); add("get", "/notifications/preferences", "Read my notification preferences", "Community"); add("put", "/notifications/preferences", "Update my notification preferences", "Community", { body: "NotificationPreferences" }); add("post", "/social/reports", "Report social content or a member", "Moderation", { body: "SocialReport", success: 201, rateLimit: "5 requests per minute per source IP, in this process." });

add("get", "/career/profile", "Read my career profile", "Jobs"); add("put", "/career/profile", "Update my career profile", "Jobs", { body: "CareerProfile" });
add("get", "/jobs", "Search published jobs and internships", "Jobs", { auth: false, query: "JobSearch" }); add("get", "/jobs/{jobId}", "Read a published job listing", "Jobs", { auth: false }); add("get", "/jobs/saved", "List saved jobs", "Jobs"); add("post", "/jobs/{jobId}/save", "Save a job listing", "Jobs", { success: 201 }); add("delete", "/jobs/{jobId}/save", "Unsave a job listing", "Jobs", { success: 204 }); add("post", "/jobs/{jobId}/applications", "Apply to an open listing", "Jobs", { body: "JobApplication", success: 201, rateLimit: "10 applications per minute per source IP, in this process." });
add("get", "/applications/me", "List my applications", "Jobs"); add("post", "/applications/{applicationId}/withdraw", "Withdraw an eligible application", "Jobs"); add("get", "/applications/{applicationId}/events", "Read candidate-visible application history", "Jobs"); add("get", "/applications/{applicationId}/interviews", "List candidate-visible interviews", "Jobs");
add("get", "/organizations/{organizationId}/recruitment/company", "Read company recruitment profile", "Jobs", { permission: "jobs.read" }); add("put", "/organizations/{organizationId}/recruitment/company", "Update company recruitment profile", "Jobs", { permission: "company.profile.manage", body: "JobCompanyProfile" });
add("get", "/organizations/{organizationId}/recruitment/jobs", "List organization job listings", "Jobs", { permission: "jobs.read" }); add("post", "/organizations/{organizationId}/recruitment/jobs", "Create a draft job listing", "Jobs", { permission: "jobs.manage", body: "JobListing", success: 201 }); add("patch", "/organizations/{organizationId}/recruitment/jobs/{jobId}", "Update an editable job listing", "Jobs", { permission: "jobs.manage", body: "JobListing" }); add("post", "/organizations/{organizationId}/recruitment/jobs/{jobId}/duplicate", "Duplicate a listing into a new draft", "Jobs", { permission: "jobs.manage", success: 201 }); add("post", "/organizations/{organizationId}/recruitment/jobs/{jobId}/actions", "Change listing lifecycle state", "Jobs", { permission: "jobs.manage", body: "JobListingAction" }); add("delete", "/organizations/{organizationId}/recruitment/jobs/{jobId}", "Delete a draft listing", "Jobs", { permission: "jobs.manage", success: 204 });
add("get", "/organizations/{organizationId}/recruitment/jobs/{jobId}/applications", "List applications for an organization listing", "Jobs", { permission: "applications.read" }); add("patch", "/organizations/{organizationId}/recruitment/applications/{applicationId}/status", "Advance an application through the hiring pipeline", "Jobs", { permission: "applications.manage", body: "ApplicationStatus" }); add("get", "/organizations/{organizationId}/recruitment/applications/{applicationId}/notes", "Read private recruiter notes", "Jobs", { permission: "applications.read" }); add("post", "/organizations/{organizationId}/recruitment/applications/{applicationId}/notes", "Add a private recruiter note", "Jobs", { permission: "applications.manage", body: "ApplicationNote", success: 201 });
add("get", "/organizations/{organizationId}/recruitment/interviews", "List organization interviews", "Jobs", { permission: "interviews.manage" }); add("post", "/organizations/{organizationId}/recruitment/applications/{applicationId}/interviews", "Schedule an interview", "Jobs", { permission: "interviews.manage", body: "JobInterview", success: 201 }); add("patch", "/organizations/{organizationId}/recruitment/interviews/{interviewId}", "Reschedule or update an interview", "Jobs", { permission: "interviews.manage", body: "JobInterviewUpdate" });
add("get", "/admin/jobs/pending", "List listings awaiting platform moderation", "Jobs moderation", { permission: "jobs.listing.moderate" }); add("post", "/admin/jobs/{jobId}/moderation", "Approve or reject a listing", "Jobs moderation", { permission: "jobs.listing.moderate", body: "JobModeration" });

// Institute placement management routes (organization-scoped).
add("get", "/organizations/{organizationId}/placement/overview", "Get institute placement overview", "Jobs", { permission: "placement.read" });
add("get", "/organizations/{organizationId}/placement/companies", "List and search institute partner companies", "Jobs", { permission: "placement.read" });
add("post", "/organizations/{organizationId}/placement/companies", "Create an institute-owned partner company profile", "Jobs", { permission: "placement.manage", success: 201 });
add("patch", "/organizations/{organizationId}/placement/companies/{linkId}", "Update institute partner company details", "Jobs", { permission: "placement.manage" });
add("get", "/organizations/{organizationId}/placement/vacancies", "List institute placement vacancies", "Jobs", { permission: "placement.read" });
add("post", "/organizations/{organizationId}/placement/vacancies", "Create an institute placement vacancy", "Jobs", { permission: "placement.manage", success: 201 });
add("post", "/organizations/{organizationId}/placement/vacancies/{listingId}/{action}", "Publish, close, or archive a placement vacancy", "Jobs", { permission: "placement.manage" });
add("get", "/organizations/{organizationId}/placement/drives", "List institute placement drives", "Jobs", { permission: "placement.read" });
add("post", "/organizations/{organizationId}/placement/drives", "Create an institute placement drive", "Jobs", { permission: "placement.manage", success: 201 });
add("patch", "/organizations/{organizationId}/placement/drives/{driveId}/status", "Update placement drive status", "Jobs", { permission: "placement.manage" });
add("get", "/organizations/{organizationId}/placement/students", "List institute students and academic profiles", "Jobs", { permission: "placement.applications.read" });
add("get", "/organizations/{organizationId}/placement/applications", "List placement applications", "Jobs", { permission: "placement.applications.read" });
add("patch", "/organizations/{organizationId}/placement/applications/{applicationId}/status", "Update placement application status", "Jobs", { permission: "placement.applications.manage", body: "ApplicationStatus" });
add("put", "/organizations/{organizationId}/placement/applications/{applicationId}/outcome", "Record placement outcome and package", "Jobs", { permission: "placement.applications.manage" });
add("get", "/organizations/{organizationId}/placement/interviews", "List placement interviews", "Jobs", { permission: "placement.interviews.manage" });
add("post", "/organizations/{organizationId}/placement/applications/{applicationId}/interviews", "Schedule a placement interview", "Jobs", { permission: "placement.interviews.manage", body: "JobInterview", success: 201 });
add("patch", "/organizations/{organizationId}/placement/interviews/{interviewId}", "Update a placement interview", "Jobs", { permission: "placement.interviews.manage", body: "JobInterviewUpdate" });
add("get", "/organizations/{organizationId}/placement/report", "Get institute placement report", "Jobs", { permission: "placement.reports.read" });
add("get", "/organizations/{organizationId}/placement/opportunities", "List published institute placement opportunities for a student", "Jobs");
add("get", "/organizations/{organizationId}/placement/applications/me", "List student placement applications", "Jobs");
add("put", "/organizations/{organizationId}/placement/profile", "Save student academic placement profile", "Jobs");

// Assessment routes are scoped to organization courses and enrolled learners.
add("get", "/instructor/courses/{courseId}/assessments", "List course assessments", "Assessments", { permission: "course.manage" });
add("post", "/instructor/courses/{courseId}/assessments", "Create an assessment draft", "Assessments", { permission: "course.manage", body: "AssessmentInput", success: 201 });
add("get", "/instructor/courses/{courseId}/assessments/{assessmentId}/questions", "List assessment questions and answer keys", "Assessments", { permission: "course.manage", description: "Instructor only. Correct answers are never returned by learner routes." });
add("post", "/instructor/courses/{courseId}/assessments/{assessmentId}/questions", "Add an assessment question", "Assessments", { permission: "course.manage", body: "AssessmentQuestionInput", success: 201 });
add("patch", "/instructor/courses/{courseId}/assessments/{assessmentId}/questions/{questionId}", "Update an assessment question", "Assessments", { permission: "course.manage", body: "AssessmentQuestionUpdate" });
add("delete", "/instructor/courses/{courseId}/assessments/{assessmentId}/questions/{questionId}", "Delete an assessment question", "Assessments", { permission: "course.manage" });
add("patch", "/instructor/courses/{courseId}/assessments/{assessmentId}", "Update assessment settings", "Assessments", { permission: "course.manage", body: "AssessmentUpdate", description: "Settings cannot change after attempts exist." });
add("post", "/instructor/courses/{courseId}/assessments/{assessmentId}/publish", "Publish an assessment", "Assessments", { permission: "course.manage" });
add("post", "/instructor/courses/{courseId}/assessments/{assessmentId}/unpublish", "Unpublish an assessment", "Assessments", { permission: "course.manage" });
add("post", "/instructor/courses/{courseId}/assessments/{assessmentId}/archive", "Archive an assessment", "Assessments", { permission: "course.manage" });
add("get", "/instructor/courses/{courseId}/assessments/{assessmentId}/submissions", "List assessment submissions", "Assessments", { permission: "course.manage" });
add("get", "/instructor/courses/{courseId}/assessments/{assessmentId}/submissions/{attemptId}", "Review a submission", "Assessments", { permission: "course.manage" });
add("put", "/instructor/courses/{courseId}/assessments/{assessmentId}/submissions/{attemptId}/questions/{questionId}/grade", "Grade a written response", "Assessments", { permission: "course.manage", body: "AssessmentGrade" });
add("post", "/instructor/courses/{courseId}/assessments/{assessmentId}/submissions/{attemptId}/finalize", "Finalize an assessment grade", "Assessments", { permission: "course.manage", body: "AssessmentFinalize" });
add("get", "/courses/{courseId}/assessments", "List available assessments", "Assessments", { description: "Requires active enrollment in the published course." });
add("get", "/courses/{courseId}/assessments/{assessmentId}/results", "View assessment attempt history", "Assessments", { description: "Requires active enrollment. Result fields follow the assessment visibility setting." });
add("post", "/courses/{courseId}/assessments/{assessmentId}/attempts", "Start or resume an assessment attempt", "Assessments", { success: 201, description: "Requires active enrollment. Repeated starts resume the active attempt." });
add("get", "/courses/{courseId}/assessments/{assessmentId}/attempts/{attemptId}", "Get an assessment attempt", "Assessments", { description: "Only the attempt owner can access it. Answer keys are withheld until permitted review." });
add("put", "/courses/{courseId}/assessments/{assessmentId}/attempts/{attemptId}/answers/{questionId}", "Autosave an assessment answer", "Assessments", { body: "AssessmentAnswer", description: "Answers are accepted only during an in-progress attempt before server-authoritative expiry." });
add("post", "/courses/{courseId}/assessments/{assessmentId}/attempts/{attemptId}/submit", "Submit an assessment attempt", "Assessments", { description: "Final submission is idempotent. Expired timed attempts are automatically submitted using server time." });

add("get", "/api/health", "Liveness check", "Health", { auth: false, success: 200, responseKind: "health", description: "Compatibility liveness endpoint." });
add("get", "/health/live", "Liveness check", "Health", { auth: false, success: 200, responseKind: "health" });
add("get", "/health/ready", "Readiness check", "Health", { auth: false, success: 200, responseKind: "health", description: "Returns 503 when PostgreSQL is unavailable." });

const zodSchemas: Record<string, z.ZodType> = {
  Registration: registrationSchema,
  UpdateProfile: updateProfileSchema,
  Login: loginSchema,
  RecoveryRequest: recoveryInitiationSchema,
  RecoveryConfirm: recoveryResetSchema,
  TotpVerify: totpVerifySchema,
  MfaReauthentication: mfaReauthenticateSchema,
  TotpDisable: totpDisableSchema,
  AcceptInviteWithPassword: acceptInviteWithPasswordSchema,
  AdminCreateOrganization: adminCreateOrganizationSchema,
  AdminInvite: adminInviteSchema,
  AdminUserStatus: adminUserStatusSchema,
  AdminOrganizationStatus: adminOrganizationStatusSchema,
  SubscriptionPlan: planSchema,
  AssignSubscription: assignSubscriptionSchema,
  SubscriptionStatus: subscriptionStatusSchema,
  SupportTicket: supportTicketSchema,
  SupportTicketQuery: supportTicketQuerySchema,
  SupportReply: supportReplySchema,
  SupportTicketUpdate: supportUpdateSchema,
  OnboardingSubmit: onboardingSubmitSchema,
  OnboardingDecision: onboardingDecisionSchema,
  CreateOrganization: createOrganizationSchema,
  CreateInvitation: invitationSchema,
  AcceptInvitation: acceptInvitationSchema,
  MemberRoles: memberRolesSchema,
  CreateBatch: createBatchSchema,
  BatchMemberRole: assignBatchMemberSchema,
  MemberQuery: memberQuerySchema,
  UpdateOrganization: updateOrganizationSchema,
  CreateCourse: createCourseSchema,
  UpdateCourse: updateCourseSchema,
  CreateLesson: createLessonSchema,
  Lesson: lessonSchema,
  Section: sectionSchema,
  UpdateSection: updateSectionSchema,
  SectionOrder: sectionOrderSchema,
  LessonMove: lessonMoveSchema,
  LessonOrder: lessonOrderSchema,
  VideoProgress: videoProgressSchema,
  DiscoveryQuery: discoveryQuerySchema,
  MarketplaceQuery: marketplaceQuerySchema,
  CartItem: cartItemSchema,
  CheckoutOrder: checkoutOrderSchema,
  CheckoutVerify: checkoutVerifySchema,
  CouponQuote: couponQuoteSchema,
  CouponCreate: couponCreateSchema,
  CouponStatus: couponStatusSchema,
  RefundRequest: refundRequestSchema,
  PendingOrderReservationRelease: pendingOrderReservationReleaseSchema,
  CursorQuery: cursorQuerySchema,
  UploadGrant: uploadGrantSchema,
  AssessmentInput: assessmentInputSchema,
  AssessmentUpdate: updateAssessmentSchema,
  AssessmentQuestionInput: questionInputSchema,
  AssessmentQuestionUpdate: updateQuestionSchema,
  AssessmentAnswer: answerInputSchema,
  AssessmentGrade: gradeAnswerSchema,
  AssessmentFinalize: finalizeGradeSchema,
  CompletionPolicy: completionPolicySchema,
  CertificateIssue: certificateIssueSchema,
  CertificateRevocation: certificateRevocationSchema,
  CertificateSettings: certificateSettingsSchema,
  SocialProfile: profileSchema, SocialPost: postSchema, SocialComment: commentSchema, CommunityCreate: communitySchema, NotificationPreferences: notificationPreferencesSchema, MembershipResponse: membershipResponseSchema,
  ConversationCreate: conversationSchema, SocialMessage: messageSchema, SocialReport: reportSchema, ConnectionResponse: connectionResponseSchema,
  CareerProfile: careerProfileSchema, JobCompanyProfile: companyProfileSchema, JobListing: jobListingSchema, JobSearch: listingSearchSchema, JobApplication: applicationSchema, ApplicationStatus: applicationStatusSchema, ApplicationNote: applicationNoteSchema, JobInterview: interviewSchema, JobInterviewUpdate: interviewUpdateSchema, JobListingAction: listingActionSchema, JobModeration: moderationSchema,
};

function zodJsonSchema(schema: z.ZodType): Record<string, unknown> {
  return z.toJSONSchema(schema, { target: "draft-2020-12", io: "input", unrepresentable: "any" }) as Record<string, unknown>;
}

function errorResponse(description: string) {
  return {
    description,
    headers: { "x-request-id": { description: "Server-generated correlation identifier.", schema: { type: "string", format: "uuid" } } },
    content: { "application/json": { schema: { $ref: "#/components/schemas/ErrorEnvelope" } } },
  };
}

const requestExamples: Record<string, unknown> = {
  Registration: { email: "learner@example.test", displayName: "Sample Learner", password: "example-only-password-123" },
  Login: { email: "learner@example.test", password: "example-only-password-123" },
  RecoveryRequest: { email: "learner@example.test" },
  RecoveryConfirm: { token: "example-only-reset-token-12345", password: "example-only-password-123" },
  TotpVerify: { code: "123456" },
  MfaReauthentication: { totpCode: "123456" },
  TotpDisable: { password: "example-only-password-123", totpCode: "123456" },
  CreateOrganization: { name: "Sample Academy", slug: "sample-academy", kind: "institution" },
  CreateCourse: { title: "Introduction to Data", slug: "introduction-to-data", shortDescription: "A sample course", description: "Example request only.", category: "Technology", difficulty: "beginner" },
  VideoProgress: { positionSeconds: 84 },
};

const responseExamples: Record<string, unknown> = {
  "/auth/register": { data: { message: "If the address is eligible, registration has been accepted." } },
  "/auth/mfa/totp": { data: { enabled: false, required: false } },
  "/users/me/organizations": { data: { organizations: [] } },
  "/organizations/{organizationId}/members": { data: { items: [], nextCursor: null, hasMore: false } },
  "/instructor/courses": { data: { items: [], nextCursor: null, hasMore: false } },
  "/courses": { data: { items: [], nextCursor: null, hasMore: false } },
  "/users/me/enrollments": { data: { enrollments: [] } },
};

function successResponse(status: number, route?: RouteDoc) {
  const headers: Record<string, unknown> = { "x-request-id": { description: "Server-generated correlation identifier.", schema: { type: "string", format: "uuid" } } };
  if (route?.path === "/auth/login" || route?.path === "/auth/session/rotate" || route?.path === "/auth/logout") headers["Set-Cookie"] = { description: "Sets, rotates, or clears the HttpOnly session cookie. Cookie values are never included in examples." , schema: { type: "string" } };
  if (status === 204) return { description: "The operation succeeded without a response body.", headers };
  const description = status === 201 ? "The resource was created." : status === 202 ? "The request was accepted." : status === 503 ? "The dependency or operation is unavailable." : "The request succeeded.";
  const healthResponse = route?.responseKind === "health";
  const schema = healthResponse
    ? { $ref: status === 503 ? "#/components/schemas/HealthUnavailable" : route.path === "/health/ready" ? "#/components/schemas/HealthReady" : "#/components/schemas/HealthLive" }
    : { $ref: "#/components/schemas/DataEnvelope" };
  return {
    description,
    headers,
    content: { "application/json": { schema, ...(route && responseExamples[route.path] ? { example: responseExamples[route.path] } : {}) } },
  };
}

function operationFor(route: RouteDoc) {
  const pathParameters = [...route.path.matchAll(/\{([^}]+)\}/g)].map((match) => ({
    name: match[1], in: "path", required: true, schema: { type: "string", pattern: "^[a-fA-F0-9]{24}$" },
  }));
  const parameters: Record<string, unknown>[] = [...pathParameters];
  const methodUnsafe = ["post", "put", "patch", "delete"].includes(route.method);
  if (methodUnsafe) parameters.push({ name: "Origin", in: "header", required: true, description: "Must exactly match configured WEB_ORIGIN. Browsers set this automatically.", schema: { type: "string", format: "uri" } });
  if (route.idempotency) parameters.push({ name: "Idempotency-Key", in: "header", required: true, description: "A client-generated key reused for retries of the same checkout request.", schema: { type: "string", minLength: 16, maxLength: 100 } });
  if (route.webhookSignature) parameters.push({ name: "x-razorpay-signature", in: "header", required: true, description: "HMAC SHA-256 signature of the exact raw request body.", schema: { type: "string" } }, { name: "x-razorpay-event-id", in: "header", required: true, description: "Provider event ID used for idempotent delivery.", schema: { type: "string" } });
  if (route.query) {
    const querySchema = zodJsonSchema(zodSchemas[route.query]!);
    const properties = querySchema.properties as Record<string, Record<string, unknown>> | undefined;
    const required = new Set((querySchema.required as string[] | undefined) ?? []);
    for (const [name, schema] of Object.entries(properties ?? {})) parameters.push({ name, in: "query", required: required.has(name), schema });
  }
  if (route.path.endsWith("/access")) parameters.push({ name: "disposition", in: "query", required: false, schema: { type: "string", enum: ["inline", "attachment"], default: "inline" } });

  const responses: Record<string, unknown> = { [String(route.success ?? 200)]: successResponse(route.success ?? 200, route) };
  if (route.path === "/health/ready") responses["503"] = successResponse(503, route);
  for (const [status, description] of Object.entries({
    400: "Invalid JSON or validated request input.",
    401: "A valid authenticated session is required.",
    403: "The origin, CSRF token, MFA freshness, or permission check was rejected.",
    404: "The resource is absent or intentionally concealed.",
    500: "An unexpected error occurred; use x-request-id when contacting support.",
    503: "A required dependency or operation is unavailable.",
  })) if (!(status in responses) && route.tag !== "Health") responses[status] = errorResponse(description);
  if (route.method !== "get" && ["Courses", "Curriculum", "Learning", "Organizations"].includes(route.tag)) responses["409"] = errorResponse("The operation conflicts with the current resource state or a unique value.");
  if (route.rateLimit) responses["429"] = errorResponse("The endpoint rate limit was exceeded.");
  if (route.body) responses["413"] = errorResponse("The request body exceeds the configured JSON limit.");
  if (route.mediaUpload) responses["411"] = errorResponse("A Content-Length header is required for streamed uploads.");

  const auth = route.auth !== false;
  const uploadTypes = ["video/mp4", "application/pdf", "text/plain", "text/csv", "application/zip", "image/png", "image/jpeg", "application/vnd.openxmlformats-officedocument.wordprocessingml.document", "application/vnd.openxmlformats-officedocument.presentationml.presentation"];
  const requestBody = route.body
    ? { required: true, content: { "application/json": { schema: { $ref: `#/components/schemas/${route.body}` }, ...(requestExamples[route.body] ? { example: requestExamples[route.body] } : {}) } } }
    : route.mediaUpload
      ? { required: true, description: "Binary stream. Content-Length is required and the media type must match the upload intent.", content: Object.fromEntries(uploadTypes.map((type) => [type, { schema: { type: "string", format: "binary" } }])) }
      : undefined;
  const result: Record<string, unknown> = {
    operationId: `${route.method}${route.path.replace(/[^a-zA-Z0-9]+/g, " ").trim().split(/\s+/).map((part) => part[0]!.toUpperCase() + part.slice(1)).join("")}`,
    tags: [route.tag],
    summary: route.summary,
    ...(route.description ? { description: route.description } : {}),
    ...(parameters.length ? { parameters } : {}),
    ...(requestBody ? { requestBody } : {}),
    responses,
    ...(auth ? { security: [methodUnsafe ? { sessionCookie: [], csrfToken: [] } : { sessionCookie: [] }] } : {}),
    ...(auth && methodUnsafe ? { "x-csrf-required": true } : {}),
    ...(route.permission ? { "x-learnsphere-permission": route.permission } : {}),
    ...(route.mfa ? { "x-learnsphere-mfa-requirement": route.mfa } : {}),
    ...(route.rateLimit ? { "x-learnsphere-rate-limit": route.rateLimit } : {}),
    ...(route.tag === "Courses" && route.path.startsWith("/instructor/") ? { "x-learnsphere-access": "Course owner or organization member with course management permission." } : {}),
    ...(route.tag === "Learning" && route.path.includes("/lessons/") ? { "x-learnsphere-access": "Requires an active enrollment and lesson availability." } : {}),
  };
  return result;
}

const paths: Record<string, Record<string, unknown>> = {};
for (const route of routes) {
  const path = paths[route.path] ?? (paths[route.path] = {});
  path[route.method] = operationFor(route);
}

export const openApiDocument = {
  openapi: "3.1.0",
  info: {
    title: "LearnSphere API",
    version: "1.0.0",
    description: "Implemented LearnSphere REST API. Product routes use server-side cookie sessions; unsafe session-authenticated requests require the synchronizer CSRF token and the configured Origin. Only routes registered by the current API are included.",
  },
  servers: [{ url: "/api/v1", description: "Versioned product API" }],
  tags: ["Authentication", "Organizations", "Courses", "Curriculum", "Learning", "Marketplace", "Payments", "Media", "Community", "Messaging", "Moderation", "Health"].map((name) => ({ name })),
  paths: Object.assign(paths, {
    "/api/health": { ...paths["/api/health"], servers: [{ url: "/", description: "Unversioned health endpoint" }] },
    "/health/live": { ...paths["/health/live"], servers: [{ url: "/", description: "Unversioned health endpoint" }] },
    "/health/ready": { ...paths["/health/ready"], servers: [{ url: "/", description: "Unversioned health endpoint" }] },
    "/certificates/verify/{code}": { ...paths["/certificates/verify/{code}"], servers: [{ url: "/", description: "Public certificate verification endpoint" }] },
    "/payments/webhooks/razorpay": { ...paths["/payments/webhooks/razorpay"], servers: [{ url: "/api/v1", description: "Public Razorpay webhook endpoint" }] },
  }),
  components: {
    securitySchemes: {
      sessionCookie: { type: "apiKey", in: "cookie", name: "learnsphere_session", description: "Opaque HttpOnly server-side session cookie. Production uses __Host-learnsphere_session. Never copy the cookie into a request example." },
      csrfToken: { type: "apiKey", in: "header", name: "x-csrf-token", description: "Required with the session cookie on unsafe authenticated requests. Obtain from GET /auth/csrf; tokens are session-bound." },
    },
    schemas: {
      ...Object.fromEntries(Object.entries(zodSchemas).map(([name, schema]) => [name, zodJsonSchema(schema)])),
      ErrorEnvelope: { type: "object", properties: { error: { type: "object", properties: { code: { type: "string" }, message: { type: "string" } }, required: ["code", "message"], additionalProperties: false } }, required: ["error"], additionalProperties: false, examples: [{ error: { code: "VALIDATION_ERROR", message: "Request input is invalid." } }] },
      DataEnvelope: { type: "object", properties: { data: { type: "object", additionalProperties: true } }, required: ["data"], additionalProperties: false },
      HealthLive: { type: "object", properties: { status: { type: "string", const: "ok" } }, required: ["status"], additionalProperties: false, examples: [{ status: "ok" }] },
      HealthReady: { type: "object", properties: { status: { type: "string", const: "ready" }, dependencies: { type: "object", properties: { postgresql: { type: "string", const: "ready" } }, required: ["postgresql"], additionalProperties: false } }, required: ["status", "dependencies"], additionalProperties: false, examples: [{ status: "ready", dependencies: { postgresql: "ready" } }] },
      HealthUnavailable: { type: "object", properties: { status: { type: "string", const: "not_ready" }, dependencies: { type: "object", properties: { postgresql: { type: "string", const: "unavailable" } }, required: ["postgresql"], additionalProperties: false } }, required: ["status", "dependencies"], additionalProperties: false, examples: [{ status: "not_ready", dependencies: { postgresql: "unavailable" } }] },
    },
  },
  security: [],
  externalDocs: { description: "Environment, authentication, CI, and deployment requirements", url: "https://github.com/prathamesh-pp/learnsphere/blob/main/docs/architecture/environment.md" },
} as const;

export function validateOpenApiDocument(document: unknown = openApiDocument): string[] {
  const errors: string[] = [];
  if (!document || typeof document !== "object") return ["Document must be an object."];
  const spec = document as typeof openApiDocument;
  if (!/^3\.1\.\d+$/.test(spec.openapi)) errors.push("openapi must be a 3.1.x version.");
  if (!spec.info?.title || !spec.info.version || !spec.paths || typeof spec.paths !== "object") errors.push("Document requires info and paths.");
  const verbs = new Set(["get", "post", "put", "patch", "delete", "options", "head", "trace"]);
  for (const [path, pathItem] of Object.entries(spec.paths ?? {})) {
    if (!path.startsWith("/")) errors.push(`Path must start with slash: ${path}`);
    if (!pathItem || typeof pathItem !== "object") { errors.push(`Path item is invalid: ${path}`); continue; }
    for (const [method, value] of Object.entries(pathItem)) {
      if (method === "servers") continue;
      if (!verbs.has(method)) { errors.push(`Unsupported path item key ${method} at ${path}`); continue; }
      const operation = value as { responses?: Record<string, unknown>; parameters?: Array<{ name?: string; in?: string; required?: boolean }>; requestBody?: unknown; security?: Array<Record<string, unknown>> };
      if (!operation.responses || !Object.keys(operation.responses).length) errors.push(`Operation needs responses: ${method.toUpperCase()} ${path}`);
      for (const match of path.matchAll(/\{([^}]+)\}/g)) {
        if (!operation.parameters?.some((parameter) => parameter.in === "path" && parameter.name === match[1] && parameter.required)) errors.push(`Missing required path parameter ${match[1]}: ${method.toUpperCase()} ${path}`);
      }
      for (const requirement of operation.security ?? []) for (const name of Object.keys(requirement)) {
        if (!(name in spec.components.securitySchemes)) errors.push(`Unknown security scheme ${name}: ${method.toUpperCase()} ${path}`);
      }
    }
  }
  const schemas = spec.components.schemas as Record<string, unknown>;
  const visitRefs = (value: unknown, location: string) => {
    if (Array.isArray(value)) value.forEach((item, index) => visitRefs(item, `${location}[${index}]`));
    else if (value && typeof value === "object") for (const [key, child] of Object.entries(value)) {
      if (key === "$ref" && typeof child === "string" && child.startsWith("#/components/schemas/") && !(child.slice("#/components/schemas/".length) in schemas)) errors.push(`Unresolved schema reference ${child} at ${location}`);
      else visitRefs(child, `${location}.${key}`);
    }
  };
  visitRefs(spec.paths, "paths");
  return errors;
}

export function getDocumentedRouteKeys(): Set<string> {
  const keys = new Set<string>();
  for (const [path, operations] of Object.entries(openApiDocument.paths)) for (const method of Object.keys(operations)) {
    if (["servers"].includes(method)) continue;
    keys.add(`${method.toUpperCase()} ${path}`);
  }
  return keys;
}
