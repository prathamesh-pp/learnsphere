# Environment configuration

The API loads and validates configuration before connecting to PostgreSQL through Prisma or opening its HTTP listener. Invalid settings stop startup with field names only; values are never included in configuration errors. Keep API secrets in the API process environment (or an untracked `apps/api/.env` for local development), never in Vite variables.

| Variable | Required | Default / rule | Purpose |
|---|---|---|---|
| `NODE_ENV` | No | `development`; `development`, `test`, or `production` | Enables production security requirements such as HTTPS web origin. |
| `API_PORT` | No | `4000`; integer 1–65535 | API listener port. |
| `DATABASE_URL` | Yes | No default | PostgreSQL connection used by Prisma. |
| `WEB_ORIGIN` | No | `http://localhost:5173`; origin only | Exact CORS and unsafe-request Origin allowlist. Production requires HTTPS. |
| `SESSION_IDLE_TIMEOUT_SECONDS` | No | `1800`; 60–2592000 | Sliding idle expiry, capped by absolute expiry. |
| `SESSION_ABSOLUTE_TIMEOUT_SECONDS` | No | `1209600`; 300–7776000 | Maximum session lifetime. Must be at least the idle timeout. |
| `MFA_ENCRYPTION_KEY` | Yes | No default | Base64url encoding of exactly 32 random bytes, used to encrypt TOTP secrets. Generate locally with `node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"`. |
| `PLATFORM_ADMIN_MFA_MAX_AGE_SECONDS` | No | `43200`; 60–604800 | Freshness limit for platform administrator MFA. |
| `PLATFORM_ADMIN_SENSITIVE_MFA_MAX_AGE_SECONDS` | No | `300`; 30–3600 and no greater than the prior value | Freshness limit for sensitive administrator actions. |
| `MEDIA_STORAGE_PROVIDER` | No | `unconfigured`; `unconfigured` or `cloudinary` | Selects the server-side media adapter. Unconfigured uploads fail closed. |
| `CLOUDINARY_CLOUD_NAME` | With Cloudinary | No default | Provider account name. |
| `CLOUDINARY_API_KEY` | With Cloudinary | No default | Server-side provider key. |
| `CLOUDINARY_API_SECRET` | With Cloudinary | No default | Server-side provider secret. |
| `CLOUDINARY_PRIVATE_DELIVERY_VERIFIED` | No | `false` | Keep false until private video and raw-file delivery are verified against the real account. |
| `PAYMENTS_ENABLED` | No | `false` | Keeps checkout disabled unless real Razorpay test credentials are configured. |
| `RAZORPAY_MODE` | No | `test`; `live` is rejected | Live payment processing is not enabled. |
| `RAZORPAY_KEY_ID` | When payments enabled | No default | Razorpay test key ID. Must use the `rzp_test_` prefix. Keep it in the API environment. |
| `RAZORPAY_KEY_SECRET` | When payments enabled | No default | Server-only Razorpay test key secret. Never place it in a `VITE_` variable. |
| `RAZORPAY_WEBHOOK_SECRET` | When payments enabled | No default | Server-only HMAC secret for Razorpay webhook verification. |
| `RESEND_API_KEY` | No | No default; password-reset email is not delivered when absent | Optional server-side Resend API key for account recovery email. |
| `RESEND_FROM_EMAIL` | With Resend | `LearnSphere <onboarding@resend.dev>` | Sender address for recovery email. Production must use a sender verified with Resend. |
| `PLATFORM_FEE_BPS` | No | `0`; integer 0â€“2500 | Configured platform share in basis points. Instructor proceeds are calculated from captured order snapshots. |
| `VITE_API_BASE_URL` | Web only | `http://localhost:4000/api/v1` | Browser-visible API URL. This is not a secret; never put credentials or private keys in any `VITE_` setting. |
| `PG_IDENTITY_TEST_URL`, `PG_ORGANIZATION_TEST_URL`, `PG_COURSE_TEST_URL` | Integration tests only | No default | Each configured URL must pass the integration helper's loopback, port, role, and isolated database checks for `learnsphere_identity_test`. Commerce and course suites use the course URL. |

The tracked [.env.example](../../.env.example) contains development placeholders, not valid credentials. Copy it only as a starting point; generate a unique MFA key and configure a local PostgreSQL URL. Do not commit `.env`, `.env.local`, connection strings, or provider keys. The current `.gitignore` excludes these files.

## Local and CI database requirements

PostgreSQL integration suites use explicit URLs and reject any target outside the configured loopback host, port 5433, restricted `learnsphere_test` role, and isolated `learnsphere_identity_test` database. Tests do not drop, reset, truncate, or recreate the database. Run the suites only after verifying that target and applying pending migrations to that database.

To inspect the API contract, start the API with `NODE_ENV=development`, then open `/api/docs`; generate the checked-in JSON using `npm run openapi:generate`.

## Deployment requirements and limits

- Use HTTPS, an exact trusted `WEB_ORIGIN`, and managed secret storage for PostgreSQL and provider credentials.
- Configure backups and test restore before production use; this repository does not provision either.
- Keep Cloudinary secrets in the API environment. Do not enable private delivery before the documented account verification.
- Configure `RESEND_API_KEY` and a Resend-verified `RESEND_FROM_EMAIL` to deliver account recovery email; delivery is disabled when the key is absent. Verify delivery and reset-link origin in the deployment environment.
- Authentication, MFA, recovery, and invitation limits use an atomic PostgreSQL store shared by API instances that use the same database. Test mode uses an in-process store. Limiter persistence failures return 503 and deny the request. No Redis service is required for this limiter.
- Before a production migration, confirm the deployment's `DATABASE_URL` points to its intended PostgreSQL database, take and verify a recoverable backup, review `npm run db:status`, then apply only reviewed migrations with `npm run db:deploy`. Do not use `prisma migrate dev`, `db:push`, reset, or seed commands against production. Verify migration status and readiness afterward. This repository does not run production migrations or provision backups.
- No email provider account, worker process, production host, payout provider, or paid service is provisioned here. Razorpay integration is test-mode only, disabled by default, and requires account credentials and a configured webhook before any test checkout can run. Free-tier limits depend on the selected provider and are not guaranteed by this repository.
