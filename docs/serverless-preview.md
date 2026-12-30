# CampusHub serverless migration — stage 1 (preview only)

The free Render JVM can still spin down. This candidate uses a Vercel Node function to test a faster request-driven alternative without changing the current live site, database schema, or Java backend. Vercel Hobby usage limits and serverless cold starts still apply; zero latency or uninterrupted service is not guaranteed.

## Implemented
- Login with the existing Spring BCrypt hash and compatible JWT signature/credential-version fingerprint.
- Authenticated, read-only task, study-session, legacy note and notebook-library endpoints.
- Parameterized SQL, TLS certificate verification, a small connection pool, and no credential logging.
- The route is disabled on production, and requires explicit opt-in and a private preview key on a Vercel preview. Never place this key in frontend JavaScript or commit it.
- No migration SQL or data writes.

## Test
Run `npm ci --prefix frontend`, then `node --test tests/serverless-preview.mjs`.
These tests use synthetic users and a mocked SQL interface, plus a real BCrypt hashing test; they do not prove production database compatibility.

For integration, first use an isolated TiDB database with a read-only account and synthetic records matching the original schema. Configure only the preview environment (not production):
- DB_URL (MySQL URL or JDBC MySQL URL), DB_USERNAME, DB_PASSWORD
- JWT_SECRET (test-only base64 secret of at least 32 decoded bytes)
- CAMPUSHUB_SERVERLESS_ENABLED=1
- CAMPUSHUB_PREVIEW_KEY (random private value, at least 32 characters)

Vercel root must be `frontend`, with the existing static frontend deployment settings preserved. Verify that the function is built in the preview. The API route is `/api/candidate?route=/health`, and the private header is `x-campushub-preview-key`. Other preview routes use the same query parameter for `/auth/login`, `/tasks`, `/sessions`, `/notes`, `/notes/library` and `/tasks/sync-version`. Send login as JSON and the returned JWT as an Authorization Bearer header. Verify both users cannot see each other's data and password changes invalidate previous tokens. Benchmark after idle; compare with Render.

## Before production cutover (not implemented)
Port task and study CRUD, optimistic locking, legacy metadata migration, notes writes, OTP registration/resend, password reset, notification preferences/email verification and browser push subscriptions; retain and validate scheduled reminder delivery separately. Add shared login abuse protection, integration tests on real disposable TiDB and cross-language JWT tests. Confirm all routes and frontend behavior match. Protect production database connection secrets, measure free-plan usage, verify Vercel build settings, document rollback, and only then change frontend API routing. Keep Render available until those checks pass.
