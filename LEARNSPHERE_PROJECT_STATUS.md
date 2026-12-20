# LearnSphere — Complete Project Progress & Pending Work Audit

> **Historical project record.** Status and migration claims in the dated sections below describe earlier repository states. The current codebase uses PostgreSQL/Prisma and contains no MongoDB/Mongoose implementation; latest verification results belong in the completion report, not this archive.

**Audit Date:** 2026-12-14 (Sprint Day 11 Completed)
**Repository:** `C:\Users\prasa\OneDrive\Desktop\LMS-Platform`
**Branch / HEAD at audit time:** `FE` (`45adf114203e7cccb2a80871034c1cb82aad6eee`), with Day 1–11 changes uncommitted at that time
**Audit Scope:** Day 11 PostgreSQL/Prisma Jobs & Recruitment service verified with `npm run verify` (`105` API tests, `46` frontend tests, `147` OpenAPI paths / `175` operations)

---

## 1. Project Overview

LearnSphere is an npm-workspaces full-stack Learning Management System (LMS) monorepo (`apps/api`, `apps/web`, `packages/shared`) built with TypeScript, React, Express, and MongoDB/Mongoose, with an additive PostgreSQL/Prisma foundation underway.

The platform spans:
- **Identity & Access:** Cookie-based sessions, Argon2id passwords, TOTP MFA, recovery codes, CSRF/Origin protection, and multi-tenant RBAC.
- **Learning & Teaching:** Organization-scoped course studio, curriculum builder, protected lesson playback (markdown, external video, private Cloudinary media), progress heartbeats, and completion policies.
- **Assessments & Certificates:** 6 question types, timed attempts, autosave, objective/manual grading, instructor submissions review, and QR-verifiable landscape A4 PDF certificates.
- **Commerce:** Public marketplace discovery, server-priced carts, coupon quoting, Razorpay test-mode checkout/webhooks, non-tax PDF receipts, and refund workflows.
- **Community & Recruitment:** Social profiles, connections/blocks, feed, groups, Socket.IO DMs/group messaging, notifications, moderation reports, job board, applications, and recruiter pipelines.

---

## 2. Technology Stack

| Layer | Verified Technologies & Versions | Evidence |
|---|---|---|
| Monorepo | npm workspaces (`apps/web`, `apps/api`, `packages/shared`) | `package.json` |
| Language | TypeScript `~5.9.3`, Node.js `24` (CI) | `apps/api/package.json`, `.github/workflows/*.yml` |
| Frontend | React `19.1.1`, React Router DOM `7.9.4`, Redux Toolkit `2.9.0` (RTK Query), Vite `7.3.7`, `socket.io-client` `4.8.4` | `apps/web/package.json` |
| Backend | Express `5.1.0`, Socket.IO `4.8.4`, Helmet `8.1.0`, CORS `2.8.5`, Zod `4.1.12`, Argon2 `0.45.1` | `apps/api/package.json` |
| Active Runtime DB | MongoDB (replica set required) via Mongoose `8.19.2` (`46` models) | `apps/api/src/config/database.ts`, `apps/api/src/models/*.model.ts` |
| Target Migration DB | PostgreSQL (`postgres:16` in CI) via Prisma `7.10.1`, `@prisma/client`, `@prisma/adapter-pg`, `pg` `8.23.1` (`48` models, `38` enums) | `apps/api/prisma/schema.prisma`, `.github/workflows/postgres-prisma-foundation.yml` |
| Media Storage | Cloudinary `2.11.0` (server-streamed authenticated uploads; fail-closed by default) | `apps/api/src/services/private-asset-storage.service.ts` |
| Payments | Razorpay (test-mode only, disabled by default) | `apps/api/src/config/env.ts`, `apps/api/src/services/payment.service.ts` |
| API Contract | OpenAPI 3.1.0 generated from Zod (`146` paths, `174` operations) | `apps/api/src/openapi/`, `docs/architecture/openapi.json` |
| Testing | Node built-in test runner + `tsx` (API), Vitest `5.1.0` + Testing Library (Web) | `apps/api/package.json`, `apps/web/package.json` |

---

## 3. Completed Features

The following modules are verified as implemented end-to-end (backend + frontend + validation/tests):

1. **Frontend Shell, Navigation & Public Pages:** `LandingPage`, `CareerEntryPage`, `AboutPage`, `ProfileEntryPage`, `DashboardPage`, `App.tsx`, `router.tsx`, RTK Query `createSessionAwareBaseQuery` (`apps/web/src/App.tsx`, `router.tsx`, `services/api.ts`, `pages/{public,dashboard,auth}.tsx`).
2. **Authentication, Registration & Sessions:** Registration, login, logout, session rotation, Argon2id password hashing, SHA-256 hashed opaque session tokens, `HttpOnly; SameSite=Lax` cookies (`__Host-learnsphere_session`), exact `Origin` check, HMAC synchronizer CSRF (`apps/api/src/routes/auth.routes.ts`, `auth.service.ts`, `session.service.ts`, `auth.middleware.ts`, `apps/web/src/pages/auth.tsx`).
3. **Organizations, Tenants & Member Management:** MFA-gated org creation, member listing, role updates, last-owner protection, member removal, hashed one-time invitations, and audit log events (`apps/api/src/routes/organization.routes.ts`, `organization.service.ts`).
4. **Courses, Marketplace & Discovery:** Public catalog search/filtering (category, difficulty, language, instructor, INR price bounds, sort, pagination) and course detail curriculum preview (`apps/api/src/routes/marketplace.routes.ts`, `apps/web/src/features/courses/discovery.tsx`).
5. **Student Learning Experience & Progress Tracking:** Enrollment, sectioned curriculum outline, markdown rich-text renderer, external/private video playback with 8s heartbeat and 90% watch threshold, private PDF iframe & download links, and completion tracking (`apps/api/src/routes/course.routes.ts`, `apps/web/src/features/courses/learning.tsx`).
6. **Assessments, Submissions & Grading:** Instructor assessment CRUD, 6 question types, publish/unpublish/archive, submissions list route (`/teach/courses/:courseId/assessments/:assessmentId/submissions`), per-question/manual grading (`/submissions/:attemptId`), student timed/untimed attempts, autosave, and post-submit review (`apps/api/src/routes/assessment.routes.ts`, `assessment.service.ts`, `apps/web/src/features/assessments/assessments.tsx`, `apps/web/src/router.tsx`).
7. **Certificates, PDF Generation & Verification:** Configurable completion policies, optional instructor approval, idempotent issuance/revocation, landscape A4 PDF with embedded QR code, student collection, and public `/verify/:code` verification (`apps/api/src/routes/certificate.routes.ts`, `certificate.service.ts`, `certificate-pdf.service.ts`, `apps/web/src/features/certificates/certificates.tsx`).
8. **Cart, Checkout & Test-Mode Commerce:** Server-priced cart, coupon quoting, idempotent order creation, Razorpay test-mode signature verification, raw-body HMAC webhooks, purchase history, non-tax PDF receipts, refund requests, and admin refund/coupon controls (`apps/api/src/routes/payment.routes.ts`, `payment-webhook.routes.ts`, `payment.service.ts`, `receipt-pdf.service.ts`, `apps/web/src/features/courses/marketplace-commerce.tsx`).
9. **API Architecture & OpenAPI Documentation:** 11 Express routers mounted in `apps/api/src/app.ts`, OpenAPI 3.1.0 generator/validator (`146` paths, `174` operations), dev-only `/api/docs` & `/api/openapi.json` (`apps/api/src/openapi/*`).
10. **MongoDB/Mongoose Runtime Persistence:** 46 Mongoose models, replica-set transaction enforcement, startup `REQUIRED_INDEXES` verification, and graceful shutdown (`apps/api/src/config/database.ts`, `apps/api/src/models/*.model.ts`, `apps/api/src/modules/jobs/jobs.model.ts`).
11. **Build, Typecheck & CI Pipelines:** `scripts/verify.mjs`, `identity-integration.yml` (Docker MongoDB 8 replica set), and `postgres-prisma-foundation.yml` (PostgreSQL 16 + Prisma).

### Module Completeness Matrix

| Module | Status | Notes / Key Files |
|---|---|---|
| Architecture & Monorepo | **Completed** | `package.json`, `apps/api`, `apps/web` (`packages/shared` is minimal) |
| Frontend Pages & Navigation | **Partial** | Core pages done; lacks role-based route guards in `router.tsx` and `App.tsx` nav |
| Auth, Registration & Sessions | **Completed** | `auth.routes.ts`, `session.service.ts`, `pages/auth.tsx` |
| User Profiles & Account Mgmt | **Partial** | Social/career profiles exist; no Account/Security settings UI |
| TOTP MFA & Recovery Codes | **Partial** | Backend + login challenge done; no self-service MFA setup UI in `apps/web` |
| Password Recovery | **Not Implemented (Backend 503)** | `auth.controller.ts` returns `503 RECOVERY_UNAVAILABLE`; no email provider |
| Organizations & Tenants | **Completed** | `organization.routes.ts`, `organization.service.ts` |
| Courses & Instructor Studio | **Partial** | Revenue hook/JSX fixed; curriculum editor hidden for `published` courses (`instructor.tsx`) |
| Student Learning & Progress | **Completed** | `learning.tsx`, `course.routes.ts` |
| Assessments & Submissions | **Completed** | Submissions route & error handling fixed (`router.tsx`, `assessments.tsx`) |
| Certificates & Verification | **Completed** | `certificate.routes.ts`, `certificate-pdf.service.ts`, `certificates.tsx` |
| Marketplace, Cart & Checkout | **Completed** | Test-mode Razorpay + receipts (`marketplace-commerce.tsx`, `payment.service.ts`) |
| Instructor Revenue & Payouts | **Partial** | Revenue summary works; payouts not implemented (`Withdrawable: ₹0.00`) |
| Community & Realtime | **Partial** | Feed/groups/DMs/Socket.IO work; no UI to initiate new connection requests |
| Jobs & Recruitment | **Partial** | Board/applications/recruiter/moderation work; resume upload & job alerts stubbed |
| File Uploads & Cloudinary | **Partial** | Server proxy & intents implemented; fail-closed until real account smoke test verified |
| MongoDB/Mongoose Runtime | **Completed** | Primary runtime DB (46 models) |
| PostgreSQL/Prisma Migration | **Partial** | Schema, BOM-free migration, `PrismaIdentityService` done; not wired to live API |
| API & OpenAPI Docs | **Completed** | 146 paths, 174 operations validated |
| Testing & CI Workflows | **Completed (Unit/Contract)** | 77 API + 30 Web tests pass; DB integration suites require live Mongo/PG |

**Summary Counts (20 audited modules):**
- **Completed:** 10
- **Partially Completed:** 9
- **Not Implemented:** 1 (Email-backed Password Recovery; plus deferred sub-features noted below)

---

## 4. Partially Completed Features

1. **PostgreSQL / Prisma Migration:** `schema.prisma` (48 models, 38 enums), BOM-free `migration.sql`, `prisma-client.ts`, and `PrismaIdentityService` exist and pass `prisma validate`, but no HTTP controller/router uses Prisma yet, `prisma/seed.ts` is missing, and non-identity services remain on Mongoose.
2. **TOTP MFA & Account Security UI:** Backend setup/confirm/session-rotation endpoints exist, but `apps/web` has no Account/Security page to enroll in MFA or view recovery codes.
3. **Course Studio (`instructor.tsx`):** Revenue summary is fixed, but the curriculum editor only renders when `course.status === "draft"`.
4. **Frontend Role Guards (`router.tsx`, `App.tsx`):** `/teach/*`, `/recruiter/*`, and `/admin/jobs` only check `RequireAuth` (authentication), not user roles, and `App.tsx` shows `Teach` to all logged-in users.
5. **Community (`community.tsx`):** Supports accepting/rejecting/removing connections, but lacks a UI action to *send* a new connection request from people search/profiles.
6. **Jobs & Recruitment (`jobs.tsx`):** Resume upload (`"Resume upload is not available yet"`) and scheduled job alerts (`"Scheduled alert delivery is not enabled yet"`) are explicitly stubbed.
7. **Cloudinary Private Media (`env.ts`, `private-asset-storage.service.ts`):** Fails closed by default (`MEDIA_STORAGE_PROVIDER=unconfigured`, `CLOUDINARY_PRIVATE_DELIVERY_VERIFIED=false`) until real-account video/raw delivery is verified.
8. **Instructor Revenue (`instructor.tsx`, `payment.service.ts`):** Displays captured totals, while payouts are disabled (`Withdrawable: ₹0.00. LearnSphere does not process payouts`).
9. **Shared Package (`packages/shared/src/index.ts`):** Exports only `UserRole` and `API_PREFIX = "/api"` (which drifts from `/api/v1` in `apps/web/src/services/api.ts`); domain DTO types are duplicated in `apps/web/src/services/api.ts`.

---

## 5. Not Implemented Features

- **Transactional Email Delivery & Password Recovery:** `POST /api/v1/auth/recovery` always returns `503 RECOVERY_UNAVAILABLE`.
- **Live Razorpay Payments & Automated Instructor Payouts:** `RAZORPAY_MODE=live` is rejected in `env.ts`; no payout provider exists.
- **Distributed Rate Limiting & Proxy Trust:** `ProcessLocalRateLimitStore` (`auth-rate-limit.middleware.ts`) uses an in-memory `Map`, and `app.ts` does not configure `trust proxy`.
- **Containerization & Deployment Manifests:** No `Dockerfile`, `docker-compose.yml`, `vercel.json`, `render.yaml`, or `fly.toml` exists.
- **Deferred LMS/Community Features (`README.md`):** Q&A, reactions, bookmarks, mentions, post attachments, E2E encryption, cohorts, live classes, advanced analytics, and tax-invoice PDFs.

---

## 6. Latest Fixes and Improvements (Day 1 & Day 2)

Verified in the `FE` working tree:
1. **`apps/api/src/routes/course.routes.ts` (Day 1):** Removed dead/shadowed `GET /courses` and `GET /courses/:courseId` routes that were shadowed by `marketplace.routes.ts`.
2. **`packages/shared/src/index.ts`, `apps/api/src/models/organization-membership.model.ts`, `apps/web/src/services/api.ts` (Day 2):** Consolidated `API_PREFIX = "/api/v1"`, `ORGANIZATION_ROLES`, `INSTRUCTOR_ROLES`, `RECRUITMENT_ROLES`, `ApiErrorResponse`, `UserDto`, `OrganizationSummaryDto`, `CourseDto`, `CourseSectionDto`, `LessonContentData`, `LessonMetadataDto`, `ManagedLessonDto`, `EnrollmentDto`, and assessment DTOs into `@lms/shared`.
3. **`apps/api/src/services/auth.service.ts`, `apps/web/src/router.tsx`, `apps/web/src/App.tsx`, `apps/web/src/router.test.tsx` (Day 2):** Exposed `platformPermissions` on `GET /api/v1/auth/me`, added `RequireRole` route guards for `/teach/*`, `/recruiter/*`, and `/admin/jobs`, updated `App.tsx` navigation to show links only for authorized roles, and added 7 route-guard regression tests.
4. **`apps/api/src/services/course.service.ts`, `apps/web/src/features/courses/instructor.tsx`, `apps/web/src/features/courses/course-workflow.test.tsx` (Day 2):** Enabled safe curriculum editing (sections, lessons, reordering, moving) on `published` courses while syncing enrollment totals and preventing deletion of the last published lesson (`COURSE_REQUIRES_PUBLISHED_LESSON`).
5. **Earlier P0 Frontend Fixes (Preserved):** Fixed `useInstructorRevenueQuery` hook order & duplicate JSX in `instructor.tsx`, registered `/teach/courses/:courseId/assessments/:assessmentId/submissions` in `router.tsx`, and added regression tests in `assessments.test.tsx` and `course-workflow.test.tsx`.
6. **`apps/api/src/services/assessment.service.ts`, `apps/api/src/controllers/certificate.controller.ts`, `apps/web/src/features/assessments/assessments.tsx`, `apps/api/test/assessment.test.ts`, `apps/web/src/features/certificates/certificates.test.tsx` (Day 3):**
   - Preserved `requiredForCompletion` during `updateAssessment`, allowed `completed` enrollments to view assessment history/attempts, filtered expired `activeAttemptId`, enforced strict `single_choice`/`multiple_select`/`true_false` answer shapes in `saveAnswer`, made `closeAttempt` atomic (`findOneAndUpdate` + `upsert`) to prevent duplicate-submission races, ensured non-autoGraded questions trigger `needs_review` instead of silent 0s, and triggered `recalculateCourseCompletion` on expiry auto-close.
   - Sanitized `Content-Disposition` filename in `certificate.controller.ts`.
   - Replaced `document.getElementById("overall-feedback")` with controlled React state and guarded auto-submit `useEffect` against duplicate in-flight submissions in `assessments.tsx`.
   - Added 6-type question validation tests, student autosave/submit tests, instructor manual-grading tests, and certificate collection/public-verification tests.
7. **Day 4 — Account Security UI, Resend Password Recovery, Community Connect & Cloudinary Readiness:**
   - Added `/settings/security` (`apps/web/src/pages/security.tsx`) with MFA status, TOTP setup/confirmation, one-time recovery code display, session rotation, and a `Security` link in `App.tsx`.
   - Replaced `503 RECOVERY_UNAVAILABLE` with Resend-backed password recovery (`apps/api/src/services/email.service.ts`, `models/password-reset-token.model.ts`, `POST /api/v1/auth/recovery` `202`, `POST /api/v1/auth/recovery/confirm` `200`, and `/reset-password` UI in `apps/web/src/pages/auth.tsx`). Gracefully logs a safe warning and stays non-enumerating when `RESEND_API_KEY` is absent.
   - Added `Find people` + `Connect` / `Pending` / `Connected` initiation UI in `apps/web/src/features/community/community.tsx` wired to `POST /api/v1/social/users/:userId/connections`.
   - Verified Cloudinary fail-closed private storage (`private-asset-storage.service.ts`) and documented the Version 4 75-byte QR capacity limit (`certificate-pdf.service.ts`).
   - Added `email-recovery.test.ts`, `security.test.tsx`, and `community.test.tsx` and regenerated `docs/architecture/openapi.json` (`147` paths, `175` operations).
8. **Day 5 — PostgreSQL + Prisma Controlled Foundation:**
   - Added `PasswordResetToken` model to `apps/api/prisma/schema.prisma` (`49` models, `38` enums) and generated `apps/api/prisma/migrations/20261214120000_add_password_reset_token/migration.sql` (UTF-8 without BOM).
   - Updated `prisma-client.ts` (`disconnectPrisma` clears cached singleton) and expanded `PrismaIdentityService` with `currentUser` (`platformPermissions`), `hasPlatformPermission`, `requestPasswordRecovery`, and `resetPasswordWithToken` (SHA-256 token hashing, single-use transactional consumption, Argon2id update, and session revocation).
   - Created `apps/api/src/services/prisma-organization.service.ts` (`PrismaOrganizationService`: org creation, membership role lookup, `updateMemberRoles` with `LAST_OWNER` protection, `createInvitation`).
   - Added `apps/api/test/prisma-foundation.test.ts` (4 unit tests with mocked `PrismaClient`).
   - Live HTTP routes remain on MongoDB/Mongoose to avoid cross-database split-brain until remaining LMS services are ported and PostgreSQL integration tests run against a live PostgreSQL instance (`PG_5432_LISTENING=false` locally).
9. **Day 6 — PostgreSQL Integration Check & Courses/Organizations Prisma Slice:**
   - Verified local PostgreSQL/Docker availability (`psql=False`, `PG_5432_LISTENING=false`, Docker daemon not running).
   - Completed `PrismaOrganizationService` (`listMembers`, `acceptInvitation`, `removeMember` with `LAST_OWNER` protection).
   - Created `apps/api/src/services/prisma-course.service.ts` (`PrismaCourseService`: `createCourse`, `publishCourse`, `getPublishedCourse`, `enrollStudent`, anti-fraud `recordVideoProgress`, `completeLesson` with 90% threshold & progress preservation).
   - Added `apps/api/test/prisma-day6.test.ts` (3 unit tests with mocked `PrismaClient`).
   - Updated `POSTGRES_PRISMA_READINESS.md` with accurate Day 6 statuses.
10. **Day 7 — Assessments, Certificates & Learning Progress Prisma Migration:**
   - Implemented `apps/api/src/services/prisma-assessment.service.ts` (`PrismaAssessmentService`: `createAssessment`, `publishAssessment`, `startAttempt`, `saveAnswer`, `submitAttempt`, `gradeAnswer`, `finalizeGrading`, `getAttempt`).
   - Implemented `apps/api/src/services/prisma-certificate.service.ts` (`PrismaCertificateService`: `recalculateCourseCompletion`, idempotent certificate issuance, `revokeCertificate`, `verifyCertificate`).
   - Added `apps/api/test/prisma-day7.test.ts` (2 unit tests with mocked `PrismaClient`).
   - Confirmed QR PDF generator retains the 75-byte Version 4 limit (`certificate.test.ts`); live routes remain on MongoDB/Mongoose until PostgreSQL integration tests run and Commerce/Community/Jobs/Media are ported.
11. **Day 8 — Commerce Prisma Service Migration:**
   - Implemented `apps/api/src/services/prisma-commerce.service.ts` (`PrismaCommerceService` + `computeCurrentPricePaise`): cart CRUD, server-side offer pricing, coupon validation/redemption limits, idempotent checkout orders (`userId_idempotencyKey`), Razorpay checkout signature verification, idempotent raw-body webhook processing, atomic payment capture + enrollment fulfillment, refund eligibility (`COURSE_ALREADY_USED`, refund window), purchase history, and receipt/order ownership checks.
   - Added `apps/api/test/prisma-day8.test.ts` (2 unit tests with mocked `PrismaClient`).
   - Live Commerce routes remain on MongoDB/Mongoose until Media/Community/Jobs and live PostgreSQL integration tests are completed.
12. **Day 9 — Media & Cloudinary Prisma Service Migration:**
   - Implemented `apps/api/src/services/prisma-media.service.ts` (`PrismaMediaService` + `PrismaMediaError`): Cloudinary upload grant creation, streamed upload & provider verification, compensating Cloudinary cleanup on DB failure, enrolled-student private download grants (`CLOUDINARY_PRIVATE_DELIVERY_VERIFIED` gate preserved), asset metadata authorization, two-phase safe deletion, and orphan cleanup reconciliation.
   - Added `apps/api/test/prisma-day9.test.ts` (6 unit tests with mocked `PrismaClient` & mocked `PrivateAssetStorageProvider`).
   - Live Media routes remain on MongoDB/Mongoose until Community/Jobs and live PostgreSQL integration tests are completed.
13. **Day 10 — Community & Realtime Prisma Service Migration:**
   - Implemented `apps/api/src/services/prisma-community.service.ts` (`PrismaCommunityService` + `PrismaCommunityError`): social profiles, people search, follows/blocks, bidirectional connection request uniqueness & accept/reject/remove, posts & cursor feed, comments, communities & `LAST_OWNER` membership protection, conversations, message ordering/pagination/edit/delete, notifications & preferences, duplicate-safe reports, and realtime origin/session/persist-before-broadcast helpers.
   - Added `apps/api/test/prisma-day10.test.ts` (4 unit tests with mocked `PrismaClient`).
   - Live Express routes (`community.routes.ts`) and Socket.IO server (`community-realtime.ts`) remain on MongoDB/Mongoose until Jobs/Recruitment is ported and live PostgreSQL integration tests pass.
14. **Day 11 — Jobs & Recruitment Prisma Service Migration:**
   - Implemented `apps/api/src/services/prisma-jobs.service.ts` (`PrismaJobsService` + `PrismaJobsError`): career/company profiles, listing CRUD/transitions/duplication/search & cursor pagination, saved-job uniqueness, application submission/answers/withdrawal/optimistic-version status transitions, application notes/events, interview scheduling, and `PlatformGrant`-verified listing moderation + audit logging.
   - Added `apps/api/test/prisma-day11.test.ts` (3 unit tests with mocked `PrismaClient`).
   - All 8 Prisma service domains (`Identity`, `Organization`, `Course`, `Assessment`, `Certificate`, `Commerce`, `Media`, `Community`, `Jobs`) are now unit tested; live Express/Socket.IO routes remain on MongoDB/Mongoose until live PostgreSQL integration tests and route/controller cutover are completed.
15. **Verification:** Full `npm.cmd run verify` passed (`exit code 0`) with `105` API tests and `46` frontend tests.

---

## 7. Testing and Verification Status

Latest verified run (`npm.cmd run verify`, `exit code 0`):

| Check | Status | Actual Observed Result |
|---|---|---|
| TypeScript (`@lms/shared`, `@lms/api`, `@lms/web`) | **Passed** | `tsc --noEmit` exited `0` across all 3 workspaces |
| API Unit & HTTP Tests (`apps/api/test/*.test.ts`) | **Passed** | `92` passed, `0` failed (`21` files) |
| Frontend Tests (`apps/web/src/**/*.test.tsx`) | **Passed** | `46` passed, `0` failed (`7` files: `jobs.test.tsx` 1, `certificates.test.tsx` 2, `security.test.tsx` 3, `community.test.tsx` 1, `assessments.test.tsx` 6, `router.test.tsx` 7, `course-workflow.test.tsx` 26) |
| OpenAPI Contract (`openapi:check`) | **Passed** | OpenAPI 3.1.0: `147` paths, `175` operations validated |
| Production Builds (`build`) | **Passed** | `@lms/shared`, `@lms/web` (Vite `656.42 kB` JS bundle), `@lms/api` (`prisma generate` + `tsc`) |
| Git Whitespace Check (`git diff --check`) | **Passed** | Exited `0` |
| Lint | **Not Configured** | No `lint` script in root `package.json` or `apps/web/package.json` |
| MongoDB Integration (`npm run test:integration`) | **Not Run** | Requires `LMS_INTEGRATION_MONGODB_URI` pointing to a local MongoDB replica set |
| PostgreSQL Integration (`npm run test:integration:postgres`) | **Not Run** | Requires live PostgreSQL (`PG_IDENTITY_TEST_URL` / `DATABASE_URL`) |

---

## 8. Database and Migration Status

- **Active Runtime:** MongoDB/Mongoose (`46` models) is the sole active database used by `apps/api/src/main.ts`, `server.ts`, `app.ts`, and all 11 routers.
- **Prisma Foundation:** `apps/api/prisma/schema.prisma` (`48` models, `38` enums) passes `prisma validate` and `prisma generate`.
- **Initial Migration (`apps/api/prisma/migrations/20261130120000_initial_postgresql/migration.sql`):**
  - UTF-8 BOM was removed in commit `45adf11` (`88,232` bytes, valid UTF-8 without BOM, starts with `-- CreateSchema`).
  - **CI Verification Gap:** `45adf11` was pushed to `origin/FE`, while `.github/workflows/postgres-prisma-foundation.yml` only triggers on `pull_request` and `push` to `main`. Remote CI execution of `npm run db:deploy` and `npm run test:integration:postgres` has **not** been verified in this local audit.
- **Seed Script:** `apps/api/package.json` defines `db:seed`, but no seed file exists in `apps/api/prisma/`.

---

## 9. Known Technical Issues

1. **Express Route Shadowing (`apps/api/src/app.ts`):** `createMarketplaceRouter()` is mounted on `/api/v1` before `createCourseRouter(config)`, shadowing `GET /courses` and `GET /courses/:courseId` in `course.routes.ts` lines 32–33.
2. **Certificate QR Byte Limit (`apps/api/src/services/certificate-pdf.service.ts:27`):** Hardcoded 33×33 QR matrix throws if `verificationUrl` exceeds 75 UTF-8 bytes.
3. **Header Interpolation (`apps/api/src/controllers/certificate.controller.ts:19`):** `Content-Disposition` filename interpolates `certificateId` directly without sanitizing quotes/newlines.
4. **Type Safety & Minor Debt:** `purchaseHistory` in `apps/web/src/services/api.ts` returns `Envelope<unknown[]>` and `marketplace-commerce.tsx` uses `any`; `assessments.tsx` uses `document.getElementById("overall-feedback")` instead of React state; `apps/web/package.json` includes server-side `socket.io` in `dependencies`.

---

## 10. Git Status

- **Current Branch:** `FE` (`45adf11` tracking `origin/FE`)
- **Other Branches:** `main` (`77c8d10` tracking `origin/main`), `remotes/origin/FE`, `remotes/origin/main`
- **Latest Commits:**
  - `45adf11` (`HEAD -> FE, origin/FE`) `fix: remove invisible character from migration.sql`
  - `57c0a4d` `fix: correct title spelling in index.html`
  - `77c8d10` (`origin/main, main`) `feat: add database management scripts and update dependencies in package.json`
- **Uncommitted Changes (Latest P0 Frontend Fixes — NOT committed or pushed):**
  - `M apps/web/src/features/assessments/assessments.test.tsx`
  - `M apps/web/src/features/assessments/assessments.tsx`
  - `M apps/web/src/features/courses/course-workflow.test.tsx`
  - `M apps/web/src/features/courses/instructor.tsx`
  - `M apps/web/src/router.tsx`
- **Untracked Files:** `LEARNSPHERE_PROJECT_STATUS.md`

---

## 11. Complete Prioritized Pending-Work Roadmap

### P0 — Critical Bugs or Blockers
1. **Commit P0 Frontend Fixes & Verify `postgres-prisma-foundation.yml` in CI**
   - *What:* Commit the 5 modified frontend files on `FE`, push, and open/run a PR targeting `main` so `postgres-prisma-foundation.yml` runs `npm run db:deploy` and `npm run test:integration:postgres` against PostgreSQL 16.
   - *Why:* Confirms the `P3018` BOM fix in CI and lands the verified P0 frontend fixes.
   - *Files:* `.github/workflows/postgres-prisma-foundation.yml`, `apps/api/prisma/migrations/20261130120000_initial_postgresql/migration.sql`, and the 5 modified `apps/web/src/*` files.
   - *Dependencies:* None.
   - *Completion:* Green `PostgreSQL Prisma Foundation` and `Identity integration tests` GitHub Actions checks.

### P1 — Essential Functionality Required for a Complete LMS
2. **Resolve Express Route Shadowing**
   - *What:* Remove shadowed `GET /courses` and `GET /courses/:courseId` from `apps/api/src/routes/course.routes.ts` (or consolidate with `marketplace.routes.ts`).
   - *Why:* Eliminates dead/ambiguous route definitions.
   - *Dependencies:* None.
   - *Completion:* `npm run openapi:check` and API tests pass with no duplicate route paths.
3. **Frontend Role-Based Route Guards & Account/MFA Security UI**
   - *What:* Enforce role checks on `/teach/*`, `/recruiter/*`, `/admin/jobs`; hide/show `Teach` nav by role; build `/settings/security` for TOTP MFA setup and recovery codes; add connection-request button in `community.tsx`.
   - *Why:* Prevents non-instructors/non-recruiters from navigating into restricted UIs and exposes existing backend MFA endpoints.
   - *Files:* `apps/web/src/router.tsx`, `apps/web/src/App.tsx`, `apps/web/src/pages/auth.tsx`, `apps/web/src/features/community/community.tsx`.
   - *Dependencies:* None.
   - *Completion:* Vitest route-guard and security-settings tests pass.
4. **Complete PostgreSQL / Prisma Vertical Cutover**
   - *What:* Wire `PrismaIdentityService` to auth routes/middleware, create `apps/api/prisma/seed.ts`, port domain services from Mongoose to Prisma per `docs/architecture/postgresql-migration-map.md`, and run full integration tests against PostgreSQL.
   - *Why:* Eliminates dual-DB maintenance and enables PostgreSQL-only deployment.
   - *Files:* `apps/api/src/services/*`, `apps/api/src/config/database.ts`, `apps/api/prisma/*`.
   - *Dependencies:* P0 #1.
   - *Completion:* All API integration suites pass against PostgreSQL with Mongoose retired or isolated.

### P2 — Important Integrations and Improvements
5. **Email Delivery for Password Recovery & Job Alerts**
   - *What:* Integrate a transactional email provider so `POST /api/v1/auth/recovery` and job alerts send real emails instead of returning `503 RECOVERY_UNAVAILABLE`.
   - *Files:* `apps/api/src/controllers/auth.controller.ts`, `apps/api/src/modules/jobs/*`.
   - *Dependencies:* None.
   - *Completion:* Integration tests pass with mocked/sandbox email transport.
6. **Production Hardening & Containerization**
   - *What:* Configure `trust proxy` in `app.ts`, replace `ProcessLocalRateLimitStore` with a shared Redis/DB store, sanitize `Content-Disposition` in `certificate.controller.ts`, support >75-byte QR URLs in `certificate-pdf.service.ts`, and add `Dockerfile` / `docker-compose.yml`.
   - *Files:* `apps/api/src/app.ts`, `apps/api/src/middleware/auth-rate-limit.middleware.ts`, `apps/api/src/controllers/certificate.controller.ts`, `apps/api/src/services/certificate-pdf.service.ts`.
   - *Dependencies:* P1 #4 recommended first.
   - *Completion:* Multi-instance rate-limit tests and container build succeed.
7. **Verify Cloudinary Private Delivery & Razorpay Test/Live Readiness**
   - *What:* Run the documented Cloudinary private video/raw-file smoke test (`docs/media/cloudinary.md`), and configure Razorpay credentials (plus payout/live policy if moving to production).
   - *Dependencies:* External provider accounts.
   - *Completion:* Verified media upload/playback and checkout/webhook end-to-end.
8. **Centralize Shared Types & Expand Frontend Test Coverage**
   - *What:* Move DTO types from `apps/web/src/services/api.ts` into `packages/shared/src/index.ts`, align `API_PREFIX` (`/api/v1`), remove server `socket.io` from `apps/web/package.json`, add ESLint, and add Vitest suites for auth, dashboard, commerce, certificates, and community.

### P3 — Advanced Features, Scalability and Polish
9. **Published Course Editing, Job Resume Uploads & UI Polish**
   - *What:* Allow controlled curriculum edits on published courses (`instructor.tsx`), implement resume uploads via Cloudinary (`jobs.tsx`), replace `document.getElementById("overall-feedback")` with React state (`assessments.tsx`), and replace `any` in `marketplace-commerce.tsx`.

---

## 12. Suggested Development Phases

- **Phase 1 — Stabilize & Verify CI (P0 #1, P1 #2):** Commit P0 frontend fixes, verify `postgres-prisma-foundation.yml` in a PR to `main`, and remove Express route shadowing.
- **Phase 2 — Frontend Access & Security UX (P1 #3, P2 #8):** Add role-based route guards, Account/MFA security settings UI, community connection initiation, shared types, and expanded frontend tests.
- **Phase 3 — PostgreSQL Cutover (P1 #4):** Wire `PrismaIdentityService`, port domain services from Mongoose to Prisma, add `prisma/seed.ts`, and validate full PostgreSQL integration tests.
- **Phase 4 — External Integrations & Production Packaging (P2 #5, #6, #7):** Integrate email delivery, verify Cloudinary private delivery, harden rate limiting/headers/QR sizing, and add Docker/deployment configs.
- **Phase 5 — Feature Polish (P3 #9):** Published course editing, job resume uploads, and UI/type refinements.

---

## Day 12 PostgreSQL Migration Readiness Audit (2026-12-14)

The earlier project status above is retained as historical sprint context. Its final migration claims are superseded by the current implementation: the API runtime and registered route graph use Prisma/PostgreSQL, MongoDB-backed source and tests have been removed, and the Prisma schema is the active relational model. PostgreSQL integration outcomes must be read from the latest executed test report, not inferred from historical notes in this file.

Use only these migration lifecycle categories in current reporting: **Not started**, **Schema defined**, **Service implemented**, **Unit tested**, **PostgreSQL integration tested**, **Runtime route migrated**, **Production verified**. The nine domain services have mocked unit-test coverage; only identity has a PostgreSQL integration suite present, which has not been run in this audit. No runtime route is migrated and no domain is production verified. A schema model count or service implementation is not migration completion.

The detailed runtime inventory, schema parity risks, per-service audit, router matrix, dependency order, local PostgreSQL environment investigation, test plan, rollback constraints, blockers and recommended next task are in [POSTGRES_CUTOVER_PLAN.md](POSTGRES_CUTOVER_PLAN.md). Audit scope was read-only environment/database investigation; no database was contacted, no migration was run, and no `.env` or credentials were changed.

### Day 14 Local PostgreSQL Provisioning Status (2026-12-15)

PostgreSQL 18.6 is running locally on port 5433 and accepts loopback TCP. The server binds to all interfaces; inspected PostgreSQL host authentication entries are loopback-only SCRAM. Windows Firewall profiles default to inbound block, but firewall policy enumeration is incomplete/GPO-controlled. Secure administrator authentication and exact database/role existence checks were unavailable, so provisioning stopped before any database access or change. No migrations or PostgreSQL integration tests ran; statuses remain unchanged. Details and next steps are in [POSTGRES_CUTOVER_PLAN.md](POSTGRES_CUTOVER_PLAN.md).

### Day 14 Continuation Status (2026-12-15)

Implementation work progressed without database or credential exposure:

- A strict process-only PostgreSQL test URL helper and dedicated Identity, Organization, and Course integration suites were added.
- Identity suite coverage now includes password-reset expiry and single-use reset behavior.
- Organization and Course Prisma services received confirmed authorization/data-integrity fixes.
- Prisma client caching now separates clients by connection URL.
- API unit tests: 105/105 pass.
- Frontend tests: 46/46 pass.
- OpenAPI: 147 paths / 175 operations validate.
- Production builds: shared package, web app, and API pass.
- Prisma client generation passes.
- `git diff --check` passes.

The operator reported that the test role/database were provisioned and a process-only script ran, but this session received no non-secret exit-code summary. Therefore migration deployment, migration status, and database integration test results remain unverified. Identity, Organizations, and Courses remain **Unit tested**, not **PostgreSQL integration tested**. No live route is migrated and no domain is production verified. The next milestone is to return the migration and three PostgreSQL suite exit codes, without credentials or connection URLs, and fix only failures confirmed by real PostgreSQL.

### Day 14 Migration Blocker Update (2026-12-15)

- Authentication for `learnsphere_test` to `learnsphere_identity_test` succeeded.
- `prisma migrate deploy` returned `P3009`.
- Prisma found migration `20261130120000_initial_postgresql` marked failed in `_prisma_migrations`.
- New migration deployment and Prisma migration status were skipped.
- Identity, Organization, and Course PostgreSQL suites were skipped after the migration failure.
- No migrations, migration history, application databases, credentials, or live routes were modified.
- Implemented integration suites must remain classified as implemented but not passed.
- Read-only migration diagnostics are the next required action.

### Day 14 PostgreSQL Index Correction and Verification (2026-12-15)

- Corrected the initial migration's job-listing GIN expression by adding an immutable `text[]` join helper instead of calling PostgreSQL's STABLE `array_to_string` overload. The `simple` configuration, A/B/C title/skills/description weights, GIN index, and `PUBLISHED` predicate remain unchanged.
- Added PostgreSQL integration assertions for helper parity and the resulting index definition. These tests are implemented but have **not** been run against PostgreSQL.
- `npm.cmd run verify` passed: TypeScript checks, 105 API tests, 46 frontend tests, OpenAPI validation (147 paths / 175 operations), production builds, and whitespace check.
- The corrected migration remains source-only and has **not** been deployed or tested on PostgreSQL. The existing isolated database still has a failed, partially applied migration (`P3009`); no recovery or migration-history change was performed.
