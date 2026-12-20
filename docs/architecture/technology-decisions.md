# LearnSphere technology decisions

**Last reviewed:** 2026-12-15

**Historical note:** The original decision below retained MongoDB during the earlier migration phase. That decision is superseded. Current application and test persistence uses PostgreSQL through Prisma; MongoDB/Mongoose code and dependencies have been removed.

## Current decisions

| Area | Decision | Reason and boundary |
|---|---|---|
| Repository | npm workspaces monorepo | The web app, API, and small transport-safe shared package are released together and currently have no independent scaling needs. |
| Web | React 19, TypeScript, Vite, React Router, Redux Toolkit Query | These are already implemented and support the current discovery, authoring, enrollment, and learning flows. The existing accessible CSS component system remains the design system; Tailwind, shadcn/ui, React Hook Form, and Zod are not added without a concrete migration need. |
| API | Node.js 24, TypeScript, Express 5, REST, Zod | Existing route, validation, service, and middleware boundaries support a modular monolith. Current product routes are under `/api/v1`; health probes are unversioned. |
| Primary database | PostgreSQL through Prisma | Current API startup, readiness, live routes, real-time persistence, and scheduled media cleanup use the Prisma client. PostgreSQL transactions and schema constraints provide application persistence. |
| Media | Cloudinary through the server-side adapter | Upload and cleanup flows are implemented. Private delivery remains disabled until account-specific video and raw-file checks are completed. Credentials stay in the API environment. |
| Tests | Node test runner for API; Vitest and Testing Library for web; guarded local PostgreSQL integration tests | PostgreSQL integration tests require the explicit loopback database guard. No MongoDB test setup remains. |
| CI | GitHub Actions on Node 24 with disposable PostgreSQL | CI uses job-scoped PostgreSQL for Prisma validation and integration tests. |

## Historical PostgreSQL migration rationale (superseded)

The paragraphs below record the rationale from the original pre-migration decision and are retained for history only. They do not describe the current runtime architecture.

Revisit after documenting production collections and volumes, mapping ObjectId relationships and unique/index semantics, selecting downtime or dual-write strategy, translating MFA ciphertext and session revocation safely, and rehearsing a reversible migration against a representative isolated copy. Do not dual-write from the application as an informal migration shortcut.

## Deliberately deferred infrastructure

Redis/BullMQ, Socket.IO, a separate worker, payment processing, email delivery, a search service, Kubernetes, and paid hosting are not required by current workflows. Add one only with an implemented use case, operational owner, free-tier/cost review, and corresponding failure and integration tests. This repository does not claim production deployment readiness, provider verification, or an SLA.

## Extension rules

- Keep the modular monolith and existing feature boundaries; introduce modules when there is real behavior to own.
- Keep authentication on opaque server-side sessions. Do not move browser credentials to local storage.
- Make tenant ownership and resource authorization server-side and test allowed and denied paths.
- Keep provider credentials server-side and fail closed when provider configuration is absent or unverified.
- Validate configuration before listening and readiness against the database capabilities the application requires.
- Preserve backward-compatible API behavior; document any deliberate contract change.
