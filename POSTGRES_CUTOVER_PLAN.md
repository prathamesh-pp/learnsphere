# LearnSphere PostgreSQL Cutover Plan

> **Historical audit.** This plan records a pre-cutover repository state and is retained for provenance. Its runtime inventory is superseded: the application route graph uses Prisma/PostgreSQL, and MongoDB/Mongoose source and tests have been removed.

**Audit date:** 2026-12-14
**Branch observed:** `FE` (tracking `origin/FE`)
**Scope:** repository and local environment inspection only. No routes, database configuration, credentials, migrations, or databases were changed by this audit.

## Status vocabulary

Use these exact lifecycle categories when reporting domain progress: **Not started**, **Schema defined**, **Service implemented**, **Unit tested**, **PostgreSQL integration tested**, **Runtime route migrated**, **Production verified**. They describe milestones, not mutually exclusive states. A later state requires evidence for each preceding step. Mocked Prisma tests count only as unit tests. A service file alone does not mean a runtime domain is migrated.

## Current architecture and evidence

The API currently starts through `connectDatabase` in `src/config/database.ts`, which connects Mongoose, checks Mongo indexes/transaction topology, and gates health readiness on MongoDB. `app.ts` mounts 11 HTTP router areas and global session, authorization, and rate-limit middleware that still use Mongoose. `community-realtime.ts` authenticates against Mongoose sessions/users and accesses Mongoose conversation, relation, message, and notification models. Prisma is separately configured through the `pg` adapter and has generated schema/migration artifacts, but the inspected Express router/controller graph does not instantiate or call the nine Prisma domain services.

`apps/api/prisma/schema.prisma` currently defines **59 Prisma models**. The Mongoose model layer defines **47 models** across 28 model files plus the jobs model module (including multi-model community/media files). These counts are model definitions, not route counts. `rg -l mongoose apps/api/src` finds 45 production source files with a direct Mongoose import/reference; that includes model declarations and configuration and is a source-file measure, not 45 independent runtime features. The runtime inventory below identifies the dependency by domain and operation.

## MongoDB production runtime dependency inventory

All entries below are production runtime code, not test-only dependencies. Common model operations include Mongoose `find`/`findOne`/`findById`, `create`, updates, deletes, `exists`, and population/lean reads. Service-specific operations are noted.

| Runtime area and files | Models / operations | PostgreSQL replacement and blockers |
|---|---|---|
| Startup and readiness: `src/config/database.ts`, `src/main.ts`, `src/server.ts`, `src/controllers/health.controller.ts` | Mongoose connect/disconnect, required index inspection, replica-set transaction readiness, health status | `prisma-client.ts` exists; startup, dependency health shape, graceful shutdown, and deployment configuration remain Mongo-based. |
| Authentication and sessions: `src/controllers/auth.controller.ts`, `src/services/auth.service.ts`, `session.service.ts`, `middleware/auth.middleware.ts`, `auth-rate-limit.middleware.ts`, `src/routes/auth.routes.ts` | User, credential, session, reset token, platform grant; atomic registration/recovery, session lookup/rotation/revocation, auth throttling | `PrismaIdentityService`; route/controller and resolver injection; session revocation must be shared with Socket.IO. |
| Organization and tenant access: `src/services/organization.service.ts`, `platform-authorization.service.ts`, `organization-authorization.middleware.ts`, organization routes/controller | Organization, membership/roles, invitations, audit events; transactional invite acceptance and last-owner checks | `PrismaOrganizationService`; authorization middleware and audit write need the same PostgreSQL transaction/source. |
| Course studio, discovery, enrollment, progress: `src/services/course.service.ts`, `marketplace.service.ts`, course routes/controller, `course-authorization.middleware.ts` | Course, Lesson, Enrollment, LessonProgress; nested curriculum order updates, publication, progress writes, aggregation of lesson duration, search/pagination | `PrismaCourseService` covers a subset; curriculum CRUD, market discovery/aggregation, and all controller/middleware query behavior remain. |
| Assessments: `src/services/assessment.service.ts`, assessment routes/controller | Assessment/question/attempt/answer; transaction-wrapped attempts, answer writes and aggregation/grading | `PrismaAssessmentService`; compare attempt ordering, deadlines, concurrency/attempt limits, and error mapping before route switch. |
| Completion and certificates: `src/services/certificate.service.ts`, certificate routes/controller | CourseCompletion, Certificate; transactional eligibility, issue/revoke, audit, verification | `PrismaCertificateService`; verify policy parity, idempotency, public lookup, and PDF/QR/controller wiring. |
| Commerce and payments: `src/services/payment.service.ts`, marketplace routes, payment routes/controller, webhook router | Cart, Coupon/Redemption, Order, Payment, Refund, WebhookEvent; provider verification, webhook dedupe, multi-record fulfillment/refunds | `PrismaCommerceService`; provider network side effects cannot be inside DB transactions; webhook retries, coupon races, enrollment consistency and refunds need live tests. |
| Media: `src/services/media.service.ts`, media routes exposed through course routes/controller | MediaAsset, MediaUploadIntent, Course/Lesson; storage provider calls, aggregation, attachment/detachment, delete and cleanup | `PrismaMediaService`; reconcile external object storage with DB state and port scheduled/manual cleanup invocation. |
| Community HTTP: `src/controllers/community.controller.ts`, `src/services/community.service.ts` (community operations currently in controller and Mongoose service), community routes | Social profiles/relations/posts/comments, communities/memberships, conversations/members/messages, notifications/preferences/reports; `mongoose.startSession()` member-removal transaction | `PrismaCommunityService`; current controller also directly performs a community transaction, requiring service/controller replacement and audit parity. |
| Community Socket.IO: `src/realtime/community-realtime.ts` | AuthSession/User/ConversationMember/SocialRelation/SocialMessage/Conversation/SocialNotification; authorization checks, message/read writes and notification upsert | Prisma community realtime helpers exist but adapter is not wired; socket connection auth, origin, block/member checks, persist-before-broadcast and periodic revocation need parity. |
| Jobs and recruitment: `src/modules/jobs/jobs.model.ts`, `jobs.service.ts`, controller and `jobs.routes.ts` | Company profile, listing, application, question/answer, event/note/interview/saved job, plus audit/notification; transaction and optimistic `mutationVersion`/`version` transitions | `PrismaJobsService`; port controller, permissions, audit/notification integration and status transition semantics. |

**Runtime dependency count:** 11 of 11 mounted HTTP router areas still depend on the Mongo-backed runtime graph; the separately mounted Socket.IO feature is also Mongo-backed. Cross-cutting startup/readiness, identity/session middleware, tenant authorization and rate-limit storage also remain Mongo dependent. Tests under `apps/api/test` are not included in this production count. Existing Mongo integration tests are test-only and target an explicitly configured Mongo replica set.

### Direct Mongo-specific behavior to preserve or deliberately replace

- `ObjectId` identifiers are 24-character hex values; Prisma uses `VarChar(24)` identifiers. Keep current external IDs through import and validate every reference.
- Mongoose schemas and indexes carry defaults, validation, timestamps and often sparse/partial/TTL/unique indexes. PostgreSQL constraints, partial indexes, enum checks and expiry cleanup must be verified against migration SQL; a Prisma field with the same name is not sufficient parity.
- Embedded arrays/documents in Mongoose (membership roles, course curriculum/requirements, assessment options, order items, job arrays/answers and provider metadata) are represented by join tables, scalar arrays or JSON in Prisma. Define deterministic order, null/absent normalization and round-trip mapping for each.
- Mongo transactions are used across auth/session, organization, course, assessment, completion, payment, media and jobs flows. PostgreSQL transaction boundaries and isolation/locking behavior differ. Unique constraints plus conditional updates should arbitrate concurrency; never carry external provider I/O into a retried transaction.
- Mongoose aggregation is present for marketplace listing/course duration and media/course recalculation. Replace with SQL/Prisma aggregates and confirm sort/tie-break, filters and counts.
- Mongo TTL cleanup and explicit cleanup/reconciliation must become PostgreSQL scheduled jobs or an equivalent reliable process; SQL does not automatically expire rows.
- Soft-deleted, revoked, archived and status-bearing records have domain-specific visibility rules. Preserve them rather than translating them to cascade deletes.

## Schema parity findings

Top-level domain coverage exists for the current Mongoose domains. The larger Prisma count reflects relational decomposition (for example sections, ordered assessment options/attempt questions, coupon course joins, and job application child records), not 12 additional business domains. This is not proof of complete field parity.

Confirmed parity work / risks from schema shape and query patterns:

1. Complete a field-by-field comparison of all 47 Mongoose definitions against their Prisma counterparts, including optionality, defaults, timestamps, string length/precision, enum values, array order, JSON shape, and deletion behavior. The current historical readiness matrix groups fields by domain and is not a field-level sign-off.
2. Validate partial/sparse and TTL indexes from `REQUIRED_INDEXES` against Prisma migrations. Prisma schema syntax does not represent every PostgreSQL partial index; migration SQL may need explicit index definitions and drift checks.
3. Validate tenant ownership in the database. Many services scope reads/writes by `tenantId`/organization in application logic; simple foreign keys to independent IDs do not by themselves guarantee that a child, course, lesson, enrollment, application, or audit row belongs to the same tenant.
4. Validate relation delete actions and null/absent semantics. Mongo documents may omit optional fields, while PostgreSQL distinguishes nullable columns; `Restrict`, `SetNull`, and `Cascade` choices can change behavior and data retention.
5. Validate JSON/scalar array use and sorting semantics for course content, assessment answer/question order, job listing arrays, and provider payloads. Normalize ordering when behavior depends on list order.
6. Validate monetary ranges and conversion between JavaScript numbers and Prisma `BigInt` paise; preserve integer INR paise with safe bounds.
7. Verify migration SQL matches the current 59-model schema and all current migrations, including the untracked password reset migration. This audit did not run Prisma commands or a database migration.

No missing top-level Prisma domain was identified from the model inventory. A field-by-field parity report remains a blocker; do not describe schema parity as complete until it is produced and tested against real source documents.

## Nine Prisma service audit

All nine files are implemented code and several have extensive mocked tests. None is called from the inspected live router/controller graph. The tests named `prisma-foundation` and `prisma-day6` through `prisma-day11` exercise mocked clients; they do not establish PostgreSQL behavior. The existing `prisma-identity.integration.test.ts` is a genuine PostgreSQL-targeted suite guarded to local database `learnsphere_identity_test`, but it was not run in this audit. Organization/course integration test files found in the repository use MongoDB/Mongoose and are not Prisma PostgreSQL integration coverage.

| Service | Implemented operations and audit findings | Status / material blockers |
|---|---|---|
| `prisma-identity.service.ts` | Register/login, current user, platform permission, password recovery/reset, auth/CSRF sessions, rotation/revoke, TOTP/recovery codes. Uses transactional writes and DB uniqueness; password recovery includes email provider side effect. | **Unit tested**; PG test suite exists but was not executed; route/controller/auth middleware not wired. Confirm concurrent reset-token single use, session rotation/revocation, MFA replay and rate limits in PostgreSQL. |
| `prisma-organization.service.ts` | Organization/membership roles, invitations, acceptance, member listing/removal and last-owner protection; multi-row operations use transactions/conditional updates. | **Unit tested**; tenant middleware and audit parity/cursor behavior need integration tests; route not wired. Last-owner concurrency needs real DB race test. |
| `prisma-course.service.ts` | Course creation/publication/detail, enrollment, video progress and lesson completion. | **Unit tested**; partial parity: no complete curriculum CRUD or marketplace discovery service; progress/completion constraints, preservation on edits and interactions with certificates/assessment/commerce need integration and cross-domain design. |
| `prisma-assessment.service.ts` | Create/publish, attempts, answer autosave, objective/manual grading, finalization and answer-key hiding. Transactional writes and guarded state checks present. | **Unit tested**; test concurrent attempt limits, simultaneous answer/submit, deadline boundaries and grading idempotency on PostgreSQL; no runtime adapter. |
| `prisma-certificate.service.ts` | Completion reevaluation, idempotent issuance, revocation/audit, verification. | **Unit tested**; unique issuance race, eligibility consistency with progress/assessment, revoke/issue races, certificate rendering parity and route wiring remain. |
| `prisma-commerce.service.ts` | Cart/quote/order, coupon redemption, checkout verification, webhook handling, capture/fulfillment, refunds/history. Uses DB transactions, event dedupe and conditional updates in the payment path. | **Unit tested**; highest-risk blocker: concurrency and idempotency must be validated against PostgreSQL and provider retries; coupon caps, duplicate webhook/capture, order-payment-enrollment atomicity and refund/use races require real DB tests. No live routes. |
| `prisma-media.service.ts` | Upload intents/grants, provider metadata verification, private student access, asset deletion and pending cleanup reconciliation. Uses compensating cleanup around external storage and transactional state changes. | **Unit tested**; DB/provider crash windows and repeated cleanup need integration/fault tests; scheduled reconciliation is not wired to runtime; no routes. |
| `prisma-community.service.ts` | Profiles, relations/blocking, feeds/posts/comments, communities/members, conversations/messages, notifications/preferences/reports and realtime helpers. Extensive authorization and transaction/unique handling. | **Unit tested**; verify block/membership races, last owner, message authorization and persist-before-broadcast; Socket.IO remains separate Mongoose implementation. |
| `prisma-jobs.service.ts` | Profiles, company/listings, listing status/version, search/cursors, saved jobs, applications, answers, transitions, notes/events/interviews and moderation/audit. Transactional status changes and optimistic version checks. | **Unit tested**; validate SQL cursor filtering, duplicate application races, listing/application transition races, recruiter tenant permissions and moderation/audit atomicity; controller not wired. |

Service-level cross-cutting gaps: no end-to-end evidence that every Mongoose operation has a corresponding Prisma operation; no real PostgreSQL concurrency suite for eight domains; no production route injection, centralized DB error mapping, end-to-end audit comparison, job scheduling registration, or rollback/reconciliation rehearsal. Explicit database transactions do not automatically make external email, payment, or Cloudinary calls atomic.

## Router and runtime cutover matrix

| Router/area | Current database | Prisma service | Missing work | Cutover readiness |
|---|---|---|---|---|
| Auth (`auth.routes.ts`, authenticated router) | MongoDB | Identity | Adapt controller, resolver, cookies/CSRF, throttling and readiness; PostgreSQL identity integration suite | Service implemented; runtime not migrated |
| Marketplace (`marketplace.routes.ts`) | MongoDB | Commerce + Course | Port aggregate/search filters, course cards, pricing and pagination; coherent reads with enrollment/cart | Not ready |
| Organization | MongoDB | Organization | Port controller and authorization middleware; invite/email/audit behavior; race tests | Not ready |
| Course | MongoDB | Course + Media | Curriculum CRUD, route validation, authorization, media and progress wiring; cross-domain transaction choices | Not ready |
| Assessment | MongoDB | Assessment | Port controller, preserve API shape and state/error semantics; PG concurrency tests | Not ready |
| Certificate | MongoDB | Certificate | Port controller/PDF path and authorization; completion integration | Not ready |
| Payment | MongoDB | Commerce | Separate provider effects from transactions; webhook raw body/signatures; fulfillment/refund tests | Not ready |
| Razorpay webhook | MongoDB | Commerce | Preserve raw bytes/signature and idempotent event dedupe; retry-safe fulfillment | Not ready |
| Community | MongoDB | Community | Replace controller direct Mongo operations, middleware and audit behavior | Not ready |
| Jobs | MongoDB | Jobs | Replace jobs controller/router service calls; permissions, notifications and audit | Not ready |
| Health | MongoDB | Prisma client readiness | Change dependency readiness only when runtime DB changes; update OpenAPI and startup diagnostics | Not ready |
| Socket.IO | MongoDB (not an Express router) | Community + Identity | Wire Prisma session/user checks, membership/block checks, atomic persistence/notification and revocation | Not ready |

The eleven mounted HTTP areas are auth, marketplace, organization, course, assessment, certificate, payment, webhook, community, jobs and health. Health is included in the 11; `authenticated.router.ts` is shared middleware, not a twelfth business router.

### Safe vertical slices and dependency order

1. **Prepare test evidence and schema parity:** inspect migrations, map all fields/indexes and tenant constraints; provision/verify an isolated local test database outside this audit; run migrate deploy only against that verified test database in a later authorized development task.
2. **Identity foundation:** make startup and health support explicit DB injection; wire auth resolver/controller and identity routes as a cohesive slice. Include revocation behavior used by sockets. Do not split session reads from credential/session writes across databases.
3. **Organizations and authorization:** migrate organization routes and tenant middleware together. Course/job authorization must consume the same membership source.
4. **Course studio and learning:** migrate course/curriculum and progress operations; ensure enrollment and completion policy semantics. Do not route progress writes to a second database.
5. **Assessments then certificates:** assessments depend on course/enrollment; certificates depend on progress and assessments. Keep completion calculation and certificate issuance atomic/idempotent where feasible.
6. **Commerce/payment fulfillment:** after course enrollment semantics are stable, switch cart/order/payment/webhook as one workflow slice. Provider calls use an outbox/retry design or explicit compensating workflow; do not dual-write.
7. **Media:** migrate DB metadata/intent/cleanup with the related course/lesson route and a tested reconciliation worker; external object storage remains a separate consistency boundary.
8. **Community HTTP then realtime:** migrate shared authorization/session dependencies, community/message writes, then Socket.IO. Preserve persisted-before-broadcast behavior and session revocation.
9. **Jobs and recruitment:** migrate after organization permission/identity foundations; listing moderation, applications, events and notifications must remain transactionally coherent.
10. **Cutover and retire Mongo:** rehearse import/reconciliation, write freeze, health/monitoring, rollback decision point, and only then remove Mongo runtime configuration in a separate approved release.

Independent initial slices can be tested and reviewed separately, but shared auth, organization membership, enrollment, completion, payment fulfillment, and realtime session state must switch as complete workflows. No dual writes.

## PostgreSQL integration environment recommendation

Observed on this Windows host:

| Option | Cost | Observed state / fit | Isolation and risks |
|---|---|---|---|
| Existing native PostgreSQL | ₹0 | Windows service `postgresql-x64-18` is **Running**; PostgreSQL 15 and 18 directories exist; `psql` is not on PATH. Listener/database ownership was not verified. | Best next candidate after the owner confirms service contents and dedicates a new local test database. Do not point tests at an existing/unknown database. Use a least-privileged test role, local-only URL and unique DB name. No service was started/stopped and no DB was contacted or changed. |
| Docker PostgreSQL | ₹0 | `docker.exe` exists but daemon pipe is unavailable; Docker config access was denied. | Strong disposable isolation when daemon is intentionally enabled; presently unavailable, and changing service/config is outside this audit. |
| Free hosted PostgreSQL provider | ₹0 tier may be available, but not used or verified | No provider account/resource was investigated or created. | Network/account exposure and accidental production-data risk; avoid for the first integration suite. Never use production Neon. A later isolated ephemeral resource needs explicit endpoint/database identity checks and secret handling. |

**Recommendation:** prefer the already-running native PostgreSQL 18 service only after confirming its local listener and existing databases with the machine owner and creating/using a dedicated `learnsphere_*_test` database and restricted role. This audit intentionally did not inspect database contents, connect, create a database, run Prisma migrations, or modify environment variables. If the running instance cannot be safely isolated, use disposable Docker PostgreSQL after the daemon is available; do not fall back to production Neon.

## PostgreSQL integration test strategy

Each test suite should target only an explicitly allowlisted local test database; fail closed on host, database name, SSL/URL shape, or missing configuration. Apply committed migrations to a clean disposable test DB first. Use unique fixtures, `finally` cleanup, and truncation only inside a disposable database explicitly created for tests. Verify cleanup also after injected failures. Never run these suites against production or an unknown local database. Add at least two concurrent workers for race cases and assert persisted rows and event/audit counts, not only HTTP status.

| Area | Success case | Failure/security case | Concurrency case | Constraints to assert | Cleanup |
|---|---|---|---|---|---|
| Registration/login | Register, login and resolve current user | duplicate normalized email, bad password, inactive user | two registrations same email | unique normalized email, credential/user FK | delete fixture user and dependent rows |
| Sessions/revocation | rotate token, CSRF and logout | old/revoked/expired token rejected | concurrent rotate/revoke | unique token hash, expiry/revocation predicates | delete sessions/user |
| Recovery | issue and consume reset token | invalid, expired, replayed token; email errors do not leak account | consume same token twice | unique token hash, single-use conditional update | delete token and user |
| MFA | setup, confirm, recovery code | invalid/replayed TOTP, recovery code replay | simultaneous recovery-code use | one credential/user; atomic code consumption | remove MFA credential state |
| Organizations/invitations | create org, invite, accept, role change | unauthorized role change, expired/wrong-email invite | concurrent owner removal / invitation accept | membership uniqueness, token uniqueness, last-owner rule | delete org and fixture users |
| Courses/publishing | create curriculum and publish valid course | cross-tenant access, invalid publish policy | concurrent publish/edit/reorder | course/lesson FK, tenant ownership, ordered unique positions | remove dependent learning rows |
| Enrollment/progress | enroll and preserve completed lesson progress | duplicate enrollment, unauthorized heartbeat | duplicate enroll; progress update vs lesson edit | unique enrollment/progress keys, monotonicity/policy | delete enrollments and progress |
| Assessments | attempt, autosave, submit and grade | expired/closed attempt, hidden answer key | attempt-limit race; save vs submit | attempt uniqueness/limits, answer FK, state predicates | delete attempts/answers |
| Completion/certificates | eligibility and single certificate issue | incomplete requirements, revoked certificate | concurrent completion/reissue | unique certificate/completion constraints | delete certificates/completions |
| Cart/coupons/orders | quote and create order | invalid/expired coupon, cross-user receipt | per-user/global coupon cap races | unique cart item/order idempotency/redemption keys | delete order/payment/redemptions/cart |
| Payments/webhooks/refunds | verify capture and fulfill enrollment | bad signature/amount/currency, duplicate event, ineligible refund | same webhook and capture concurrently | unique provider event/payment refs; atomic fulfillment | remove test payments/orders/enrollments |
| Media | upload intent, asset attach/download/delete | metadata mismatch, unauthorized private access | confirm/delete/reconcile races | unique provider asset/intent state and FK | remove DB rows and test storage objects |
| Community/connections | follow/connect, post/comment, join, message | blocked member, non-member access, last owner | connection/join/last-owner races | relation direction uniqueness, membership, dedupe keys | delete conversations, community and social fixtures |
| Messaging/Socket.IO | authorized send/read and persisted broadcast | revoked session, wrong origin, non-member, block | revoke during send; duplicate message/event | member/FK/dedupe constraints | close sockets, remove messages/notifications |
| Jobs/applications | publish, apply, recruiter transition/interview | unauthorized tenant recruiter, invalid transition | duplicate application and competing status versions | unique listing/candidate, state/version checks | delete applications/events/listings/org fixtures |
| Recruitment permissions/moderation | grant-backed moderation with audit | missing/revoked platform grant; wrong tenant | simultaneous approve/reject | grant and audit references, conditional status version | remove audit/job fixtures |

Prioritize identity/session revocation, tenant ownership, last-owner protections, assessment submission, coupon/payment/webhook fulfillment, refund races, Socket.IO authorization, and job transition races before broad happy-path coverage.

## Rollback, consistency and remaining blockers

- A post-cutover rollback to Mongo is safe only before PostgreSQL accepts writes that Mongo will not receive. Without dual writes (which are prohibited), define a write freeze/decision point and reconcile any PostgreSQL writes before routing back. A simple connection-string switch after divergent writes loses data.
- Take verified, encrypted backups and rehearse restore/import against an isolated staging copy. Preserve source IDs. Compare counts and domain invariants (enrollments/progress, order/payment totals, coupon usage, certificates, messages, applications and audit events) before traffic switch.
- Make import idempotent with checkpoints, deterministic child ordering, explicit null/default mapping and conflict reports. Validate every FK and uniqueness collision before importing. Do not run a real data migration as part of route work.
- Blockers: field/index parity sign-off; migration SQL validation against a clean real PostgreSQL instance; PG integration coverage for eight services; test environment identity/isolation; complete service-operation parity (especially course curriculum/discovery); actual route/controller/middleware cutover; Socket.IO migration; runtime startup/health/cleanup worker changes; and cutover/rollback rehearsal.

## Recommended next task

Create an isolated local PostgreSQL test database and restricted test role only after confirming that the existing PostgreSQL 18 service can be safely reused. Then run the current identity integration suite against that allowlisted database and add real PostgreSQL integration suites for organization and course. Do not migrate a live route until migration deploy, identity/session behavior, tenant authorization, and rollback boundaries have verified evidence.

---

## Day 13 Local PostgreSQL Verification Addendum (2026-12-15)

This was a read-only inspection. No database connection, catalog query, database/user creation, migration, integration test, service change, or environment edit was performed. Service/configuration file reads required an approved elevated read-only command after the sandbox denied access.

### Installation, service and connectivity

- Exactly one matching PostgreSQL Windows service was reported: `postgresql-x64-18`, **Running**, **Automatic**. PostgreSQL installation directories for both versions **15** and **18** exist. No second PostgreSQL service was reported.
- PostgreSQL 18 command-line binaries are available under `C:\Program Files\PostgreSQL\18\bin`, but they are **not on PATH**. `psql`, `pg_isready`, and `createdb` report version **18.6** when called by full path.
- The PostgreSQL 18 configuration reports `port = 5433` and `listen_addresses = '*'`. `pg_isready -h 127.0.0.1 -p 5433` reports **accepting connections**, and a TCP-only local probe succeeds. The earlier probe of port 5432 was aimed at the wrong port. This verifies a listening local endpoint, not database login, authorization, or database contents.
- The active `pg_hba.conf` host rules inspected allow all database/user names from `127.0.0.1/32` and `::1/128` using `scram-sha-256`; replication rules are also loopback-only. No remote host authentication rule was found. The server still binds to all interfaces, so firewall/interface exposure is not independently verified. The service is auto-starting and local, but the available evidence does not prove it is a disposable development-only instance.
- Authentication is password-based SCRAM for local TCP. Whether the current Windows account has a PostgreSQL login, database creation privilege, or ownership of any existing database was deliberately not tested. Database names and contents were not listed or accessed.

### Isolation decision

**Do not create the test database yet. Safe isolation is not proven.** Loopback SCRAM and the test suite’s database-name guard are positive safeguards, but the service may contain existing databases and this audit did not inspect their names, owners, or roles (the task prohibited access). Nor did it establish the current user’s privileges. A separate database and restricted role would be the appropriate isolation boundary; provisioning them must be an explicitly authorized next action performed only after a local operator confirms the target instance and isolation. No existing DB should be repurposed.

### Identity test command and test behavior

The suite requires `PG_IDENTITY_TEST_URL` and rejects non-local hosts or any database name other than `learnsphere_identity_test`. It does not run migrations. It assumes the schema has already been applied. It creates uniquely named users and, in `after`, removes only those test users’ sessions, credentials and user records; it does not issue `DROP`, `TRUNCATE`, database-wide delete, or reset commands. Cleanup is scoped by generated test email addresses.

After an authorized operator has provisioned the dedicated database and role and the ordered migrations have been applied to that empty database, the intended PowerShell command is:

```powershell
# Set PG_IDENTITY_TEST_URL in this process to the approved loopback test endpoint.
npm.cmd run test:integration:postgres --workspace @lms/api
```

Configure the endpoint locally with the restricted test role; do not save credentials in project `.env` files or paste them into logs. The command above was not run. `LMS_INTEGRATION_MONGODB_URI` remains only for the existing Mongo integration tests. The project has no `PG_5432_LISTENING` runtime guard; the new `pg_isready` observation is a one-time port 5433 probe. Prisma migration config reads `DATABASE_URL`; the identity test reads `PG_IDENTITY_TEST_URL` independently.

### Migration path and safety review

There are two ordered migration directories: `20261130120000_initial_postgresql` and `20261214120000_add_password_reset_token`. The first creates the initial PostgreSQL schema (types, tables, indexes and foreign keys); the second additively creates the password reset token table, indexes and user foreign key. A static scan found no `DROP`, `TRUNCATE`, or destructive `ALTER ... DROP` statement in either SQL file. This supports applying them to a **fresh empty** test database in order; it does not prove successful application or schema parity, because neither was executed here.

`prisma.config.ts` supplies `DATABASE_URL` for Prisma CLI migration operations. No `DIRECT_URL` setting is present. `db:deploy` maps to `prisma migrate deploy`; runtime `PrismaPg` uses the URL passed to `getPrismaClient`. Do not run migrations until the target database name/host/role are verified. To prepare the suite later, set the process-local `DATABASE_URL` to the same dedicated test endpoint for `npm.cmd run db:deploy --workspace @lms/api`, then use `PG_IDENTITY_TEST_URL` for the test command. Do not point either variable at an unknown database, MongoDB, or production Neon.

### Exact next action requiring approval

An authorized local database operator must approve and perform a separate provisioning step: confirm the running PostgreSQL 18 instance is the intended local test host, create a **new** `learnsphere_identity_test` database owned by a restricted dedicated role (without changing or repurposing existing databases), and provide the resulting local connection details through a secure local mechanism. Until that approval/provisioning is complete, stop; do not run migration or test commands. Afterward, verify the URL passes the suite’s localhost/database-name guard, apply the two migrations to that new empty database, then run the command above and report its result.

## Day 14 PostgreSQL Index Correction (2026-12-15)

- The reported PostgreSQL `42P17` blocker was traced to the STABLE `array_to_string(anyarray, text)` call in the job-listing GIN index expression.
- The initial migration source now defines an immutable, `text[]`-specific join helper before creating the index. The `simple` configuration, title/skills/description weights A/B/C, GIN method, and `PUBLISHED` predicate are unchanged.
- The correction and comparison/catalog integration tests have passed code-level review. The PostgreSQL integration tests have not run, and the corrected migration has not been deployed or tested against PostgreSQL.
- The isolated test database still has a failed, partially applied initial migration (`P3009`). Do not retry, resolve, reset, or otherwise recover it without a separate approved recovery plan.

---

## Day 14 Provisioning Gate Update (2026-12-15)

The Day 14 request authorizes provisioning of a new local test DB/role, but required preconditions were not met. Work stopped before any database login or database-object command.

- **Git:** branch remains `FE`; pre-existing modified/untracked work is preserved. Only this roadmap and the readiness/status documents received this audit update.
- **Service:** `postgresql-x64-18` remains Running/Automatic; PostgreSQL 18.6; port 5433 accepts local TCP. No service state changed.
- **Firewall:** all three Windows Firewall profiles report Enabled with `BlockInbound,AllowOutbound` defaults; no inbound rule matching local port 5433 appeared in `netsh` output. PowerShell rule enumeration was access denied and the elevated query did not complete; profiles report GPO-controlled rules. Treat inbound firewall status as **not fully verified**. PostgreSQL binds to all interfaces, although inspected host authentication entries accept only loopback addresses with SCRAM. Safest correction for a shared local instance is to bind the intended test instance to loopback and verify effective firewall policy, but do not change this service without an operator checking dependent apps and approving the change.
- **Admin/target checks:** no secure admin credential or interactive password-prompt channel was available. No password was guessed. The exact database and role existence checks were therefore not performed, and the current Windows user's PostgreSQL privileges are unknown. Per the stop conditions, role/database creation, migrations, and tests were not attempted.
- **Status:** Identity, Organization and Course remain **Unit tested** (mocked Prisma) for PostgreSQL evidence purposes; none is **PostgreSQL integration tested** by this task. No runtime route migrated; no production verification.
- **Next action:** an operator must provide secure interactive PostgreSQL administrator access (not through chat) and verify the target names do not already exist. If absent and the instance isolation is accepted, create only the restricted `learnsphere_test` role and new `learnsphere_identity_test` database. Then use process-scoped local `DATABASE_URL` for `db:deploy`, verify migration status/schema, set process-scoped `PG_IDENTITY_TEST_URL`, and run identity tests. Add and run Organization/Course integration suites only after the database is safe and migrations pass.

No migration or integration result is claimed for Day 14. The precise blocker is missing secure administrator authentication and unverified target-name existence, compounded by firewall-rule visibility limits.

---

## Day 14 Continuation Update (2026-12-15)

The operator reported that `learnsphere_test` and `learnsphere_identity_test` were provisioned and that an execution script ran, but no non-secret result line or authenticated database evidence was returned to this session. Consequently, no migration or PostgreSQL integration result is confirmed.

### Completed safely

- `FE` remains the current branch; existing modified and untracked work was preserved.
- PostgreSQL 18.6 remains the running local instance on port `5433`.
- SCRAM-SHA-256 host and local authentication rules remain active and no `trust` rule was found.
- A strict PostgreSQL test URL helper now accepts only `127.0.0.1:5433/learnsphere_identity_test` with username `learnsphere_test`.
- Genuine PostgreSQL integration suites were added for Identity, Organizations, and Courses.
- The Organization service now rejects a still-pending, unexpired duplicate invitation and replaces role bindings atomically when a previously left member accepts a later invitation.
- Published Course retrieval now requires active organization membership.
- Course enrollment now rejects an actor without active organization membership.
- Prisma clients are cached per connection URL and disconnect correctly.
- Identity integration coverage was extended with password-reset expiry and single-use reset scenarios.
- Added focused package scripts for Identity, Organization, and Course PostgreSQL suites.
- API unit tests, Frontend tests, OpenAPI validation, production builds, TypeScript checks, and `git diff --check` pass.

### Database evidence still blocked

- Migration deployment is not confirmed.
- Migration status and resulting schema constraints are not confirmed against `learnsphere_identity_test`.
- Identity, Organization, and Course PostgreSQL suites are **implemented but not executed/verified**.
- The operator-executed credential script did not return its exit-code summary, so successful execution cannot be claimed.

### Exact domain statuses

- **Identity:** Unit tested (PostgreSQL integration suite implemented; **not PostgreSQL integration tested**).
- **Organizations:** Unit tested (PostgreSQL integration suite implemented; **not PostgreSQL integration tested**).
- **Courses:** Unit tested (PostgreSQL integration suite implemented; **not PostgreSQL integration tested**).
- No domain is runtime-route migrated or production verified.

The safest next task is to rerun the process-only operator script and return only the non-secret exit-code line, after which migrations and genuine PostgreSQL suites can be evidenced and defects fixed from real database failures.

---

## Day 14 Final Execution Update (2026-12-15)

The operator successfully authenticated `learnsphere_test` to `learnsphere_identity_test`:

- `auth=0`
- PostgreSQL target authentication succeeded.
- Prisma migration deployment started but returned `P3009`.
- `_prisma_migrations` marks `20261130120000_initial_postgresql` as a failed migration that started on 2026-12-14.
- Because a migration is already recorded as failed, new migrations were not applied.
- Prisma migration status and further diagnostics were not returned.
- Identity, Organization, and Course PostgreSQL suites were not run.

### Safety boundary

No migration history was edited, resolved, reset, rolled back, or deleted. No migration SQL was changed. No database-wide cleanup or destructive SQL was run. No live route was migrated.

### Exact status

- **Database target:** verified authenticated by the operator, but ownership and restricted-role properties are not independently recorded in this session.
- **Migration:** **failed / blocked** (`P3009`).
- **Identity:** Unit tested; PostgreSQL suite implemented; PostgreSQL integration not verified.
- **Organizations:** Unit tested; PostgreSQL suite implemented; PostgreSQL integration not verified.
- **Courses:** Unit tested; PostgreSQL suite implemented; PostgreSQL integration not verified.

### Next required task

Inspect Prisma's migration record read-only and obtain the original migration log for `20261130120000_initial_postgresql`. Determine why it failed on that database. Do not use `prisma migrate resolve` or edit migration history until the failure is understood and a dedicated, newly created test database can be safely confirmed.
