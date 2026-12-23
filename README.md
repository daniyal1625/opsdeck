# OpsDeck

**Self-hostable maintenance operations platform** — maintenance tickets, an asset registry, role-based access for admins, technicians and requesters, and a real-time ticket board powered by Server-Sent Events. Passwordless email OTP sign-in, first-class security defaults, and a single `docker compose up`.

**Live demo:** [opsdeck-beige.vercel.app](https://opsdeck-beige.vercel.app) — sign in with the seeded `@example.com` accounts; on the hosted demo, codes appear in the built-in demo inbox instead of being emailed. Docker Compose remains the reference self-host setup.

**GitHub:** [github.com/daniyal1625/opsdeck](https://github.com/daniyal1625/opsdeck)

![OpsDeck live board](docs/screenshots/04-board.png)

---

## Why OpsDeck

Facilities and maintenance teams coordinate work across inboxes, spreadsheets and chat threads. OpsDeck keeps that work in one calm place:

- **Ticket workflow** — `open → in_progress → resolved → closed` (with rework and admin reopen), priority, asset link, technician assignment, comments and file attachments.
- **Asset registry** — name, code, location, category, status and notes, searchable and filterable.
- **Three roles, enforced server-side** — admins manage everything, technicians move assigned tickets through the workflow, requesters see only their own tickets.
- **Real-time board** — tickets appear and advance on every connected screen without a refresh; the event stream carries only IDs and event types, never ticket content.
- **Passwordless sign-in** — hashed, single-use, time-limited email codes with resend cooldown, attempt limits and per-address/per-IP rate limits.
- **Self-host ready** — Postgres + app + Mailpit via Docker Compose, migrations run on boot, fail-fast production preflight, non-root container, healthchecks.

---

## Screenshots

| Sign in (email code) | Verify code |
| --- | --- |
| ![Login](docs/screenshots/01-login.png) | ![OTP verification](docs/screenshots/02-otp.png) |

| Overview dashboard | New ticket dialog |
| --- | --- |
| ![Dashboard](docs/screenshots/03-dashboard.png) | ![New ticket dialog](docs/screenshots/08-new-ticket-dialog.png) |

| Ticket list | Ticket detail |
| --- | --- |
| ![Tickets](docs/screenshots/05-tickets.png) | ![Ticket detail](docs/screenshots/06-ticket-detail.png) |

| Asset registry | Requester's own ticket (comments + attachment) |
| --- | --- |
| ![Assets](docs/screenshots/07-assets.png) | ![Requester ticket detail](docs/screenshots/10-requester-ticket-detail.png) |

| Requester board (scoped) | Requester read-only assets |
| --- | --- |
| ![Requester board](docs/screenshots/09-requester-board.png) | ![Requester assets](docs/screenshots/12-requester-assets.png) |

Requesters opening a ticket that is not theirs get a neutral not-found state — the API returns `404` so existence is not leaked:

![Requester not found](docs/screenshots/11-requester-not-found.png)

---

## Architecture

```mermaid
flowchart LR
  Browser["Browser (Next.js App Router UI)"] -->|"HTTPS via reverse proxy"| App["OpsDeck app<br/>Next.js 15 route handlers + middleware"]
  Browser -.->|"SSE /api/events (auth required)"| App
  App -->|"Drizzle ORM (parameterized SQL)"| DB[("PostgreSQL 17")]
  App -->|"SMTP"| SMTP["SMTP relay<br/>(Mailpit for local dev)"]
  App -->|"random storage keys"| Volume[("Uploads volume")]
```

- **Next.js 15 (App Router, Node runtime)** — server components for role-aware pages; route handlers for the JSON API, SSE stream, OTP auth and attachment streaming. Middleware applies a per-request nonce CSP to pages and performs the fast cookie gate.
- **PostgreSQL + Drizzle ORM** — typed schema, check constraints, and migrations in `drizzle/`. All queries are parameterized through Drizzle; no user input is concatenated into SQL.
- **Real-time** — `GET /api/events` is an authenticated SSE endpoint backed by an in-process event emitter. Events carry only `{ type, ticketId | assetId, at }`; requesters receive only their own ticket events plus asset events. Heartbeats every 15 s, `retry: 3000` hint, `X-Accel-Buffering: no`. Setting `NEXT_PUBLIC_OPSDECK_POLL_MS` (e.g. `5000`) switches client views to periodic polling for serverless hosts; unset keeps SSE.
- **Files** — attachments stream through an authorized route (`GET /api/attachments/:id/download`) with `Content-Disposition: attachment`, `nosniff`, restrictive CSP and `no-store`. Files live under random `32-hex.ext` keys, never under user-supplied names. `STORAGE_DRIVER=fs` keeps them on disk (default); `STORAGE_DRIVER=vercel-blob` stores them in a private Vercel Blob store for the hosted demo.
- **Email** — OTP codes are delivered over SMTP (Mailpit for local dev, any relay in production). Hashes are keyed-HMACs bound to the OTP row ID; plaintext codes are never stored or logged. For the hosted demo only, `EMAIL_TRANSPORT=demo` captures codes for the three seeded `@example.com` accounts in a `demo_outbox` table served by the gated demo inbox.

---

## Roles & permissions

| Capability | Admin | Technician | Requester |
| --- | :---: | :---: | :---: |
| View asset registry | ✅ | ✅ | ✅ |
| Create / edit / delete assets | ✅ | — | — |
| List users (technicians) | ✅ | — | — |
| View tickets | All | All | Own only |
| Create tickets | ✅ | ✅ | ✅ |
| Assign a technician on create | ✅ | — | — |
| Edit ticket fields / delete ticket | ✅ | — | — |
| Comment / attach files | On visible tickets | On visible tickets | On own tickets |
| Change ticket status | Any ticket | Assigned tickets only | — |
| Reopen a closed ticket | ✅ | — | — |

**Status workflow**

```
open ──▶ in_progress ──▶ resolved ──▶ closed
              ▲               │            │
              └── reopen ─────┘            │
              ◀──────── reopen (admin) ────┘
```

- Technicians advance tickets assigned to them, can send `resolved → in_progress`, and cannot reopen closed tickets.
- Requesters can track, comment on and attach files to their own tickets but cannot change status, assignment, or see anyone else's tickets (cross-requester requests return `404`).
- The same pure RBAC rules (`src/lib/rbac.ts`) drive both UI affordances and server-side route checks — tests assert the server rules independently.

---

## Quick start (Docker Compose)

Requirements: Docker Engine with Compose v2.

```bash
git clone https://github.com/daniyal1625/opsdeck.git opsdeck && cd opsdeck
cp .env.example .env
```

Edit `.env` and replace every placeholder:

- `POSTGRES_PASSWORD` (16+ chars) and the matching password inside `DATABASE_URL` / `TEST_DATABASE_URL`
- `SESSION_SECRET` and `OTP_HASH_SECRET` — two different random values of 32+ chars

Generate values with:

```bash
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
```

Then start the stack:

```bash
docker compose up -d --build
docker compose exec app node scripts/seed.mjs   # optional demo data
```

| Service | URL / port | Notes |
| --- | --- | --- |
| App | <http://localhost:3000> | healthcheck at `/api/health` |
| Mailpit UI | <http://localhost:8025> | captures all outgoing OTP emails locally |
| Mailpit SMTP | `127.0.0.1:1025` | used by the containerized app |
| PostgreSQL | `127.0.0.1:5433` | bound to localhost; host port 5433 avoids clashing with a local Postgres on 5432 |

The app container runs `preflight → migrate → server` on every start, so schema migrations are applied automatically before serving traffic. Uploaded files live in the `opsdeck_uploads` named volume; database data in `opsdeck_db`.

### Demo accounts (seeded, fictional)

All identities are `@example.com` placeholders. There are no passwords — request a code and read it in Mailpit (`http://localhost:8025`).

| Email | Role | Purpose |
| --- | --- | --- |
| `admin@example.com` | admin | Full access |
| `technician@example.com` | technician | Workflow on assigned tickets |
| `requester@example.com` | requester | Own tickets |
| `requester2@example.com` | requester | Proves requesters cannot see each other's tickets |

With `DEMO_LOGIN_HINTS=true` (the Compose default) the login screen lists the three primary demo accounts for convenience. Set it to `false` for any real deployment.

### Hosted demo (Vercel)

The public demo at [opsdeck-beige.vercel.app](https://opsdeck-beige.vercel.app) runs the same app adapted for serverless:

- **Database** — Neon Postgres (free tier), migrated and seeded with the same fictional `@example.com` data.
- **Email** — `EMAIL_TRANSPORT=demo` with `DEMO_INBOX_ENABLED=true`. Instead of sending mail, codes for `admin@example.com`, `technician@example.com` and `requester@example.com` are captured in `demo_outbox` (pruned to the last hour on write). The login screen's **Hosted demo inbox** panel calls `GET /api/demo/inbox?email=…` to fill the newest code. Other addresses are never stored or returned (`404`). This endpoint is disabled unless `DEMO_INBOX_ENABLED=true`; never enable it for a real deployment.
- **Files** — `STORAGE_DRIVER=vercel-blob` with a private Vercel Blob store (`BLOB_READ_WRITE_TOKEN`). Downloads still go through the authorized API route.
- **Realtime** — `NEXT_PUBLIC_OPSDECK_POLL_MS=5000` switches board, ticket, asset and detail views to 5-second polling; `/api/events` SSE stays the default for self-hosted deployments.
- **Caveats** — demo data and demo-role sessions are public by design; rate limiting is in-memory per serverless instance rather than global; Vercel's 4.5 MB request body limit applies before the app's 5 MB attachment cap; free-tier cold starts and quotas apply. Use Docker Compose for real self-hosting.

---

## Local development (without the app container)

Requirements: Node.js ≥ 22.12 and Docker (for Postgres + Mailpit).

```bash
npm ci
cp .env.example .env       # fill in secrets; DATABASE_URL points at localhost:5433
docker compose up -d db mailpit
npm run db:migrate
npm run db:seed            # optional demo data
npm run dev
```

### Tests, lint, typecheck, build

Integration tests need a dedicated database — do not point `TEST_DATABASE_URL` at your dev database, because the suite truncates tables between tests.

```bash
# one-time: create the test database
docker compose exec db createdb -U opsdeck opsdeck_test

npm run lint
npm run typecheck
npm test
npm run build
```

The Vitest suite currently contains **77 tests** across 8 files:

- **Unit** (`tests/unit/`) — RBAC matrix and transitions, OTP/session/cookie primitives, attachment validation and path-traversal guards, environment validation (including demo-email and blob-storage gating), rate limiter, ticket reference formatting.
- **Integration** (`tests/integration/`) — real route handlers against Postgres: OTP login lifecycle, session tampering/expiry, CSRF matrix, oversized bodies, mutation rate limits, asset CRUD/search, ticket CRUD/scoping/workflow, attachments (upload/download/traversal/hostile filenames/MIME spoofing), SSE payload minimisation, hosted demo inbox lifecycle/scoping.

`npm test` runs once; `npm run test:watch` watches. The Vitest global setup applies migrations to `TEST_DATABASE_URL`; email is captured by an in-memory transport and uploads go to `tests/.tmp/uploads`.

### CI

`.github/workflows/ci.yml` runs on pushes to `main` and on pull requests: `npm ci` → `npm run lint` → `npm run typecheck` → `npm test` → `npm run build`, against a `postgres:17-alpine` service container with dummy CI-only secrets and memory email transport.

---

## Configuration reference

All configuration is environment-based; `.env` is gitignored and `.env.example` is committed. No secrets have defaults in `docker-compose.yml`.

| Variable | Required | Description |
| --- | --- | --- |
| `POSTGRES_USER` / `POSTGRES_PASSWORD` / `POSTGRES_DB` | Compose | Database bootstrap credentials. `POSTGRES_PASSWORD` must be 16+ chars in production. |
| `DATABASE_URL` | Yes | Postgres connection string used by the app, migrations, seed and CLI scripts. |
| `TEST_DATABASE_URL` | Tests | Separate test database. Required by `npm test`. |
| `SESSION_SECRET` | Yes | ≥ 32 random chars; signs the session cookie (HMAC-SHA256). |
| `OTP_HASH_SECRET` | Yes | ≥ 32 random chars, different from `SESSION_SECRET`; peppers OTP hashes. |
| `APP_URL` | Production | Public origin, e.g. `https://ops.example.com`. Must be HTTPS outside loopback. |
| `ORG_NAME` | No | Organization display name (default `Demo Org` in Compose). |
| `EMAIL_TRANSPORT` | No | `smtp` (default for self-hosting), `demo` (hosted demo only, requires `DEMO_INBOX_ENABLED=true`), `console` (dev only), `memory` (tests). Production allows `smtp` or gated `demo`. |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASSWORD` | With `smtp` | Mail relay settings. If one of user/password is set, both must be. Compose wires the app to Mailpit. |
| `MAIL_FROM` | No | Sender header, single line (default `OpsDeck <no-reply@opsdeck.local>`). |
| `DEMO_INBOX_ENABLED` | Hosted demo | `true` enables `EMAIL_TRANSPORT=demo` and `GET /api/demo/inbox` for the three seeded demo accounts. Never enable for a real deployment. |
| `STORAGE_DIR` | With `fs` storage | Directory for uploaded attachments (`/app/data/uploads` in the container). Required in production when `STORAGE_DRIVER=fs` (default). |
| `STORAGE_DRIVER` | No | `fs` (default, local volume) or `vercel-blob` (private Vercel Blob store for the hosted demo). |
| `BLOB_READ_WRITE_TOKEN` | With `vercel-blob` | Private Vercel Blob store token (injected by Vercel storage connect). |
| `DEMO_LOGIN_HINTS` | No | `true` shows the seeded demo accounts on the login screen (and the demo inbox panel when `DEMO_INBOX_ENABLED=true`). Set `false` in real deployments. |
| `NEXT_PUBLIC_OPSDECK_POLL_MS` | No | Unset/`0` keeps SSE; a value ≥ 2000 switches client views to polling at that interval (`5000` on the hosted demo). Inlined at build time and public. |
| `TRUST_PROXY` | No | Set `true` only behind a trusted reverse proxy so `X-Forwarded-For` / `X-Forwarded-Host` are honoured for rate limiting and origin checks. |
| `COOKIE_SECURE` | No | `true` forces the `Secure` cookie flag outside production (it is always on in production). |
| `APP_PORT` | Compose | Host port for the app (default `3000`). |

---

## Self-hosting in production

1. **Generate real secrets** — `SESSION_SECRET`, `OTP_HASH_SECRET`, `POSTGRES_PASSWORD`; never reuse the example placeholders. The preflight script and runtime env validator refuse to start on missing, short, repeated, or placeholder-looking values, without echoing secrets.
2. **Set deployment values** in `.env`:
   ```dotenv
   APP_URL=https://ops.example.com
   DEMO_LOGIN_HINTS=false
   EMAIL_TRANSPORT=smtp
   SMTP_HOST=smtp.your-provider.example
   SMTP_PORT=587
   SMTP_SECURE=false
   SMTP_USER=...
   SMTP_PASSWORD=...
   MAIL_FROM=OpsDeck <ops@your-domain.example>
   TRUST_PROXY=true   # only when behind a reverse proxy you control
   ```
   Leave `STORAGE_DRIVER` unset (filesystem), `DEMO_INBOX_ENABLED` unset and `NEXT_PUBLIC_OPSDECK_POLL_MS` unset to keep the reference SMTP + disk + SSE setup used by Compose.
3. **Terminate TLS at a reverse proxy** and set HSTS there (the app does not emit `Strict-Transport-Security` over plain HTTP; HSTS belongs on the HTTPS host):
   ```caddy
   ops.example.com {
     header Strict-Transport-Security "max-age=31536000; includeSubDomains"
     reverse_proxy 127.0.0.1:3000
   }
   ```
   With nginx, also disable proxy buffering for `/api/events` (`proxy_buffering off; proxy_read_timeout 1h;`) so SSE flushes immediately. Keep the app, Postgres (`127.0.0.1:5433`) and Mailpit ports off the public internet — remove or bind them to loopback in a production override.
4. **Create real users** (there is no public signup):
   ```bash
   docker compose exec app node scripts/create-user.mjs \
     --email ops-lead@your-domain.example --name "Ops Lead" --role admin
   ```
   Re-running for an existing email updates the name, role and reactivates the user. Roles: `admin`, `technician`, `requester`.
5. **Disable Mailpit** or point `SMTP_*` at your real relay; Mailpit is for local capture only.
6. **Back up** both stateful pieces:
   ```bash
   docker compose exec -T db pg_dump -U opsdeck opsdeck > opsdeck-backup.sql
   docker run --rm -v opsdeck_opsdeck_uploads:/data -v "$PWD":/backup alpine \
     tar czf /backup/opsdeck-uploads.tgz -C /data .
   ```

### SSE and scaling notes

The event bus and rate-limit buckets are **in-process**. Run one app replica for a single-node deployment. If you later scale horizontally, put a shared pub/sub (e.g. Postgres `LISTEN/NOTIFY` or Redis) behind `src/lib/events.ts` and a shared store behind `src/lib/rate-limit.ts`, and ensure the proxy supports long-lived streaming responses.

**Serverless hosts:** the SSE endpoint is not a good fit for short-lived serverless functions (Vercel Functions, AWS Lambda) because the board relies on a long-lived connection with 15-second heartbeats. For that environment set `NEXT_PUBLIC_OPSDECK_POLL_MS` (the hosted demo uses `5000`) so client views refresh by polling instead of opening `EventSource`; `/api/events` remains available for container/VM deployments. On serverless, rate-limit buckets are per function instance rather than global, so the limits are best-effort across concurrent instances. For production self-hosting, use a container host/VM or a long-timeout Node runtime.

### Container notes

- Multi-stage `Dockerfile` on `node:22-alpine`, Next.js standalone output, runs as non-root user `nextjs` (uid 1001).
- `HEALTHCHECK` probes `GET /api/health` (which verifies database connectivity).
- Compose sets `init: true` and `restart: unless-stopped`; Postgres and app have healthchecks.
- `docker compose restart app` resets the in-memory rate-limit buckets (sessions persist in Postgres).

---

## Security summary

The full verification report is in [`docs/SECURITY-AUDIT.md`](docs/SECURITY-AUDIT.md). Highlights:

- **Passwordless auth** — 6-digit codes, HMAC-SHA256 hashed with a secret pepper and bound to the OTP row, 10-minute expiry, 5 attempts, 60-second resend cooldown, atomic single-use claim, old codes consumed when a new one is issued. Unknown/inactive emails get identical generic responses. Expired OTPs and sessions are cleaned up on write.
- **Sessions** — 256-bit random token in an HMAC-signed `HttpOnly; SameSite=Lax; Secure` cookie (Secure always in production). The database stores only the SHA-256 hash. Every request re-validates the signature, expiry and active user from the database; role changes and deactivation take effect immediately.
- **CSRF** — `SameSite=Lax` plus an `assertSameOrigin` guard on every cookie-authenticated mutation, rejecting mismatched `Origin` or cross-site `Sec-Fetch-Site`. Non-browser clients without origin headers are still accepted; the deployed host is compared against `request.nextUrl.host` and the `Host` header.
- **Authorization** — every route and attachment download checks the authenticated user and RBAC rules server-side; unauthorized requesters get `404` on other users' tickets, comments, status, uploads and downloads. Tested.
- **Input handling** — zod schemas with length caps on every request; 32 KB JSON body cap (declared and actual); LIKE wildcards escaped; Drizzle parameterized queries only; no raw SQL from user input; no `dangerouslySetInnerHTML`; no outbound fetches from user input.
- **Uploads** — MIME allowlist (PDF, PNG, JPEG, GIF, WebP, TXT, CSV), 5 MB cap, magic-byte/content verification (rejects HTML/SVG/XML and polyglots), ASCII-safe filenames, random storage keys, path resolution constrained to `STORAGE_DIR` (or private Blob keys under `STORAGE_DRIVER=vercel-blob`), downloads always `Content-Disposition: attachment` with `nosniff`, restrictive CSP and `no-store`.
- **Hosted demo inbox** — disabled unless `DEMO_INBOX_ENABLED=true`; only the three seeded `@example.com` accounts are captured and readable, other addresses return `404`; invalid emails return `422`; rate-limited 120 requests per IP per 15 minutes; `demo_outbox` rows exist only for demo accounts and older rows are pruned on write. Never enable in a real deployment.
- **SSE privacy** — authenticated stream; events carry only `{ type, ticketId | assetId, at }`; requesters only receive their own ticket events.
- **Headers** — CSP with per-request nonce (`strict-dynamic`), `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy`, COOP, `X-DNS-Prefetch-Control: off`; API responses `no-store` and `default-src 'none'`; HSTS at the TLS host.
- **Rate limits** — OTP request: 5 per email per 15 min + 60 per IP per 15 min; OTP verify: 60 per IP per 15 min; authenticated mutations: 120 per user per minute, with `Retry-After`.
- **Dependencies** — `npm audit --omit=dev` reports **0 vulnerabilities**. The remaining dev-only advisory comes from `drizzle-kit`'s legacy esbuild loader and is not part of the runtime image. A `postcss` override pins the fixed release used by Next.js.
- **Privacy** — all seed/demo/test identities are fictional `@example.com` accounts; fonts are self-hosted via `@fontsource-variable`; no analytics, trackers or third-party scripts.

---

## API overview

All JSON endpoints return `{ "error": { "code", "message", "details?" } }` on failure. Mutations require same-origin; cookie-authenticated.

| Method & path | Access | Purpose |
| --- | --- | --- |
| `GET /api/health` | Public | Liveness + database check |
| `POST /api/auth/request-otp` | Public | Email a single-use code (rate-limited, generic response) |
| `POST /api/auth/verify-otp` | Public | Verify code, create session cookie |
| `GET /api/auth/me` | Authenticated | Current user + organization |
| `POST /api/auth/logout` | Authenticated + same-origin | Destroy session and clear cookie |
| `GET /api/assets` | Authenticated | Search/filter/paginate assets, categories |
| `POST /api/assets` | Admin | Create asset |
| `PATCH /api/assets/:id` · `DELETE /api/assets/:id` | Admin | Update / delete asset (unlinks tickets) |
| `GET /api/tickets` | Authenticated (scoped) | Search/filter/paginate visible tickets |
| `POST /api/tickets` | Authenticated | Create ticket (admin may assign) |
| `GET /api/tickets/:id` | Visible to actor | Ticket detail with comments and attachments |
| `PATCH /api/tickets/:id` · `DELETE /api/tickets/:id` | Admin | Edit fields/assignment · delete with comments + files |
| `PATCH /api/tickets/:id/status` | Admin / assigned technician | Workflow transition |
| `POST /api/tickets/:id/comments` | Visible to actor | Add comment (≤ 2000 chars) |
| `POST /api/tickets/:id/attachments` | Visible to actor | Upload file (multipart, allowlisted types, ≤ 5 MB) |
| `GET /api/attachments/:id/download` | Visible to actor | Authorized download as attachment |
| `GET /api/users` | Admin | Active users, optional `?role=technician` |
| `GET /api/events` | Authenticated | SSE stream (ticket/asset events, heartbeats); self-host default |
| `GET /api/demo/inbox?email=` | Hosted demo only | Latest captured code for a seeded demo account when `DEMO_INBOX_ENABLED=true`; `404` otherwise; rate-limited |

---

## Project structure

```
├─ src/
│  ├─ app/
│  │  ├─ (app)/                 # Authenticated pages: dashboard, board, tickets, assets
│  │  ├─ api/                   # Route handlers (auth, tickets, assets, attachments, events, users, health)
│  │  ├─ login/                 # Passwordless login page
│  │  ├─ globals.css            # Tailwind v4 theme + component classes
│  │  └─ layout.tsx
│  ├─ components/               # App shell, board, ticket detail, forms, dialogs, UI primitives
│  ├─ db/                       # Drizzle schema + pooled connection
│  ├─ lib/                      # auth, rbac, http, security, env, assets, tickets, events, rate-limit, email, demo-inbox, storage, realtime
│  └─ middleware.ts             # Nonce CSP for pages + fast auth redirect
├─ drizzle/                     # SQL migrations + Drizzle journal
├─ scripts/                     # preflight, migrate, seed, create-user, docker-entrypoint
├─ tests/                       # Vitest unit + integration suites and setup
├─ docs/                        # Screenshots and SECURITY-AUDIT.md
├─ Dockerfile · docker-compose.yml
└─ .github/workflows/ci.yml
```

### npm scripts

| Script | What it does |
| --- | --- |
| `npm run dev` | Start Next.js dev server |
| `npm run build` / `npm start` | Production build / start |
| `npm run lint` | ESLint (flat config, `eslint-config-next`) |
| `npm run typecheck` | `tsc --noEmit` |
| `npm test` | Vitest run (unit + integration) |
| `npm run db:generate` | Generate a Drizzle migration after schema edits |
| `npm run db:migrate` / `db:seed` | Apply migrations / seed demo data |
| `npm run user:create -- --email … --name … --role …` | Provision or update a user |
| `npm run preflight` | Validate production configuration locally |

---

## Design notes

- Warm paper / deep ink palette with an orange accent, self-hosted Manrope and JetBrains Mono variable fonts, hand-built accessible components (native `<dialog>`, focus rings, reduced-motion-friendly transitions).
- Ticket references derive from the last six hex digits of the UUID (`TKT-000001`), so seeded tickets stay readable and stable.
- The board renders columns for all four statuses, with inline next-step actions only when the signed-in actor is allowed to perform them.

## License

[MIT](LICENSE) © 2026 daniyal1625
