# LearnSphere

## About LearnSphere

LearnSphere is a multi-tenant learning and career platform for coaching classes, training institutes, and educational organizations. It brings course delivery, assessments, learner progress, batches, and institute placement workflows into one web application. Organizations manage their own members and learning data, while server-side permissions keep each organization's records isolated.

## Key Features

- **Learning management:** organization members, invitations, role permissions, learner dashboards, and organization settings.
- **Courses and learning:** course authoring and discovery, sections, lessons, learning materials, enrollment, and progress tracking.
- **Batches:** organization-scoped cohorts with instructor/student rosters and course associations.
- **Assessments:** assignments, quizzes, student attempts, automatic objective grading, and instructor grading for written answers.
- **Certificates:** completion rules, issuance and revocation, learner collections, PDF certificates, and public code/QR verification.
- **Placements:** institute partner companies, vacancies, eligibility, placement drives, applications, interviews, outcomes, and reports.
- **Community and notifications:** profiles, communities, posts, conversations, messages, preferences, and notifications.
- **Subscriptions and administration:** manually managed plans and entitlements, platform administration, and tenant-scoped support.
- **Commerce:** catalog pricing, carts, orders, coupons, receipts, and refund workflows. Razorpay is test-mode only and disabled by default; payouts and tax invoices are not implemented.

## User Roles

- **Platform Admin:** uses a separately granted platform scope to manage organizations, users, onboarding, plans, moderation, and support. Sensitive actions require recent MFA.
- **Organization Admin:** manages one or more institution workspaces, members, invitations, settings, batches, and organization operations.
- **Instructor:** creates and manages authorized courses, curriculum, assessments, and learner feedback/progress.
- **Student:** discovers and enrolls in courses, learns, submits assessments, tracks progress, views permitted results/certificates, and accesses institute placement opportunities.
- **Placement Coordinator:** institute staff who manage partner companies, vacancies, drives, eligibility, applications, interviews, and outcomes.

Companies are institute-managed partner profiles and do not need separate LearnSphere accounts. **Recruiter** and **Company Admin** are not active product roles. Legacy role values and some older job-management paths remain for compatibility; retiring those paths is a release limitation.

## How It Works

**Organization onboarding:** a Platform Admin provisions an organization through the privileged administrative workflow; an Organization Admin manages settings and invites staff and students. Platform grants are provisioned through a separately audited operational process, not public self-service.

**Teaching and learning:** an Organization Admin manages instructor membership and batches. An authorized Instructor creates a course, adds sections and lessons, and publishes it. Students discover and enroll in permitted courses, access lessons, and save progress. Instructors can review enrollment and learning progress.

**Placements:** a Placement Coordinator adds an institute partner company, creates vacancies and drives, sets eligibility, and tracks student applications, interviews, and outcomes. Student and organization records remain scoped to the relevant institute.

## Technology Stack

- React 19, TypeScript, Vite, React Router, Redux Toolkit, and RTK Query
- Node.js, TypeScript, Express 5, and Zod
- **PostgreSQL with Prisma 7** for application persistence and migrations
- Argon2id password hashing, server-side sessions, CSRF/Origin protection, and MFA
- Socket.IO for authenticated community realtime events
- Optional Cloudinary private media and Resend email integrations; Razorpay test integration is disabled by default

## Run Locally

Prerequisites: Windows PowerShell, Node.js 22.12 or newer, npm, Git, and a local PostgreSQL server.

```powershell
git clone https://github.com/prathamesh-pp/learnsphere.git
Set-Location learnsphere
git switch FE
npm.cmd install
```

Create a local database and role in PostgreSQL using your administrator account. Choose a local-only password:

```sql
CREATE ROLE learnsphere LOGIN PASSWORD 'replace-with-a-local-password';
CREATE DATABASE learnsphere OWNER learnsphere;
```

Copy the environment template and edit the API configuration:

```powershell
Copy-Item .env.example apps/api/.env
notepad apps/api/.env
```

Set `DATABASE_URL` to your local PostgreSQL URL, for example `postgresql://learnsphere:<local-password>@127.0.0.1:5432/learnsphere?schema=public`. Generate a unique `MFA_ENCRYPTION_KEY` for this environment and add it to `apps/api/.env`:

```powershell
node -p "require('node:crypto').randomBytes(32).toString('base64url')"
```

Keep the generated key and database password private. `apps/api/.env` is ignored by Git.

```powershell
npm.cmd run db:generate
npm.cmd run db:migrate
npm.cmd run db:status
npm.cmd run dev
```

`db:migrate` is for local development only. The normal dev command starts the web app at <http://localhost:5173> and API at <http://localhost:4000>. API liveness is <http://localhost:4000/api/health>; development API docs are at <http://localhost:4000/api/docs>. Press **Ctrl+C** in the dev terminal to stop both servers.

## Testing

Commands below are defined in the root and workspace `package.json` files:

```powershell
npm.cmd test
npm.cmd run test --workspace @lms/web
npm.cmd run typecheck
npm.cmd run openapi:check
npm.cmd run build
npm.cmd run verify
```

PostgreSQL integration tests require explicit `PG_IDENTITY_TEST_URL`, `PG_ORGANIZATION_TEST_URL`, and `PG_COURSE_TEST_URL` values targeting only the isolated loopback database `learnsphere_identity_test` on port `5433`, using the restricted `learnsphere_test` role. The helper rejects other targets. In PowerShell, configure the URLs for the current process and run the suite:

```powershell
$testUrl = 'postgresql://learnsphere_test:<local-test-password>@127.0.0.1:5433/learnsphere_identity_test?schema=public'
$env:PG_IDENTITY_TEST_URL = $testUrl
$env:PG_ORGANIZATION_TEST_URL = $testUrl
$env:PG_COURSE_TEST_URL = $testUrl
npm.cmd run test:integration:postgres:all
```

Replace the placeholder locally. Never point integration tests at production or your ordinary development database. Integration suites use scoped test fixtures, not a database reset or seed.

## Project Status

Learning, courses, batches, assessments, certificates, institute placements, community, administration, subscriptions, support, and commerce have application code and automated test coverage. External behavior depends on configuration: recovery/invitation email needs Resend; private media delivery needs verified Cloudinary settings; Razorpay checkout is test-only and disabled by default. Plans are manually assigned, and no separate background worker is configured.

The complete real-browser, cross-role Organization Admin → Instructor → Student acceptance workflow and responsive browser checks are still pending. Legacy recruiter/company job-management paths also need retirement or replacement before the five-role product can be considered fully integrated.
