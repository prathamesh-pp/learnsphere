# LearnSphere — PostgreSQL & Prisma Readiness Matrix

> **Historical migration record.** The migration and runtime status statements below describe earlier checkpoints and are superseded. Current application persistence uses Prisma/PostgreSQL; MongoDB/Mongoose source, tests, configuration, and dependencies have been removed. See `README.md` and `docs/architecture/technology-decisions.md` for current setup.

**Updated:** 2026-12-14 (Sprint Day 11)
**Target:** Migrate primary runtime persistence from MongoDB/Mongoose (`47` models) to Neon PostgreSQL + Prisma (`49` models, `38` enums) incrementally without data loss, split-brain writes, or security regressions.

---

## 1. Current Baseline (Honest Runtime State)

- **PostgreSQL Environment Availability:** `psql=False`, `PG_5432_LISTENING=false`, Docker daemon not running. No isolated PostgreSQL database was available locally in Day 7, so live `migrate deploy` and PostgreSQL integration tests remain unverified locally.
- **Prisma Schema:** `apps/api/prisma/schema.prisma` defines **49 models** and **38 enums** (including `PasswordResetToken`), retaining 24-character hex IDs (`VarChar(24)`) and exact integer INR paise (`BigInt` / `Int`).
- **Migrations:**
  - `20261130120000_initial_postgresql/migration.sql` (`88,232` bytes, UTF-8 without BOM).
  - `20261214120000_add_password_reset_token/migration.sql` (UTF-8 without BOM, adds `passwordresettokens` table + indexes + `users` FK).
- **Prisma Client:** `apps/api/src/config/prisma-client.ts` (`getPrismaClient`, `connectPrisma`, `disconnectPrisma`, `isPrismaReady`) uses `@prisma/client` + `@prisma/adapter-pg` with singleton caching and clean disconnect cleanup.
- **Prisma Services Implemented & Unit Tested (Mocked `PrismaClient`):**
  - `apps/api/src/services/prisma-identity.service.ts` (`PrismaIdentityService`)
  - `apps/api/src/services/prisma-organization.service.ts` (`PrismaOrganizationService`)
  - `apps/api/src/services/prisma-course.service.ts` (`PrismaCourseService`)
  - `apps/api/src/services/prisma-assessment.service.ts` (`PrismaAssessmentService`: create/publish assessments, start attempts, answer autosave & type validation, atomic submit + NFKC objective grading, manual grading, finalize grading, answer-key hiding)
  - `apps/api/src/services/prisma-certificate.service.ts` (`PrismaCertificateService`: completion eligibility evaluation, idempotent auto-issuance, revocation with audit log, public verification)
  - `apps/api/src/services/prisma-commerce.service.ts` (`PrismaCommerceService`: server-side pricing, cart, coupon quoting/redemption, idempotent checkout orders, Razorpay signature & raw-body webhook verification, atomic capture/enrollment fulfillment, refund eligibility, purchase history, and receipt ownership)
  - `apps/api/src/services/prisma-media.service.ts` (`PrismaMediaService`: Cloudinary upload grants, streamed upload verification, compensating cleanup on DB failures, enrolled student private download grants, asset metadata checks, safe two-phase deletion, and orphan reconciliation)
  - `apps/api/src/services/prisma-community.service.ts` (`PrismaCommunityService`: profiles, people search, follows/blocks, bidirectional connection uniqueness, posts/comments/cursor feed, communities + `LAST_OWNER` membership protection, conversations, message ordering/pagination/edit/delete, notifications/preferences, duplicate-safe reports, and realtime session/origin/persist-before-broadcast helpers)
  - `apps/api/src/services/prisma-jobs.service.ts` (`PrismaJobsService`: career/company profiles, job listing CRUD/transitions/duplication/search & cursor pagination, saved-job uniqueness, application submission/answers/withdrawal/optimistic-version status transitions, application notes/events, interview scheduling, and `PlatformGrant`-verified listing moderation + audit logging)
- **Live HTTP Routes:** **Still 100% Mongoose/MongoDB.** All 11 Express routers and the Socket.IO server (`community-realtime.ts`) remain on MongoDB/Mongoose until PostgreSQL integration tests pass against a live isolated PostgreSQL instance and route/controller cutover is wired.

---

## 2. Model-by-Model Migration Inventory

*Status taxonomy:* `Schema defined` | `Repository implemented` | `Service implemented` | `Unit tested` | `PostgreSQL integration tested` | `Routes switched` | `Fully migrated`

| Domain | Mongoose Models (47) | Prisma Models (49) | Migration Status | Notes & Remaining Work |
|---|---|---|---|---|
| **Identity & Auth** | `User`, `UserCredential`, `AuthSession`, `PlatformGrant`, `PasswordResetToken` (5) | `User`, `UserCredential`, `AuthSession`, `PlatformGrant`, `PasswordResetToken` (5) | **Unit tested** *(Routes still on MongoDB)* | `PrismaIdentityService` covers all 5 models; `prisma-identity.integration.test.ts` awaits live PG; routes await full cutover. |
| **Organizations & Audit** | `Organization`, `OrganizationMembership`, `OrganizationInvitation`, `AuditEvent` (4) | `Organization`, `OrganizationMembership`, `OrganizationMembershipRole`, `OrganizationInvitation`, `OrganizationInvitationRole`, `AuditEvent` (6) | **Unit tested** *(Routes still on MongoDB)* | `PrismaOrganizationService` covers org creation, membership roles, `listMembers`, `acceptInvitation`, `removeMember`, `LAST_OWNER`, and `createInvitation`. |
| **Courses & Media** | `Course`, `Lesson`, `Enrollment`, `LessonProgress`, `MediaAsset`, `MediaUploadIntent` (6) | `Course`, `CourseSection`, `CourseRequiredSection`, `CourseRequiredAssessment`, `Lesson`, `Enrollment`, `LessonProgress`, `MediaAsset`, `MediaUploadIntent` (9) | **Unit tested** *(Routes still on MongoDB)* | `PrismaCourseService` covers course create/publish/detail, enrollment, anti-fraud video heartbeat, and lesson completion; `PrismaMediaService` covers upload grants, verified uploads, private download grants, metadata, safe deletion & orphan cleanup. Section/lesson CRUD & route cutover pending. |
| **Assessments** | `Assessment`, `AssessmentQuestion`, `AssessmentAttempt`, `AssessmentAnswer` (4) | `Assessment`, `AssessmentQuestion`, `AssessmentQuestionOption`, `AssessmentAttempt`, `AssessmentAttemptQuestion`, `AssessmentAnswer` (6) | **Unit tested** *(Routes still on MongoDB)* | `PrismaAssessmentService` covers create/publish, attempts, autosave, objective/manual grading, finalization, and answer-key hiding. |
| **Completion & Certificates** | `CourseCompletion`, `Certificate` (2) | `CourseCompletion`, `Certificate` (2) | **Unit tested** *(Routes still on MongoDB)* | `PrismaCertificateService` covers eligibility, idempotent issuance, revocation, and public verification; QR PDF retains 75-byte Version 4 limit. |
| **Commerce & Payments** | `CartItem`, `Coupon`, `CouponRedemption`, `Order`, `Payment`, `Refund`, `WebhookEvent` (7) | `CartItem`, `Coupon`, `CouponCourse`, `CouponRedemption`, `Order`, `OrderItem`, `Payment`, `Refund`, `WebhookEvent` (9) | **Unit tested** *(Routes still on MongoDB)* | `PrismaCommerceService` covers cart, server pricing, coupons, orders, Razorpay checkout/webhooks, refunds, and history; admin/revenue queries & route cutover pending. |
| **Community & Messaging** | 12 models (`SocialProfile`..`SocialReport`) | 12 matching models | **Unit tested** *(Routes & Socket.IO still on MongoDB)* | `PrismaCommunityService` covers all 12 models + realtime session/origin/persist-before-broadcast helpers; HTTP/Socket.IO cutover awaits Jobs migration & live PG integration tests. |
| **Jobs & Recruitment** | 7 models (`JobCompanyProfile`..`JobInterview`) | 10 models (`JobCompanyProfile`..`JobInterviewInterviewer`) | **Unit tested** *(Routes still on MongoDB)* | `PrismaJobsService` covers all 10 models (listings, applications, saved jobs, interviews, notes, events, moderation); route cutover awaits live PG integration tests & controller wiring. |

---

## 3. Data-Migration Strategy (MongoDB -> PostgreSQL)

1. **Source & Target Schema Mapping:** Follow `docs/architecture/postgresql-migration-map.md` for all 47 Mongoose collections -> 49 Prisma tables, normalizing embedded arrays (`Course.sections`, `OrganizationMembership.roles`, `Order.items`, `AssessmentQuestion.options`) into relational child tables.
2. **ID Conversion:** Retain existing 24-character lowercase hexadecimal `ObjectId` strings verbatim as `VarChar(24)` primary/foreign keys so all existing API URLs, certificates, and client bookmarks remain valid.
3. **Relationship Preservation:** Import in strict topological order (`User` -> `Organization` -> `OrganizationMembership` -> `Course`/`CourseSection`/`Lesson` -> `Enrollment`/`LessonProgress` -> `Assessment` -> `Certificate`/`Order`/`Social`/`Jobs`) so every foreign key resolves.
4. **Duplicate & Null Normalization:** Pre-scan `users.emailNormalized`, `organizations.slug`, `certificates.certificateId`, and `webhookevents.(provider, eventId)` for case/null collisions before insert; convert MongoDB `undefined` vs `null` explicitly.
5. **Validation & Reconciliation:** After dry-run import into an isolated staging DB, verify row counts, sum of `Order.totalPaise` / `Payment.amountPaise`, and `Certificate` hashes between MongoDB and PostgreSQL.
6. **Rollback Strategy:** Keep MongoDB read-only during cutover window; if post-cutover verification fails, point `API` back to MongoDB before any irreversible writes diverge.
7. **Cutover Procedure:** Freeze writes (maintenance window) -> final MongoDB export -> `prisma migrate deploy` -> idempotent import script -> run smoke/integration checks -> switch `API` runtime to PostgreSQL -> monitor logs/health.

---

## Day 12 Audit Addendum (2026-12-14)

This addendum preserves the earlier sprint notes as historical context and records the current repository evidence. The earlier baseline counts and claims above are stale where they differ from this audit: the current schema has **59 Prisma models**, not 49; the 47 Mongoose model count remains correct. The status words used for future progress are exactly: **Not started**, **Schema defined**, **Service implemented**, **Unit tested**, **PostgreSQL integration tested**, **Runtime route migrated**, **Production verified**. “Fully migrated” and “Routes switched” from the historical table are not current status categories.

- Actual runtime state: all 11 mounted HTTP router areas still use the Mongo-backed application dependency graph. Socket.IO remains Mongoose-backed. Prisma services are not called from the inspected live route/controller graph.
- Actual PG test evidence: mocked Prisma unit suites exist. A local-only, database-name-guarded identity PostgreSQL integration suite exists but was not run. Organization/course integration suites in the repository are MongoDB tests. No other Prisma service has demonstrated live PostgreSQL integration here.
- Local environment investigation: `postgresql-x64-18` service is running; PostgreSQL 15 and 18 installations exist; `psql` is not on PATH. Docker executable exists but the daemon is unavailable. No DB connection, database inspection/change, migration, or environment edit was performed.
- The current inventory, service risk review, schema parity caveats, route matrix, safe ordering, integration plan, rollback constraints, and next task are recorded in [POSTGRES_CUTOVER_PLAN.md](POSTGRES_CUTOVER_PLAN.md).

Current domain evidence summary: identity, organization, course, assessment, certificates, commerce, media, community and jobs each have a Prisma service and mocked unit coverage; only identity has a PostgreSQL integration suite present, not executed. No domain is runtime migrated or production verified. Field-by-field Mongoose/Prisma parity, PostgreSQL constraint/index parity and migration SQL validation remain open; similar model names do not establish parity.

### Day 14 Provisioning Gate (2026-12-15)

PostgreSQL 18.6 is running locally on port 5433 and accepts loopback TCP. The server binds to all interfaces; inspected `pg_hba.conf` host rules are loopback-only SCRAM. Windows Firewall profiles are enabled with default inbound blocking, but policy enumeration is incomplete/GPO-controlled. Do not treat this as complete isolation proof. The exact `learnsphere_identity_test` database and `learnsphere_test` role have not been checked because secure administrator authentication was unavailable. No database object was created, migration was run, or integration test was executed. Provisioning is blocked pending secure admin access, exact-name checks, and operator confirmation of instance/firewall posture. See [POSTGRES_CUTOVER_PLAN.md](POSTGRES_CUTOVER_PLAN.md).

### Day 14 Continuation Evidence (2026-12-15)

- PostgreSQL 18.6, service `postgresql-x64-18`, and SCRAM-SHA-256 configuration were reverified.
- The operator reported provisioning `learnsphere_test` and `learnsphere_identity_test`, but this integrated session has no catalog or migration evidence and did not receive a non-secret result summary.
- No migration deployment, migration status, or database integration pass is claimed.
- Prisma schema generation and `npm.cmd run verify` pass.
- Added genuine PostgreSQL integration suites:
  - `apps/api/test/integration/prisma-identity.integration.test.ts`
  - `apps/api/test/integration/prisma-organization.integration.test.ts`
  - `apps/api/test/integration/prisma-course.integration.test.ts`
- The suites are still **not PostgreSQL integration tested** until they execute against and pass on the dedicated local database.
- Confirmed safe fixes:
  - duplicate pending invitations are rejected;
  - accepted invitation membership role bindings replace stale roles;
  - published courses require active organization membership;
  - course enrollment requires active organization membership;
  - Prisma clients are isolated by connection URL.
- Full verification: 105 API tests pass, 46 frontend tests pass, 147 OpenAPI paths / 175 operations validate, and production builds pass.
- Remaining blocker: receive the test script's non-secret exit-code summary and run migrations plus all three PostgreSQL suites through the same dedicated database URL.

### Final Execution Result (2026-12-15)

- Test-role authentication succeeded (`learnsphere_test` to `learnsphere_identity_test`).
- Migration deployment failed with Prisma `P3009`.
- Prisma reported that `20261130120000_initial_postgresql` started on 2026-12-14 and is marked failed.
- No migration status or original migration log was returned for this session.
- Migration status and all three PostgreSQL suites were skipped after deployment failure.
- No migration history was modified or reset.
- Identity, Organization, and Course remain **Unit tested**, not **PostgreSQL integration tested**.
- No live Express route or Socket.IO dependency was migrated.
- The next milestone is read-only diagnosis of the failed migration record, followed by a safe redeployment decision only after the target database is confirmed isolated and the failure is understood.

### Day 14 Index Correction Status (2026-12-15)

- The initial migration source was corrected for the reported `42P17`: a `text[]`-specific immutable join helper replaces the STABLE `array_to_string` call in the job search index.
- Search configuration, weights, GIN access method, and partial predicate are preserved.
- Code-level review and repository verification passed; the correction has **not** been applied to PostgreSQL, and PostgreSQL integration results remain unverified.
- The isolated database remains partially migrated with `P3009`; database recovery is still pending an approved isolation/recovery decision.
