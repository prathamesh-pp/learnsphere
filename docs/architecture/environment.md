# Environment configuration

The API loads and validates configuration before connecting to MongoDB or opening its HTTP listener. Invalid settings stop startup with field names only; values are never included in configuration errors. Keep API secrets in the API process environment (or an untracked `apps/api/.env` for local development), never in Vite variables.

| Variable | Required | Default / rule | Purpose |
|---|---|---|---|
| `NODE_ENV` | No | `development`; `development`, `test`, or `production` | Enables production security requirements such as HTTPS web origin. |
| `API_PORT` | No | `4000`; integer 1–65535 | API listener port. |
| `MONGODB_URI` | Yes | No default | MongoDB connection. Must point to a writable replica set supporting transactions; a standalone server is rejected. |
| `MONGODB_SERVER_SELECTION_TIMEOUT_MS` | No | `5000`; integer 100–120000 | Bounded MongoDB server-selection wait. |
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
| `PLATFORM_FEE_BPS` | No | `0`; integer 0â€“2500 | Configured platform share in basis points. Instructor proceeds are calculated from captured order snapshots. |
| `VITE_API_BASE_URL` | Web only | `http://localhost:4000/api/v1` | Browser-visible API URL. This is not a secret; never put credentials or private keys in any `VITE_` setting. |
| `LMS_INTEGRATION_MONGODB_URI` | Integration tests only | No default | Must use a loopback MongoDB replica set and the dedicated `learnsphere_phase2_test` database. CI sets it for the integration job. |

The tracked [.env.example](../../.env.example) contains development placeholders, not valid credentials. Copy it only as a starting point; generate a unique MFA key and set a local replica-set URI. Do not commit `.env`, `.env.local`, connection strings, or provider keys. The current `.gitignore` excludes these files.

## Local and CI database requirements

MongoDB must support transactions and be writable primary. The CI workflow runs MongoDB 8 as a single-node replica set and polls for connectivity and primary election. Local integration tests do not start Docker automatically. They require Docker/MongoDB to be available separately and the `LMS_INTEGRATION_MONGODB_URI` to target only the dedicated test database; tests never drop a database or collection.

Use [the README integration setup](../../README.md#local-mongodb-replica-set-for-integration-tests) to start and initialize the local replica set. To inspect the contract, start the API with `NODE_ENV=development`, then open `/api/docs`; generate the checked-in JSON using `npm run openapi:generate`.

## Deployment requirements and limits

- Use HTTPS, an exact trusted `WEB_ORIGIN`, managed secret storage, and a transaction-capable MongoDB replica set.
- Configure backups and test restore before production use; this repository does not provision either.
- Keep Cloudinary secrets in the API environment. Do not enable private delivery before the documented account verification.
- Rate limiting is process-local and does not coordinate multiple API instances. A horizontally scaled deployment needs a shared atomic limiter before it is exposed to abuse.
- No email delivery, Redis, worker process, production host, payout provider, or paid service is provisioned here. Razorpay integration is test-mode only, disabled by default, and requires account credentials and a configured webhook before any test checkout can run. Free-tier limits depend on the selected provider and are not guaranteed by this repository.
