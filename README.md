# Prowider — Lead Generation & Automatic Distribution System

Prowider is a production-ready full-stack web application built with **Next.js (App Router)**, **React**, **TypeScript**, **PostgreSQL**, **Prisma ORM**, and **Tailwind CSS**.

Customers submit service enquiries through a public form (`/request-service`). Every valid enquiry is automatically routed—inside a concurrency-safe PostgreSQL transaction—to **exactly three distinct eligible service providers** using strict mandatory rules, persistent round-robin rotation, and a hard monthly quota of **10 leads per provider**.

---

## Table of Contents

1. [Technology Stack](#1-technology-stack)
2. [Project Structure](#2-project-structure)
3. [Environment Variables](#3-environment-variables)
4. [PostgreSQL & Neon Setup](#4-postgresql--neon-setup)
5. [Installation, Migration & Seeding](#5-installation-migration--seeding)
6. [Running Locally](#6-running-locally)
7. [API Endpoint Documentation](#7-api-endpoint-documentation)
8. [Database Design Explanation](#8-database-design-explanation)
9. [Lead Distribution Algorithm](#9-lead-distribution-algorithm)
10. [Concurrency & Reliability Handling](#10-concurrency--reliability-handling)
11. [Webhook Security & Idempotency](#11-webhook-security--idempotency)
12. [Running the Automated Test Suite](#12-running-the-automated-test-suite)
13. [Deploying to Vercel](#13-deploying-to-vercel)

---

## 1. Technology Stack

- **Frontend:** Next.js 15 (App Router), React 19, TypeScript, Tailwind CSS
- **Backend:** Next.js Route Handlers (`src/app/api/**`)
- **Database:** PostgreSQL (Neon PostgreSQL recommended for production)
- **ORM:** Prisma 6
- **Validation:** Zod
- **Real-Time Updates:** Server-Sent Events (`/api/events`) backed by PostgreSQL with automatic polling fallback
- **Authentication:** HMAC-SHA256 signed `HttpOnly` admin session cookies
- **Hosting:** Vercel

---

## 2. Project Structure

```text
prowider/
├── prisma/
│   ├── schema.prisma          # PostgreSQL models, relations, indexes, unique constraints
│   ├── migrations/            # Versioned SQL migrations + CHECK constraints
│   └── seed.ts                # Idempotent seed for Services 1-3 & Providers 1-8
├── scripts/
│   └── test-suite.ts          # End-to-end & 20-lead concurrency verification script
├── src/
│   ├── app/
│   │   ├── page.tsx           # Home page
│   │   ├── request-service/   # Public lead submission page
│   │   ├── dashboard/         # Protected real-time admin dashboard
│   │   ├── test-tools/        # Protected admin test & verification console
│   │   ├── login/             # Admin login page
│   │   └── api/
│   │       ├── services/
│   │       ├── leads/
│   │       ├── dashboard/
│   │       ├── events/        # Server-Sent Events (SSE) stream
│   │       ├── providers/[id]/
│   │       ├── subscribe/
│   │       ├── webhook/payment-success/
│   │       ├── auth/{login,logout,me}/
│   │       └── test-tools/{state,generate-leads,simulate-webhook,retry-allocations,retry-notifications,clear}/
│   ├── components/            # Navbar, forms, dashboard & test-tools client UIs
│   └── lib/
│       ├── prisma.ts          # Singleton Prisma client
│       ├── auth.ts            # Timing-safe admin login & signed session cookies
│       ├── webhook.ts         # HMAC-SHA256 signature verification
│       ├── validation.ts      # Zod schemas & mobile number normalization
│       ├── period.ts          # UTC calendar month/year helpers
│       ├── distribution.ts    # Transaction-safe lead distribution engine
│       ├── subscriptions.ts   # Subscription creation & idempotent webhook processor
│       └── dashboard-data.ts  # Filtered/paginated PostgreSQL dashboard query helper
├── .env.example
├── vercel.json
└── package.json
```

---

## 3. Environment Variables

Copy `.env.example` to `.env` and fill in your real values (never commit `.env` to Git):

```env
DATABASE_URL="postgresql://USER:PASSWORD@HOST:5432/prowider?sslmode=require"
DIRECT_URL="postgresql://USER:PASSWORD@HOST:5432/prowider?sslmode=require"

ADMIN_EMAIL="admin@prowider.local"
ADMIN_PASSWORD="your-strong-admin-password"
SESSION_SECRET="generate-a-64-char-random-hex-string"

WEBHOOK_SECRET="generate-a-random-webhook-signing-secret"

NEXT_PUBLIC_APP_URL="http://localhost:3000"
```

Generate strong secrets using Node.js:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

---

## 4. PostgreSQL & Neon Setup

### Option A: Neon PostgreSQL (Recommended for Vercel)

1. Sign up or log in at [https://neon.tech](https://neon.tech).
2. Create a new project (e.g., `prowider`).
3. In the Neon dashboard, copy:
   - **Pooled connection string** → set as `DATABASE_URL` (append `&pgbouncer=true` if not present).
   - **Direct connection string** → set as `DIRECT_URL` (used by Prisma Migrate).

### Option B: Local PostgreSQL

1. Install PostgreSQL 15+ locally.
2. Create a database named `prowider`.
3. Set both `DATABASE_URL` and `DIRECT_URL` to:
   ```env
   DATABASE_URL="postgresql://postgres:YOUR_PASSWORD@localhost:5432/prowider?schema=public"
   DIRECT_URL="postgresql://postgres:YOUR_PASSWORD@localhost:5432/prowider?schema=public"
   ```

---

## 5. Installation, Migration & Seeding

```bash
# 1. Install dependencies
npm install

# 2. Generate Prisma Client
npm run db:generate

# 3. Apply database migrations (includes PostgreSQL CHECK constraint on quotas)
npm run db:migrate:deploy

# 4. Seed the database (3 services, 8 providers, eligibility rules, monthly quotas)
npm run db:seed
```

> During local schema development you can use `npm run db:migrate` (`prisma migrate dev`).

### Initial Seeded Data

- **Services:** `Service 1`, `Service 2`, `Service 3`
- **Providers:** `Provider 1` through `Provider 8` (all active, monthly quota = **10 leads**)
- **Eligibility:**
  - Providers 1–4 → Service 1 & Service 3
  - Providers 5–8 → Service 2 & Service 3

---

## 6. Running Locally

```bash
# Development mode
npm run dev

# Production build & start
npm run build
npm run start
```

Pages:
- `/` — Home page & distribution rules overview
- `/request-service` — Public customer enquiry form (service is never preselected)
- `/login` — Admin sign-in page
- `/dashboard` — Protected real-time admin dashboard
- `/test-tools` — Protected test & simulation console

---

## 7. API Endpoint Documentation

### Public Endpoints

| Method | Path | Description |
| --- | --- | --- |
| `GET` | `/api/services` | Returns all available services (`id`, `code`, `name`, `description`). |
| `POST` | `/api/leads` | Validates and saves a customer enquiry, enforces `[mobileNumber, serviceId]` uniqueness, and distributes atomically to 3 providers. Returns `201`, `400`, or `409` on duplicate. |

### Authentication Endpoints

| Method | Path | Description |
| --- | --- | --- |
| `POST` | `/api/auth/login` | Validates `ADMIN_EMAIL` & `ADMIN_PASSWORD` with timing-safe comparison; sets signed `HttpOnly` cookie. |
| `POST` | `/api/auth/logout` | Clears the admin session cookie. |
| `GET` | `/api/auth/me` | Reports whether admin auth is configured and whether the caller is authenticated. |

### Protected Admin Endpoints (`401` without session cookie)

| Method | Path | Description |
| --- | --- | --- |
| `GET` | `/api/dashboard` | Returns providers, quotas, rotation state, pending allocations, recent events, and filtered/paginated leads (`?search=&serviceId=&status=&page=&pageSize=`). |
| `GET` | `/api/events` | Server-Sent Events stream emitting `update` payloads when new `RealtimeEvent` rows appear. |
| `PATCH` | `/api/providers/[id]` | Toggles provider `isActive` status (`{ "isActive": boolean }`). |
| `POST` | `/api/subscribe` | Creates a `PENDING` subscription and `PENDING` payment record. Never activates directly. |
| `GET` | `/api/test-tools/state` | Returns quotas, rotation states, pending leads, subscriptions, webhook history, and notification failures. |
| `POST` | `/api/test-tools/generate-leads` | Fires 1–50 simultaneous lead submissions using `Promise.allSettled`. |
| `POST` | `/api/test-tools/simulate-webhook` | Invokes the real webhook handler server-side (`SUCCESS`, `FAILED`, `DUPLICATE`, `INVALID_SIGNATURE`) without exposing `WEBHOOK_SECRET`. |
| `POST` | `/api/test-tools/retry-allocations` | Retries all `PENDING_ALLOCATION` leads safely. |
| `POST` | `/api/test-tools/retry-notifications` | Resolves failed notification logs without creating duplicate assignments. |
| `POST` | `/api/test-tools/clear` | Safely clears test-only data or resets transactional state (`confirmation: "CLEAR"` required). |

### Webhook Endpoint (Signature-Authenticated)

| Method | Path | Description |
| --- | --- | --- |
| `POST` | `/api/webhook/payment-success` | Requires `x-webhook-signature` header containing the hex HMAC-SHA256 signature of the raw request body using `WEBHOOK_SECRET`. Processes `payment.succeeded` and `payment.failed` idempotently. |

---

## 8. Database Design Explanation

All models live in `prisma/schema.prisma` using PostgreSQL:

- **`Service` & `Provider`:** Core catalog entities.
- **`ProviderService`:** Eligibility join table with `isMandatory` and deterministic `sortOrder`, enforcing `UNIQUE (providerId, serviceId)`.
- **`Lead`:** Stores enquiries with `UNIQUE (mobileNumber, serviceId)` so duplicate submissions for the same service are impossible at the database level—even under simultaneous requests.
- **`LeadAssignment`:** Tracks exact assignments with `UNIQUE (leadId, providerId)` so the same lead can never be assigned twice to one provider.
- **`ProviderMonthlyQuota`:** Keyed by `UNIQUE (providerId, year, month)` with a PostgreSQL `CHECK ("receivedCount" >= 0 AND "receivedCount" <= "quotaLimit")` constraint. Quotas reset automatically when the UTC calendar month/year changes while keeping previous months for audit history.
- **`RotationState`:** One row per service (`UNIQUE (serviceId)`) storing `cursorIndex` and `lastAssignedProviderCode`, surviving server restarts.
- **`Subscription` & `PaymentRecord`:** Subscriptions always begin as `PENDING`. `PaymentRecord.externalPaymentId` is unique.
- **`WebhookEvent`:** Logs every webhook attempt (`PROCESSED`, `DUPLICATE`, `INVALID_SIGNATURE`, `FAILED`). `idempotencyKey` is unique for the canonical processed event and `NULL` for duplicate/invalid audit rows—allowing PostgreSQL to enforce strict single-processing while retaining a full audit trail.
- **`NotificationFailure`:** Records delivery failures separately so committed leads and assignments are never lost.
- **`RealtimeEvent`:** Auto-incrementing event log powering SSE across restarts and serverless instances.

---

## 9. Lead Distribution Algorithm

Every lead must be assigned to **exactly 3 distinct eligible providers** or remain **`PENDING_ALLOCATION` with 0 assignments**:

1. **Service 1 (`SERVICE_1`):**
   - Mandatory: `Provider 1`
   - Optional (pick 2 via round-robin): `[Provider 2, Provider 3, Provider 4]`
2. **Service 2 (`SERVICE_2`):**
   - Mandatory: `Provider 5`
   - Optional (pick 2 via round-robin): `[Provider 6, Provider 7, Provider 8]`
3. **Service 3 (`SERVICE_3`):**
   - Mandatory: `Provider 1`, `Provider 4`
   - Optional (pick 1 via round-robin): `[Provider 2, Provider 3, Provider 5, Provider 6, Provider 7, Provider 8]`

Round-robin advancement example (Service 1, cursor starts at `0` = `Provider 2`):
- Lead 1 picks `P2, P3` (plus mandatory `P1`); cursor moves to index `2` (`P4`).
- Lead 2 picks `P4, P2` (plus mandatory `P1`); cursor moves to index `1` (`P3`).
- Lead 3 picks `P3, P4` (plus mandatory `P1`); cursor moves to index `0` (`P2`).
- Result across 3 leads: `P2: 2`, `P3: 2`, `P4: 2` (perfect fairness).

Mandatory providers are **never** substituted by optional providers. If a mandatory provider is inactive or exhausted, or fewer than the required optional providers are eligible, the lead is saved as `PENDING_ALLOCATION` with the exact reason and the rotation cursor is **not** advanced.

---

## 10. Concurrency & Reliability Handling

1. **Transaction-scoped PostgreSQL advisory lock** (`pg_advisory_xact_lock(7429001)`) serializes allocation across Services 1–3 (which share overlapping providers `P1–P8`), preventing deadlocks, rotation drift, and partial allocations.
2. **Conditional atomic quota updates** (`UPDATE "ProviderMonthlyQuota" SET "receivedCount" = "receivedCount" + 1 WHERE ... AND "receivedCount" < "quotaLimit"`) verify `affectedRows === 1`.
3. **Database-level CHECK & UNIQUE constraints** guarantee correctness even if two requests ever bypassed application checks.
4. **Post-commit notifications:** Notifications execute *after* the DB transaction commits. Failures are logged in `NotificationFailure` and can be retried cleanly without creating duplicate `LeadAssignment` rows.

---

## 11. Webhook Security & Idempotency

- **HMAC-SHA256 verification:** Raw request bytes are signed with `WEBHOOK_SECRET` and verified using `crypto.timingSafeEqual` to prevent timing attacks. Missing or invalid signatures are logged with `status = INVALID_SIGNATURE` and rejected with `401 Unauthorized`.
- **Idempotency:** An advisory lock (`pg_advisory_xact_lock(7429002)`) combined with the unique `idempotencyKey` index on `WebhookEvent` ensures duplicate webhook events—even when delivered simultaneously—are processed **exactly once**.
- **Single quota reset:** Only the initial transition from `PENDING` → `ACTIVE` resets the provider's quota to `10` (`receivedCount = 0`). Replayed webhooks or failed payments never reset quotas.
- **No frontend secret leakage:** `WEBHOOK_SECRET` is strictly server-side; the `/test-tools` simulator calls the real webhook handler on the server.

---

## 12. Running the Automated Test Suite

With the server running and `.env` configured:

```bash
npm run test:all
```

The script verifies:
- `401` enforcement on all protected API routes
- Admin login & wrong-password rejection
- Form validation & 5 simultaneous duplicate submissions (`1x 201`, `4x 409`)
- Same mobile number allowed for a different service
- Exact mandatory rules & fair round-robin distribution across Services 1 & 3
- Inactive mandatory provider → `PENDING_ALLOCATION` with 0 partial assignments + clean retry
- **20 simultaneous lead submissions** (zero duplicates, zero overshoots, zero partial assignments, exact DB quota parity)
- Invalid webhook signature rejection (`401`), failed payment handling, 5 simultaneous identical webhooks (`1 PROCESSED`, `4 DUPLICATE`), and replay safety after consuming new quota
- Notification failure preservation and retry with zero duplicate assignments

---

## 13. Deploying to Vercel

1. Push this repository to GitHub.
2. Create a PostgreSQL database on [Neon](https://neon.tech).
3. In Vercel, import the GitHub repository (framework preset: **Next.js**).
4. Add all environment variables from `.env.example` in **Project Settings → Environment Variables**.
5. Run migrations and seed against your Neon database from your machine (or CI):
   ```bash
   DATABASE_URL="<neon-pooled-url>" DIRECT_URL="<neon-direct-url>" npm run db:migrate:deploy
   DATABASE_URL="<neon-pooled-url>" DIRECT_URL="<neon-direct-url>" npm run db:seed
   ```
6. Deploy! `vercel.json` runs `prisma generate && next build` automatically.
7. For production SSE behavior across serverless instances, `/api/events` streams database-backed events and the dashboard automatically falls back to polling if a proxy closes idle streams.
