# Identity and session security

This document describes the active Prisma/PostgreSQL identity boundary. Some historical route names and role values remain for compatibility; product-role limitations and deployment requirements are called out below and in the system architecture.

## Local configuration

Copy `.env.example` to `.env`, configure `DATABASE_URL` for PostgreSQL (identity and session changes use Prisma transactions), and replace `MFA_ENCRYPTION_KEY` with a fresh 32-byte base64url key. Generate a local key with:

```sh
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"
```

Use a different key per environment, store it outside source control, and preserve the key for as long as encrypted TOTP secrets need to be read. Rotation requires an explicit decrypt/re-encrypt procedure and revocation of existing sessions; changing it directly makes existing MFA secrets and session-derived CSRF tokens unusable. `.env.example` intentionally contains a non-working placeholder, not a usable secret.

## API behavior

- `POST /api/v1/auth/register`: atomically creates an active student account, separate Argon2id credential, and hashed authenticated session for a new email. It always returns the same generic `202` response for a new or duplicate email; a duplicate does not receive a session.
- `POST /api/v1/auth/login`: verifies email and password for ordinary accounts. MFA is requested only after the account has enabled it. Platform administrators must have MFA enabled before signing in. Organization administrators can sign in to reach security settings, while organization administration actions remain MFA-gated. Success sets the opaque server-side session cookie and returns only a user projection.
- `GET /api/v1/auth/me`: returns the authenticated user projection.
- `GET /api/v1/auth/csrf`: returns a stable per-session synchronizer token. It is derived with domain-separated HMAC from the opaque session token and server key; PostgreSQL stores only its hash. Keep it in frontend memory and send it as `X-CSRF-Token` on authenticated `POST`, `PUT`, `PATCH`, and `DELETE` requests. The session identifier remains only in the HttpOnly cookie. Concurrent tabs receive the same token until session rotation.
- `POST /api/v1/auth/session/rotate` and `POST /api/v1/auth/logout`: require exact `Origin` and valid CSRF token. Rotation atomically revokes the prior opaque token and issues a new one.
- `POST /api/v1/auth/recovery` and `/api/v1/auth/recovery/confirm`: initiation returns a generic response for existing and unknown addresses. With Resend configured, the API sends a single-use, expiring reset link; only a token hash is stored. Confirmation consumes the token transactionally, updates the password, invalidates outstanding reset tokens, and revokes active sessions. Without a configured email provider, no token is issued or email sent; production must configure and verify a sender before advertising recovery.
- `GET /api/v1/auth/mfa/totp`, `POST /api/v1/auth/mfa/totp/setup`, and `POST /api/v1/auth/mfa/totp/confirm`: show whether MFA is enabled and required, and allow users to enroll TOTP. New registrations start with MFA disabled. Pending setup is bound to its initiating session and expires after ten minutes. The secret is encrypted with AES-256-GCM; ten one-time recovery codes are shown once, stored as SHA-256 hashes, and atomically removed on use. TOTP steps cannot be replayed. Enabling or replacing MFA revokes prior sessions; replacing an existing factor requires recent MFA verification.
- `POST /api/v1/auth/mfa/totp/disable`: allows non-privileged users to disable MFA only after confirming their password and either a valid TOTP or an unused recovery code. It revokes all active sessions. Platform and organization administrators cannot disable MFA while their privileged role remains active. If both authenticator and recovery codes are unavailable, there is no MFA bypass; contact the approved administrator/support process.

Registration accepts no role, grant, or tenant fields and does not enable MFA. `PLATFORM_ADMIN` is read from the separate `platformGrants` collection; no public grant-writing endpoint exists. Administrators must enroll MFA before a platform grant is made through a separately audited operational process.

## Session and rate-limit policy

Session IDs are 256-bit random base64url tokens. PostgreSQL stores only SHA-256 token hashes. Sessions have configurable sliding idle expiration, immutable absolute expiration, revocation timestamps, and scheduled expiry cleanup. Authentication rejects expired/revoked sessions even before cleanup. Cookies are host-only, `HttpOnly`, `SameSite=Lax`; production cookies use `Secure` and the `__Host-` prefix.

Platform authorization is separate from authentication. Platform routes must compose the middleware array returned by `requirePlatformAdmin(config)`; it checks the current grant and configured MFA credential on each request. Pass `{ permission, sensitive: true }` for permission-specific sensitive routes. `revokedAt:null` is the canonical active-record condition and matches both null and absent values. General platform access uses `PLATFORM_ADMIN_MFA_MAX_AGE_SECONDS`; sensitive actions use the shorter `PLATFORM_ADMIN_SENSITIVE_MFA_MAX_AGE_SECONDS`. Grant changes affect the next protected request; operations added later must recheck authorization at their transactional write boundary if revocation races with in-flight work.

The app resolves valid cookie sessions and applies Origin plus CSRF protection before dispatching application routers. Therefore every unsafe request that already has an authenticated session is checked globally, including routes added later below that middleware. Register authenticated routes with `createAuthenticatedRouter(config)`, which applies authentication before CSRF, as an additional route-level guard. Health probes follow the global security chain, while safe probe reads skip session/database lookup so liveness stays independent. Session idle touches use PostgreSQL transactions and atomically cap `expiresAt` to `absoluteExpiresAt`.

Startup connects to PostgreSQL through Prisma and performs a database health query before opening the listener. Readiness checks PostgreSQL availability. Prisma schema constraints and migrations define indexes and relationships.

Authentication, invitation preview/acceptance, and MFA limits use atomic PostgreSQL upserts keyed by route and client IP in normal runtime, so API instances using the same database share the buckets. Test mode uses the in-process store. Storage failure returns 503 and rejects the request. Current limits are 3 registrations/hour, 10 login attempts/15 minutes, 3 recovery attempts/hour, 5 MFA operations/15 minutes, and 15 invitation preview/acceptance requests per 15 minutes. Reassess thresholds against observed abuse before public launch.

## Data and operational limits

Registration, password recovery, session rotation, MFA enrollment/revocation, and subscription changes use PostgreSQL transactions. API and frontend tests run with `npm.cmd run verify`; PostgreSQL integration suites require the explicitly guarded isolated loopback test database. API logs do not record request bodies, cookies, passwords, CSRF values, recovery codes, or database error details.
