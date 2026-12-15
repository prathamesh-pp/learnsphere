# LearnSphere — Free-Tier Services & Compatibility Analysis

**Updated:** 2026-12-14 (Sprint Day 1)
**Purpose:** Document the approved 100% free-tier deployment stack, compatibility with the current LearnSphere codebase, and required configuration changes before deployment.

---

## Approved Free-Tier Stack

| Layer | Provider | Plan | Primary Role |
|---|---|---|---|
| Frontend | Vercel | Hobby (Free) | Hosts React + Vite SPA (`apps/web`) on `*.vercel.app` |
| Backend | Render | Free Web Service | Hosts Express API + Socket.IO (`apps/api`) on `*.onrender.com` |
| Database | Neon | Free Tier PostgreSQL | Primary relational database via Prisma |
| ORM | Prisma | Open-Source (`7.10.1`) | Schema, migrations (`migrate deploy`), and `@prisma/adapter-pg` client |
| File Storage | Cloudinary | Free Tier | Authenticated private video/PDF/resource uploads & signed delivery |
| Transactional Email | Resend | Free Tier | Password recovery; invitation and notification delivery remain future work |

---

## Provider Compatibility & Codebase Gaps

### 1. Frontend — Vercel (Hobby Free)
- **Workspace Build:** Root `package.json` uses npm workspaces (`@lms/shared`, `@lms/web`). Building `@lms/web` requires `@lms/shared` to be built or resolved cleanly (`npm run build --workspace @lms/shared && npm run build --workspace @lms/web`).
- **Output Directory:** `apps/web/dist` (Vite `7.3.7`).
- **SPA Routing Gap:** React Router (`createBrowserRouter`) uses history-API routes (`/courses`, `/dashboard`, `/teach/...`). Without a `vercel.json` rewrite rule (`/(.*) -> /index.html`), direct page refreshes on nested routes will return `404` on Vercel.
- **Environment Variable:** `VITE_API_BASE_URL=https://<render-service>.onrender.com/api/v1` (non-secret browser variable).
- **Free-Tier Constraint:** Commercial/monetized production apps are restricted under Vercel Hobby terms; suitable for development, staging, portfolio, and non-commercial testing.

### 2. Backend — Render (Free Tier)
- **Build & Start:** Must build `@lms/shared` + `@lms/api` (`npm run build --workspace @lms/shared && npm run build --workspace @lms/api`) and start with `npm run start --workspace @lms/api` (`node dist/main.js`).
- **PORT Gap (`apps/api/src/config/env.ts`):** Render injects `PORT` dynamically, whereas `env.ts` currently reads `API_PORT` (default `4000`). `env.ts` must accept `PORT` as a fallback/override for `API_PORT` and bind `0.0.0.0`.
- **Cross-Origin Cookie Gap (`apps/api/src/services/session.service.ts`):** Vercel (`*.vercel.app`) and Render (`*.onrender.com`) are different sites (not same-site subdomains). Currently, session cookies use `SameSite=Lax` and `__Host-learnsphere_session`. Browsers will **not** send `SameSite=Lax` cookies on cross-site `fetch(..., { credentials: "include" })` or Socket.IO requests between `*.vercel.app` and `*.onrender.com`. Production cross-origin deployment will require `SameSite=None; Secure` (with strict `Origin` + CSRF protection preserved) when `WEB_ORIGIN` is cross-site over HTTPS.
- **Proxy Trust Gap (`apps/api/src/app.ts`):** Render terminates TLS behind a reverse proxy. `app.set("trust proxy", 1)` is needed so `request.ip` reflects the client IP for rate limiting rather than the Render proxy IP.
- **Free-Tier Constraint:** Render free web services spin down after ~15 minutes of inactivity (cold starts of 30–60s) and have ephemeral local disk (media must go to Cloudinary, never local disk). Process-local `Map` rate limiting resets on sleep/restart.

### 3. Database — Neon PostgreSQL (Free Tier)
- **Connection Strings:** Neon provides a pooled connection string (`-pooler` / PgBouncer) for runtime queries (`DATABASE_URL`) and a direct connection string (`DIRECT_URL`) for `prisma migrate deploy`.
- **SSL Requirement:** Neon requires `sslmode=require` on connections.
- **Schema & Runtime Gap:** `apps/api/prisma/schema.prisma` and `20261130120000_initial_postgresql/migration.sql` exist, and `prisma-client.ts` uses `@prisma/adapter-pg`, but live API routes still run on MongoDB/Mongoose (`MONGODB_URI` is currently required in `env.ts`).

### 4. File Storage — Cloudinary (Free Tier)
- **Current Implementation:** Server-side streamed uploads via `media.service.ts` and `private-asset-storage.service.ts` (`type: "authenticated"`). Size limits (100 MB video, 10 MB docs/resources) and MIME checks are enforced server-side.
- **Gap:** `MEDIA_STORAGE_PROVIDER` defaults to `unconfigured` and `CLOUDINARY_PRIVATE_DELIVERY_VERIFIED` defaults to `false`. Requires manual account verification per `docs/media/cloudinary.md`.
- **Free-Tier Constraint:** Bounded monthly credits for storage/bandwidth/transformations; large video streaming can exhaust free bandwidth quickly.

### 5. Transactional Email — Resend (Free Tier)
- **Current Implementation:** `ResendEmailProvider` is wired to password recovery. Recovery returns a generic `202` response to avoid account enumeration; when email is unconfigured, no usable token is created. Organization invitation and other notification delivery are not yet wired.
- **Configuration:** `RESEND_API_KEY` and `RESEND_FROM_EMAIL` are process environment settings; keep credentials out of repository files.
- **Free-Tier Constraint:** Without a verified custom domain, Resend restricts sending to the account owner's verified email address (testing/sandbox mode) and enforces daily/monthly send quotas. Delivery errors must remain non-enumerating and avoid logging reset tokens.
