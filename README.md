# CampusHub | Student Productivity Workspace

A full-stack productivity application helping students manage tasks, study sessions, notes, focus time and academic reminders in one workspace.

## Live Demo

[**Launch CampusHub**](https://campushub-frontend-one.vercel.app/) · [Backend health](https://campushub-backend-r6so.onrender.com/api/health) · [CI runs](https://github.com/tanyasharmacs25/CampusHub/actions)

CampusHub is deployed on Vercel (frontend), Render (Spring Boot API), and TiDB Cloud (database). Task and study email and browser push reminders were verified with the CampusHub tab closed on 29 December 2026. Free-tier backend sleep can delay or miss scheduled notifications.

## Features

| Module | Features |
|---|---|
| Dashboard | Productivity statistics and weekly analytics |
| Task Manager | Priorities, categories, deadlines, filters and Kanban board |
| Study Planner | Schedule, edit and complete study sessions |
| Calendar | Academic deadlines and study schedules |
| Focus Timer | Pomodoro timer and local focus history |
| Notes | Autosaving quick notes and cloud notebooks |
| Authentication | JWT, BCrypt, email OTP verification and password recovery |
| Notifications | Email reminders and silent browser push |
| Backup | Data export and import |
| Interface | Responsive design and light/dark themes |

## Technology Stack

| Layer | Technology |
|---|---|
| Frontend | HTML5, CSS3, JavaScript |
| Backend | Java 21, Spring Boot 3.5.8 |
| Database | MySQL, TiDB Cloud |
| Security | Spring Security, JWT, BCrypt |
| Persistence | Spring Data JPA, Hibernate, JdbcTemplate |
| Email | Brevo transactional HTTPS API |
| Push Notifications | Web Push API, VAPID, Service Workers |
| Build Tool | Maven |
| Containerization | Docker |
| Version Control | Git and GitHub Actions |
| Hosting | Vercel, Render and TiDB Cloud |

## System Architecture

```mermaid
flowchart LR
    A[Student Browser] --> B[CampusHub Frontend]
    B --> C[Spring Boot REST API]
    C --> D[(MySQL Database)]
    C --> E[Reminder Scheduler]
    E --> F[Brevo Transactional Email]
    E --> G[Web Push Provider]
    G --> H[Service Worker]
    H --> I[Desktop Notification]
```

## Project Structure

```text
CampusHub/
├── frontend/
│   ├── index.html
│   ├── style.css
│   ├── script.js
│   └── campushub-sw.js
├── backend/
│   ├── src/
│   ├── pom.xml
│   ├── Dockerfile
│   └── Start-CampusHub.ps1
├── database/
├── tests/frontend-smoke.cjs
├── docs/
├── .github/workflows/campushub-ci.yml
├── .gitignore
└── README.md
```

## Local Installation

### Requirements

- JDK 21 or newer compatible with Java 21
- MySQL Server
- Maven or IntelliJ IDEA
- VS Code Live Server
- Configured email credentials and VAPID keys for notifications

### Start the backend

```powershell
cd backend
.\Start-CampusHub.ps1
```

The script securely requests database and email passwords and loads the locally stored VAPID keys.

The alternative Maven startup command, after configuring the environment, is:

```bash
mvn spring-boot:run
```

Backend URL:

```text
http://localhost:8080/api
```

### Start the frontend

Open the frontend folder in VS Code and launch index.html using Live Server on port 5500.

## Environment Variables

| Variable | Purpose |
|---|---|
| DB_URL | Database connection URL |
| DB_USERNAME | Database username |
| DB_PASSWORD | Database password |
| JWT_SECRET | JWT signing secret |
| BREVO_API_KEY | Brevo transactional email API key (secret) |
| BREVO_SENDER_EMAIL | Verified Brevo sender email |
| BREVO_SENDER_NAME | Sender display name (defaults to CampusHub) |
| CAMPUSHUB_REMINDERS_ENABLED | Enable email reminder scheduling |
| CAMPUSHUB_PUSH_ENABLED | Enable push reminder scheduling |
| CAMPUSHUB_VAPID_PUBLIC_KEY | Public push authentication key |
| CAMPUSHUB_VAPID_PRIVATE_KEY | Private push authentication key |
| CAMPUSHUB_SCHEMA_MODE | Set to validate after migrations (production) |

Never commit passwords, private keys or database backups.

## Password recovery

Password recovery sends a one-time 192-bit random code to the account email. Codes expire after ten minutes, are stored as hashes, and issuance is limited to five per account per 24-hour window with a one-minute cooldown. The reset request response is generic; mail delivery must be verified separately. A successful reset revokes existing JWTs. On first deployment of this change, older JWTs without the credential-version claim also become invalid and users must sign in again.

Apply the additive `database/04-password-recovery.sql` migration before deploying with schema validation.

## Deployment readiness

- The backend uses Java 21. The included Dockerfile builds the executable JAR.
- The frontend's production API URL is defined near the top of `frontend/script.js`. Update this URL and the backend's explicit CORS origin list if moving the app to other hostnames.
- The backend expects an external MySQL-compatible database, a strong Base64 JWT secret, and a verified Brevo sender and transactional API key for HTTPS email delivery. Configure the three BREVO variables in Render; no SMTP credentials are needed.
- HTTPS email and recurring delivery require a host that permits outbound HTTPS and is reliably running. A provider's successful HTTP response does not prove delivery to the recipient. Do not publish an OTP-dependent registration flow until mail is verified.
- Back up the target database and review `database/01-*.sql`, `02-*.sql`, `03-*.sql`, and `04-*.sql` against its existing schema in a staging database. The 02 migration uses TiDB syntax; the 03 script is a candidate based on the current entity mappings. No script is automatically run.
- Once migrations are verified, set `CAMPUSHUB_SCHEMA_MODE=validate` to verify the schema without automatic schema updates. Default remains `update` for the existing local development workflow.
- On a slow initial connection, the frontend checks health only while the user is signing in or registering, and does not resubmit the authentication POST.

### Automated testing

Run `mvn clean verify` from `backend/`. The integration suite uses an isolated in-memory H2 database, a generated test signing key, and mocked email; no production credentials are necessary. GitHub Actions tests the backend with H2 and a disposable MySQL database and validates frontend JavaScript syntax. The browser smoke suite uses synthetic fixture data and intercepted API requests, never a live account. It checks eight views at 1440, 768 and 390px, sign-in and recovery UI, task filtering, board view and creation, theme switching and notification settings. Its CI job produces demo screenshots as a downloadable workflow artifact.

Run the browser suite locally with `npm install --no-save --no-package-lock playwright@1.62.1`, `npx playwright install chromium`, and `node tests/frontend-smoke.cjs`. Set `SCREENSHOTS=1` to capture demo screenshots.

## REST API

Base URL: `/api`

| Method | Endpoint | Purpose |
|---|---|---|
| GET | /health | Backend health check |
| POST | /auth/register | Start registration |
| POST | /auth/verify-otp | Verify registration |
| POST | /auth/resend-otp | Resend OTP |
| POST | /auth/login | Sign in |
| POST | /auth/forgot-password | Request a password reset code |
| POST | /auth/reset-password | Consume code and change password |
| GET, POST | /tasks | List or create tasks |
| PUT, DELETE | /tasks/{id} | Update or delete tasks |
| GET, POST | /sessions | Manage study sessions |
| PUT, DELETE | /sessions/{id} | Update or delete sessions |
| GET, PUT | /notes | Manage quick notes |
| GET, PUT | /notes/library | Manage notebook collection |
| GET, PUT | /notifications/preferences | Reminder preferences |
| GET | /notifications/push/public-key | Retrieve public VAPID key |
| POST | /notifications/push/subscriptions | Register browser |
| DELETE | /notifications/push/subscriptions/{id} | Unsubscribe browser |

Protected endpoints require a JWT bearer token.

## Notification System

CampusHub supports three notification channels:

1. Email reminders for tasks and study sessions.
2. Silent in-app reminder popups.
3. Browser push notifications, including when the CampusHub tab is closed.

The reminder scheduler checks for upcoming activities approximately every minute. Delivery records prevent duplicate reminder claims. Users can configure reminder times and notification preferences.

Push registration requires browser permission. Delivery depends on backend uptime, browser support and operating-system notification settings.

## Security

- BCrypt password hashing
- JWT-based authentication
- Email OTP verification
- Account-scoped data access
- Explicit CORS configuration
- Task version and notebook revision conflict protection
- Encrypted Web Push delivery
- Environment-based secret configuration

## Development Status

- [x] Dashboard and responsive frontend
- [x] Java REST API
- [x] MySQL integration
- [x] JWT authentication
- [x] Email OTP
- [x] Cloud notebook library
- [x] Email reminders
- [x] Browser push notifications
- [x] Local startup automation
- [x] Password recovery email delivered and recovery UI smoke-tested
- [x] Live task and study email and push delivery verified with tab closed
- [x] CI integration and frontend syntax checks
- [ ] Independent security assessment and broader load testing

Automated tests and manual checks are not a security certification. See [release verification notes](docs/release-verification.md) for evidence, constraints, and remaining checks. Free hosting limitations prevent reliable continuous scheduling on the existing Render free service.

## Project Purpose

CampusHub demonstrates full-stack development, REST API design, authentication, relational databases, notification scheduling and cloud deployment concepts.

