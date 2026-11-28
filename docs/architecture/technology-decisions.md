# LearnSphere technology decisions

**Last reviewed:** 2026-11-28

## Current decisions

| Area | Decision | Reason and boundary |
|---|---|---|
| Repository | npm workspaces monorepo | The web app, API, and small transport-safe shared package are released together and currently have no independent scaling needs. |
| Web | React 19, TypeScript, Vite, React Router, Redux Toolkit Query | These are already implemented and support the current discovery, authoring, enrollment, and learning flows. The existing accessible CSS component system remains the design system; Tailwind, shadcn/ui, React Hook Form, and Zod are not added without a concrete migration need. |
| API | Node.js 24, TypeScript, Express 5, REST, Zod | Existing route, validation, service, and middleware boundaries support a modular monolith. Current product routes are under `/api/v1`; health probes are unversioned. |
| Primary database | MongoDB 8 with Mongoose, on a writable replica set | Retained because current identity, credential, session, organization, audit, course, curriculum, enrollment, progress, and media workflows are implemented with Mongo models, indexes, tenant filters, and transaction boundaries. There is no verified production-data inventory or migration rehearsal to safely translate IDs, encrypted MFA data, session state, audit history, and media lifecycle records. A PostgreSQL switch now would be a partial migration risk. |
| Media | Cloudinary through the server-side adapter | Upload and cleanup flows are implemented. Private delivery remains disabled until account-specific video and raw-file checks are completed. Credentials stay in the API environment. |
| Tests | Node test runner for API; Vitest and Testing Library for web; local Mongo replica set for integration | Database integration tests use a dedicated loopback database and scoped fixtures. They intentionally run against real transaction-capable MongoDB behavior. |
| CI | GitHub Actions on Node 24 with a disposable MongoDB 8 replica set | CI initializes the set, waits for a writable primary, runs integration tests, reports container diagnostics on failure, and always removes the container. |

## PostgreSQL migration decision

PostgreSQL and Prisma remain a possible future direction because several product areas are relational. They are not adopted in this milestone: the current code already depends on MongoDB transactions and enforces business invariants across existing models, while this workspace does not contain a migration tool, source-data inventory, staged migration, or a production dataset against which to validate equivalence. Replacing the database before those prerequisites exist would remove working behavior or leave two incomplete sources of truth.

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
