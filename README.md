# LearnSphere

LearnSphere is a full-stack learning management system with organization-scoped course publishing, public marketplace discovery, protected learning, assessments, and course certificates.

## Features

- Marketplace and payment implementation details: [pricing, checkout, refunds, receipts, and Razorpay test configuration](docs/architecture/marketplace-payments.md).

- Cookie-based sessions with CSRF and Origin protection, session expiry, MFA, and account recovery foundations.
- Organization membership and permission checks with tenant-scoped course management.
- Instructor course and lesson authoring, publishing, and archiving.
- Course discovery, enrollment, protected lesson content, and progress tracking.
- Public marketplace search and filters, free and paid course prices, server-priced carts, coupon quoting, purchase history, instructor revenue summaries, refund requests, and audited platform refund controls.
- Razorpay checkout is disabled by default and accepts test keys only. Order fulfillment follows signed checkout verification or a verified webhook; no browser-only success path or payout integration is included. Platform fees default to zero and live mode is rejected.
- Instructor assessment drafts, question authoring, publication, timed and untimed attempts, answer autosave, objective grading, manual grading, and visibility-controlled learner results.
- Community: privacy-filtered professional profiles, follows/connections/blocks, cursor-paginated posts, owned post/comment edits and removals, public/private groups with owner/moderator membership review, notification preferences and read state, direct/group messaging, recipient notifications, reports, and session-authenticated Socket.IO delivery. Q&A, reactions, bookmarks, mentions, attachments, ranking, E2E encryption, and advanced moderation remain deferred. See [community and messaging architecture](docs/architecture/community-messaging.md) for current boundaries.
- Jobs and internships: company profiles, organization-scoped listing management and platform review, searchable openings, saved jobs, candidate applications/status history, recruiter notes and interviews, and privacy-controlled career profiles. Resume upload, scheduled job alerts, email delivery, and calendar integration remain deferred. See [jobs and recruitment architecture](docs/architecture/jobs-recruitment.md).
- Configurable course completion rules for verified lesson progress, mandatory sections, and graded assessments, with optional instructor approval.
- Idempotent certificates with immutable learner/course/issuer snapshots, audited issuance and revocation, student collection, on-demand A4 landscape PDFs, QR verification, and a public verification page.
- Organization-scoped certificate overview, issuer display settings, and certificate audit history. Public verification is rate-limited in-process; use a shared limiter before running multiple API instances.
- Structured rich-text lessons, HTTPS learning links, server-limited external video playback, and optional Cloudinary-backed private video/PDF/resource uploads. Media fails closed until Cloudinary is configured; private delivery stays disabled until the account's real video and raw-file smoke tests are confirmed.
- API and frontend tests, including isolated MongoDB replica-set integration tests.

Automated payouts, cohorts, live classes, and advanced analytics are not implemented. Purchase receipts are downloadable PDFs but are not tax invoices; moderated ratings are not included. Certificate QR rendering supports verification URLs up to 75 UTF-8 bytes. Assessment integrity uses server-side enrollment, attempt, deadline, and grading checks; it is not a proctoring system and cannot prevent off-platform collaboration or capture.

## Technology

TypeScript, React, Vite, Redux Toolkit Query, Node.js, Express, MongoDB/Mongoose, Zod, and npm workspaces. See [technology decisions](docs/architecture/technology-decisions.md) for why MongoDB remains primary and what is deferred.

## Repository layout

- `apps/api` — Express API, MongoDB models, authorization, and API tests.
- `apps/web` — React application and frontend tests.
- `packages/shared` — shared TypeScript package.
- `docs/architecture` — product, architecture, API, data, and UI documentation.
- `docs/security` — identity and session security notes.
- `docs/media` — Cloudinary setup and private-delivery verification.

## Requirements

- Node.js 20 or newer and npm.
- MongoDB 4.2 or newer on a writable replica set. Transactions are used by the API.

## Local setup

1. Install dependencies from the repository root:

   ```sh
   npm ci
   ```

2. Copy `.env.example` to `apps/api/.env` and set `MONGODB_URI` to your local replica-set database. In PowerShell, use `Copy-Item .env.example apps/api/.env`. Start the local replica set using the instructions below before launching the API. Generate a unique MFA key:

   ```sh
   node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"
   ```

   Put the generated value in `MFA_ENCRYPTION_KEY`. The example file contains placeholders and development defaults only. Never use its key placeholder as a real key.

   To enable Cloudinary, set `MEDIA_STORAGE_PROVIDER=cloudinary` and set `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, and `CLOUDINARY_API_SECRET` in the API environment only. Keep `CLOUDINARY_PRIVATE_DELIVERY_VERIFIED=false` until completing the real-account procedure in [Cloudinary media setup](docs/media/cloudinary.md). Never put these values in `apps/web/.env*` or a `VITE_` variable. The API streams uploads to Cloudinary using the official server SDK; credentials are not returned to the browser.

3. Start the API and web app:

   ```sh
   npm run dev
   ```

   The API listens on port 4000 and the Vite app on port 5173 by default. To override the browser API endpoint, create `apps/web/.env.local` with `VITE_API_BASE_URL=http://localhost:4000/api/v1`.

## Commands

Run from the repository root:

| Command | Purpose |
| --- | --- |
| `npm run dev` | Run API and web development servers |
| `npm run build` | Build shared package, web app, and API |
| `npm run typecheck` | Typecheck shared package, API, and web app |
| `npm test` | Run API unit and HTTP tests |
| `npm run test:integration:mongo` | Run MongoDB integration tests against an isolated local replica set |
| `npm run test:integration:postgres:all` | Run all PostgreSQL integration tests against the isolated local PostgreSQL database |
| `npm run test:integration` | Run all API integration tests; requires both MongoDB and PostgreSQL test databases |
| `npm run test --workspace @lms/web` | Run frontend tests |
| `npm run openapi:generate` | Generate `docs/architecture/openapi.json` from the current Zod schemas and route contract |
| `npm run openapi:check` | Validate the OpenAPI structure, route coverage, and generated artifact freshness |
| `npm run verify` | Run typechecks, API and frontend tests, OpenAPI checks, production builds, and `git diff --check` |

MongoDB integration tests require `LMS_INTEGRATION_MONGODB_URI` pointing to a loopback MongoDB replica set and the dedicated `learnsphere_phase2_test` database. The replica set must have a writable primary. Run only these suites with `npm run test:integration:mongo`. Tests use uniquely scoped fixtures, clean up their records, and do not drop the database or collections. CI provisions MongoDB 8, polls for readiness and a primary, prints container diagnostics on failure, and removes the container even if tests fail.

## Architecture and operations

- [System architecture](docs/architecture/system-architecture.md)
- [Database design](docs/architecture/database-design.md)
- [API design](docs/architecture/api-design.md)
- [Technology decisions and database migration decision](docs/architecture/technology-decisions.md)
- [Environment configuration and deployment limits](docs/architecture/environment.md)
- [Implementation roadmap](docs/architecture/implementation-roadmap.md)

The API's rate limiter is process-local. Before running multiple API instances, replace it with a shared atomic store and test its outage behavior. No Redis service is currently required. The deployment must provide a transaction-capable MongoDB replica set; a standalone MongoDB server is not supported.

## OpenAPI reference

Run `npm run openapi:generate` after changing routes or Zod request schemas. Run `npm run openapi:check` to catch stale output and invalid or undocumented routes. While `NODE_ENV` is not `production`, the API serves the interactive request explorer at [http://localhost:4000/api/docs](http://localhost:4000/api/docs) and the generated contract at [http://localhost:4000/api/openapi.json](http://localhost:4000/api/openapi.json). The explorer uses the current browser session and fetches CSRF tokens for unsafe authenticated requests. Never paste real passwords or provider credentials into example requests.

The contract uses Zod's JSON Schema conversion for request bodies and query filters. Response payloads retain the API's current `data` or `error` envelopes; where a response model is not defined in the code, the spec describes the envelope without inventing resource fields.

## Local MongoDB replica set for integration tests

The integration suite only accepts `localhost`/loopback MongoDB and the dedicated `learnsphere_phase2_test` database. Start Docker Desktop, then run these commands in PowerShell:

```powershell
docker run -d --name learnsphere-mongo -p 27017:27017 mongo:8.0 mongod --replSet rs0 --bind_ip_all
$ready = $false
for ($attempt = 0; $attempt -lt 60; $attempt++) {
  $ping = docker exec learnsphere-mongo mongosh --quiet --eval 'db.adminCommand({ ping: 1 }).ok' 2>$null
  if ($LASTEXITCODE -eq 0 -and $ping -eq "1") { $ready = $true; break }
  Start-Sleep -Seconds 2
}
if (-not $ready) { docker logs learnsphere-mongo; throw "MongoDB did not become reachable." }
docker exec learnsphere-mongo mongosh --quiet --eval 'try { rs.status(); } catch (error) { if (error.code === 94) rs.initiate({ _id: "rs0", members: [{ _id: 0, host: "127.0.0.1:27017" }] }); else throw error; }'
$primary = "false"
for ($attempt = 0; $attempt -lt 30; $attempt++) {
  $primary = docker exec learnsphere-mongo mongosh --quiet --eval 'db.hello().isWritablePrimary'
  if ($primary -eq "true") { break }
  Start-Sleep -Seconds 2
}
if ($primary -ne "true") { docker logs learnsphere-mongo; throw "MongoDB did not elect a writable primary." }
$env:LMS_INTEGRATION_MONGODB_URI = "mongodb://127.0.0.1:27017/learnsphere_phase2_test?replicaSet=rs0"
npm run test:integration:mongo
docker rm -f learnsphere-mongo
Remove-Item Env:LMS_INTEGRATION_MONGODB_URI
```

Integration tests use real transactions and concurrency against MongoDB; they are intentionally separate from `npm run verify`. On failure, inspect `docker logs learnsphere-mongo` before cleanup.

## Local PostgreSQL integration tests

PostgreSQL integration tests require a local, isolated database with the Prisma migrations already applied. Use host `127.0.0.1` (the guard also permits `localhost`), port `5433`, role `learnsphere_test`, database `learnsphere_identity_test`, and no query parameter except optional `schema=public`. Do not use a production or shared database.

Set all three test URLs to that same isolated database URL. If local authentication requires a password, URI-encode it in the URL and do not commit or share it. The job-search suite uses `PG_COURSE_TEST_URL`.

```powershell
$testUrl = "postgresql://learnsphere_test@127.0.0.1:5433/learnsphere_identity_test?schema=public"
$env:PG_IDENTITY_TEST_URL = $testUrl
$env:PG_ORGANIZATION_TEST_URL = $testUrl
$env:PG_COURSE_TEST_URL = $testUrl
npm run test:integration:postgres:all
Remove-Item Env:PG_IDENTITY_TEST_URL, Env:PG_ORGANIZATION_TEST_URL, Env:PG_COURSE_TEST_URL
```

The root command builds `@lms/shared` and generates Prisma Client before running the four PostgreSQL suites. Run these suites separately from MongoDB with `npm run test:integration:postgres:all`; the generic `npm run test:integration` command runs both database families and therefore requires both sets of test services and environment variables.

## Optional providers and deployment limits

Cloudinary is optional and configured only through API environment variables. Keep protected delivery disabled until the account-specific media checks in [Cloudinary setup](docs/media/cloudinary.md) pass. Account recovery/email and payments are not configured. Production deployment needs HTTPS, a transaction-capable MongoDB replica set, managed secrets, backups and restore drills. Free hosting plans vary and can impose sleeping processes, storage, connection, bandwidth, or egress limits; this repository provisions no hosting and guarantees no provider's free tier.

## Implementation status

The implemented workflow is organization-scoped course authoring and learner progress, supported by identity, session, membership, and authorization foundations. The Cloudinary media adapter is implemented but requires server-side account configuration and real-account verification before protected delivery is enabled. Architecture documents distinguish current features from planned capabilities. Production deployment, external email delivery, and payment processing are not configured by this repository.
