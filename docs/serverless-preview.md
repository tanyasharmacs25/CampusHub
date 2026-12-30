# CampusHub serverless migration — stage 4 (preview only)

The free Render JVM can still spin down. This candidate uses a Vercel Node function to test a faster request-driven alternative without changing the current live site, database schema, or Java backend. Vercel Hobby usage limits and serverless cold starts still apply; zero latency or uninterrupted service is not guaranteed.

## Implemented
- Login with the existing Spring BCrypt hash and compatible JWT signature/credential-version fingerprint.
- Authenticated workspace read and write endpoints: tasks, study sessions, legacy notes and notebook libraries. Writes require a separate opt-in preview switch.
- Parameterized SQL, TLS certificate verification, a small connection pool, and no credential logging.
- The route is disabled on production, and requires explicit opt-in and a private preview key on a Vercel preview. Never place this key in frontend JavaScript or commit it.
- No schema changes; no production data writes. Use a disposable test database for write testing.

## Test
Run `npm ci --prefix frontend`, then `node --test tests/serverless-preview.mjs`.
These tests use synthetic users and a mocked SQL interface, plus a real BCrypt hashing test; they do not prove production database compatibility.

For integration, first use an isolated TiDB database with a read-only account and synthetic records matching the original schema. To test writes, use a **disposable** database and an account restricted to its schema, then set CAMPUSHUB_PREVIEW_WRITES=1 in the preview environment only. Never enable writes against the live database during testing. Configure only the preview environment (not production):
- DB_URL (MySQL URL or JDBC MySQL URL), DB_USERNAME, DB_PASSWORD
- JWT_SECRET (test-only base64 secret of at least 32 decoded bytes)
- CAMPUSHUB_SERVERLESS_ENABLED=1
- CAMPUSHUB_PREVIEW_KEY (random private value, at least 32 characters)

Vercel root must be `frontend`, with the existing static frontend deployment settings preserved. Verify that the function is built in the preview. The API route is `/api/candidate?route=/health`, and the private header is `x-campushub-preview-key`. Other preview routes use the same query parameter for `/auth/login`, `/tasks`, `/sessions`, `/notes`, `/notes/library` and `/tasks/sync-version`. Send login as JSON and the returned JWT as an Authorization Bearer header. Verify both users cannot see each other's data and password changes invalidate previous tokens. Benchmark after idle; compare with Render.

## Before production cutover (not implemented)
Validate task and study CRUD, optimistic locking, legacy metadata migration and notes writes on a real disposable database. Validate OTP registration/resend, password reset, notification preferences/email verification and browser push subscriptions end to end; retain and validate scheduled reminder delivery separately. Validate the new shared auth rate limiter and disposable TiDB integration workflow, and add cross-language JWT tests. Confirm all routes and frontend behavior match. Protect production database connection secrets, measure free-plan usage, verify Vercel build settings, document rollback, and only then change frontend API routing. Keep Render available until those checks pass.

Stage 2 adds GET/PUT/DELETE for /tasks/{id} and /sessions/{id}, POST to /tasks and /sessions, PUT /tasks/metadata/migrate, /notes and /notes/library. For task deletion, send version as a separate query parameter alongside route. Verify atomic rollback of multi-task migration, version conflicts, account isolation, note revision conflicts, and concurrent Java/Node updates before enabling routing. Local tests mock SQL and transaction execution; the test results do not establish real TiDB compatibility.

## Stage 3: account and notification routes
The preview now supports POST /auth/register, /auth/resend-otp, /auth/verify-otp, /auth/forgot-password, /auth/reset-password; GET/PUT /notifications/preferences; POST /notifications/email-verification/send and /verify; GET /notifications/push/public-key; POST /notifications/push/subscriptions; and GET/DELETE /notifications/push/subscriptions/{id}. Authentication, recipient and write gates remain in force. For an isolated test database only, set CAMPUSHUB_PREVIEW_EMAIL_WRITES=1, CAMPUSHUB_PREVIEW_EMAIL_RECIPIENT to an email address controlled by the tester, and the Brevo API and sender settings. Use test-only VAPID keys for preview. Never add secrets to source code or client-side JS. The preview intentionally rejects registration/reset/verification for recipients outside the allowlist, and does not send real mail in the automated tests.

The Java scheduler remains unchanged. The serverless endpoints persist preferences and push subscriptions in the same schema, but do **not** run a scheduled reminder worker. Vercel free plan scheduling and cold-start behavior must be verified before choosing a scheduler; do not claim guaranteed minute-level reminders or zero downtime. Production cutover also needs a real database integration test, durable abuse protection, secure preview deployment, cross-language JWT and concurrency tests, end-to-end OTP and push delivery, and a rollback plan. Do not merge this draft or change production routing yet.

## Stage 4: isolated integration and shared rate limits
The preview handler now requires the additive `database/05-serverless-auth-limits.sql` table in its **disposable** database. It reserves attempts atomically in SQL using HMAC-hashed account and Vercel-supplied client-address identifiers (no raw IP/email stored in the limiter). Login limits: 30 attempts per source and 10 per account per fixed 15-minute window. Account actions: 20 per source and 12 per account per window, in addition to service-specific OTP/reset limits. The limiter counts successful attempts too. Missing trusted client address or database failure fails closed. Before any production migration, review and apply the additive migration after taking a backup, test concurrency, and establish periodic cleanup of expired buckets. The existing Render backend is not modified by this draft.

GitHub Actions now starts an isolated TiDB container on loopback and runs synthetic integration tests for login, registration, OTP, reset, CRUD, transaction rollback, user isolation, note revision, reminder preferences, subscriptions, and rate limits. Email delivery is mocked deliberately; the workflow uses no production secrets. It is necessary to confirm the actual CI run result, as local unit tests alone do not establish the integration result. Do not execute the fixture SQL against a live database.

Free-host scheduling: keep the existing Java scheduler until a tested alternative is available. Legacy Vercel Hobby cron supports daily schedules only; newer Vercel Schedules have a team-wide 5,000-runs/month allowance, and their timing and availability must be verified before considering migration. A single 10-minute poll would consume up to 4,464 runs in a 31-day month and cannot guarantee minute-level delivery. Do not add keepalive traffic or paid services. Keep the live frontend routing unchanged until preview deployment, real email/push verification, safety review and rollback rehearsal.

## Dedicated preview instance
A separate zero-spend MySQL-compatible Starter instance contains only the synthetic `campushub_preview` schema. Preview credentials belong only to its limited TLS-required app user. Existing production database firewall rules and routing remain unchanged. The opt-in `/api/candidate?route=/preview-db-check` returns a coarse connection status, not table contents or credentials. It is preview-branch-only and must be disabled after connection testing. No production data may be copied until integration, access-control, and migration/rollback tests pass.

Connection smoke test: Vercel returned HTTP 200 / `UP` against all eleven empty preview tables. The diagnostic flag was then set to 0 for subsequent preview builds. This confirms network connectivity and SELECT permissions only; authenticated HTTP, writes, real email/push, migration integrity, and cold-start latency still need verification before cutover.
