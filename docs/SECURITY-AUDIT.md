# OpsDeck — Security & Privacy Audit

**Audit date:** 2026-12-21
**Scope:** OpsDeck v1.0.0 (`D:\Portfolio\OpsDeck`) — application source, API route handlers, database schema/migrations, container image, Compose stack, CI workflow and dependency tree.
**Verdict:** No open high or critical findings. One real defect was discovered and fixed during verification (standalone-server CSRF origin check — §6, OPSD-01); regression-tested and re-verified live. Residual risks and operator responsibilities are listed in §7. A follow-up addendum for the opt-in hosted-demo deployment (demo email inbox, private Vercel Blob storage, polling fallback) is in §11.

---

## 1. Method

| Activity | What was done |
| --- | --- |
| Manual code review | Every route handler, `src/lib/*`, middleware, schema, upload/download path, SSE endpoint, preflight, Dockerfile, Compose and CI files reviewed. |
| Unit tests | 34 tests (`tests/unit/`): RBAC matrix, OTP/session/crypto primitives, attachment content validation, path traversal, env validation, rate limiter, ticket reference formatting. |
| Integration tests | 39 tests (`tests/integration/`) invoking the **real Next.js route handlers** against a real PostgreSQL 17 database: auth lifecycle, RBAC, CRUD, workflow, uploads/downloads, CSRF, rate limits, SSE. **73/73 passing.** |
| Browser E2E | Headless Chrome (puppeteer-core, run outside the repository) driving the Docker Compose stack over HTTP through the real UI: OTP login via Mailpit for all three roles, ticket creation, live SSE propagation, commenting, attachment upload/download, RBAC UI/API probes, logout and redirect protection. All assertions passed with zero unexpected console errors. |
| Live black-box checks | `curl` inspection of response headers on pages, API routes and attachment downloads; unauthenticated access, traversal URLs, cross-origin mutations. |
| Container inspection | Live container user, health status, image size, startup logs. |
| Dependency audit | `npm audit --omit=dev` and full `npm audit`. |
| Production build | `npm run lint`, `npm run typecheck`, `npm run build`, `npm test` all clean. |

**Environment inspected:** Next.js 15.5.31 (standalone), React 19.1.10, Drizzle ORM 0.45.4, `pg` 8.23.1, zod 4.6.7, PostgreSQL 17-alpine, Node 22-alpine, Docker Compose (app + db + Mailpit v1.21.8).

---

## 2. Summary of controls

| Area | Status | Key evidence |
| --- | --- | --- |
| Passwordless OTP authentication | ✅ Pass | Auth integration suite (12 tests); live Mailpit flow for admin/requester/technician |
| Session management & cookie integrity | ✅ Pass | Signed httpOnly cookie, hashed token in DB, tampered/expired/wrong-signature rejected |
| CSRF / request-origin defence | ✅ Pass (after OPSD-01 fix) | 7-vector CSRF matrix + same-origin/header-less acceptance + public-Host test; live 403 on evil origin |
| Authorization (RBAC) on every route/download | ✅ Pass | Unit + integration RBAC tests; live E2E 403/404 probes |
| Input validation, length caps, injection resistance | ✅ Pass | Schema/limit tests, LIKE wildcard escaping, SQL-injection string test, Drizzle-only queries |
| Attachment handling & path traversal | ✅ Pass | 10-test suite: MIME spoofing, polyglots, traversal filenames/keys, headers, cascade delete |
| Real-time SSE authorization & payload minimisation | ✅ Pass | 2 SSE tests asserting exact event keys and absence of PII/content; live push verified |
| Security headers & CSP | ✅ Pass | Live headers captured from `/login`, `/api/health`, attachment download |
| Rate limiting & abuse controls | ✅ Pass | OTP per-email/IP/verify buckets + per-user mutation bucket, `Retry-After` |
| Secrets & production boot safety | ✅ Pass | Env validation + preflight fail-fast; no default secrets in Compose; `.env` gitignored |
| Error handling & information leakage | ✅ Pass | Uniform `{error:{code,message,details?}}`; generic auth responses; no stack traces to clients |
| Privacy & demo data | ✅ Pass | Fictional `@example.com` identities only; self-hosted fonts; no trackers; minimal SSE payloads |
| Container hardening | ✅ Pass | Non-root `nextjs` (uid 1001), multi-stage standalone image, healthchecks, loopback binds |
| Production dependency vulnerabilities | ✅ Pass | `npm audit --omit=dev` → **0 vulnerabilities** |
| Dev dependency advisories | ⚠️ Accepted | 4 moderate advisories in `drizzle-kit`'s legacy `@esbuild-kit` loader (dev-only; not in runtime image) |

---

## 3. Authentication & sessions

### 3.1 OTP lifecycle

- Codes are 6 random digits, hashed with HMAC-SHA256 over `${otpId}:${code}` using `OTP_HASH_SECRET` and stored in `otp_codes`. Plaintext codes are never persisted or logged.
- **TTL 10 minutes**, **maximum 5 attempts**, **60-second resend cooldown**, **single-use**. A new code consumes older outstanding codes. Verification atomically claims the row (`consumed_at`), so concurrent replay fails.
- Unknown, inactive or malformed-looking emails receive the **same generic response** as valid ones, and only active known users trigger an email. Verified by tests: identical responses, outbox contains mail only for the known address, inactive account receives no mail and an existing session for a deactivated user returns `401`.
- Expired OTP rows are cleaned up when new codes are issued or verified.
- **Tests:** `tests/integration/auth.test.ts` — hash-not-plaintext storage, success cookie, single-use replay, 5-attempt lockout, expired code, unknown email, malformed payloads, resend cooldown with newest-code-only validity, per-email rate limit.

### 3.2 Sessions

- Session token: 32 random bytes (base64url, 43 chars). Cookie value is `token.hmac` signed with HMAC-SHA256 (`session:${token}`) using `SESSION_SECRET`. The database stores only the SHA-256 hash of the token.
- Cookie flags: `HttpOnly; SameSite=Lax; Path=/; Max-Age=604800` (7 days), `Secure` **always** when `NODE_ENV=production` (Compose sets it). `opsdeck_session` value redacted from all audit output.
- Every request re-derives the session from the signed cookie, looks up the token hash joined to the user, and checks **expiry and `is_active`** from the database. Tampered, unsigned, wrong-signature, expired and deactivated-user sessions all return `401`.
- Logout (`POST /api/auth/logout`) requires same-origin, deletes the DB session row and clears the cookie; the old cookie is rejected afterwards.
- **Live E2E:** login set `HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=604800`; after Sign out, `/dashboard` redirects to `/login` and protected APIs return `401`.
- **Tests:** `tests/integration/auth.test.ts` (cookie flags, hash storage, logout invalidation, tampered/unsigned/expired/wrong-signature, unauth matrix across all protected GETs) and `tests/unit/security.test.ts`.

---

## 4. Authorization (RBAC)

Enforced **server-side** on every route and on attachment downloads; UI affordances derive from the same pure rules in `src/lib/rbac.ts`.

| Rule | Admin | Technician | Requester |
| --- | --- | --- | --- |
| Visible tickets | all | all | own (`created_by_id = user.id`) only |
| Create ticket | ✅ | ✅ (cannot assign) | ✅ (cannot assign) |
| Edit ticket fields / delete / assign | ✅ | 403 | 403 |
| Status transitions | any valid next | assigned tickets only; no closed→open | never |
| Comments / attachments | visible tickets | visible tickets | own tickets only |
| Assets read | ✅ | ✅ | ✅ |
| Assets write | ✅ | 403 | 403 |
| Users list | ✅ | 403 | 403 |

- Cross-user access returns **`404 NOT_FOUND`** rather than `403` so ticket, comment, attachment and download existence is not disclosed. Same-user but forbidden actions (e.g. requester status change on own ticket) return **`403 FORBIDDEN`**.
- Invalid status transitions return `409 INVALID_TRANSITION` with role-aware allowed-next hints.
- **Tests:** `tests/unit/rbac.test.ts` (14 tests) and `tests/integration/tickets.test.ts` / `assets-attachments.test.ts` / `auth.test.ts`. Integration cases include: requester/technician blocked from admin mutations; requester blocked from another requester's ticket, comment, upload, status, download; technician blocked from unassigned ticket transitions; technician loses status rights after reassignment; inactive users excluded from users list and assignment.
- **Live E2E API probes (requester session):**
  - `POST /api/assets` → `403 FORBIDDEN`
  - `GET /api/users` → `403 FORBIDDEN`
  - `PATCH /api/tickets/<other requester's ticket>/status` → `404 NOT_FOUND`
  - `PATCH /api/tickets/<own ticket>/status` → `403 FORBIDDEN`
  - Direct URL to another requester's ticket → generic "Ticket not found" screen with no title leakage
- **Live E2E API probes (technician session):** `GET /api/users` → `403`, `POST /api/assets` → `403`; assigned in-progress ticket shows **Mark resolved**; no **Delete** action.
- **Live unauth checks:** download without cookie → `401`; `/api/tickets`, `/api/assets`, `/api/users`, `/api/events` → `401`; pages redirect to `/login`.

---

## 5. Input handling, injection and file security

### 5.1 Request validation & injection resistance

- Every JSON body is parsed by a zod schema with strict object shapes (extra keys rejected as `422 VALIDATION_ERROR` with field paths). Explicit caps: ticket title ≤ 140, description ≤ 5000, comment ≤ 2000, asset fields bounded, pagination `pageSize ≤ 100`, search length capped. JSON bodies are capped at **32 KB** (checked against both declared `Content-Length` and actual UTF-8 byte length) → `413 PAYLOAD_TOO_LARGE`; wrong content type → `415`.
- All database access uses Drizzle query builder/parameterized statements. No user-supplied value is interpolated into SQL. Search uses Drizzle `ilike` with `%`, `_` and `\` escaped before pattern construction — covered by a test that searches `100%`, `_`, and a SQL-injection string, confirming literal matching and an intact table.
- UUID path parameters are validated with a strict regex; malformed IDs return `404`.
- No `dangerouslySetInnerHTML`, no `eval`, no dynamic HTML rendering of user content; React escapes all rendered text.
- No outbound HTTP requests are made from user-controlled input (no SSRF sinks). OTP email goes only to the address in the validated request and only for active users.
- Error responses use a fixed shape; unexpected exceptions log server-side and return a generic `500 INTERNAL_ERROR` with no stack trace.

### 5.2 Attachments — upload

- **Allowlist:** `application/pdf`, `image/png`, `image/jpeg`, `image/gif`, `image/webp`, `text/plain`, `text/csv`. Everything else (including `image/svg+xml`, `text/html`, `application/xml`) → `415 UNSUPPORTED_TYPE`.
- **Size:** max **5 MB** (`413 ATTACHMENT_TOO_LARGE`); empty file → `422 EMPTY_FILE`; multipart overhead is bounded before parsing.
- **Content sniffing:** magic bytes must match the declared type (`415 CONTENT_MISMATCH` for PNG-as-PDF, text-as-PNG, etc.); text files reject NUL bytes, invalid UTF-8 and leading markup (`<`) to block HTML/SVG/XML disguise. Tested with HTML, XML, SVG-as-text, NUL bytes, invalid UTF-8 and mismatched binaries — all rejected with zero files or DB rows written.
- **Storage keys:** random 32-hex + extension derived from the validated MIME type (never from the uploaded filename). Filenames are sanitized to ASCII-safe basenames (`..\..\..\evil report.txt` → `evil report.txt`, `../../etc/passwd.txt` → `passwd.txt`), written with `flag: "wx"` and mode `0600`.
- **Path traversal:** resolved storage paths are confined to `STORAGE_DIR` and must match the allowlisted storage-key pattern. Tests confirm no file is written outside the upload directory and that tampered DB keys (`../../package.json`, arbitrary keys) yield `404`. Live probe of `/api/attachments/..%2F..%2Fpackage.json/download` → `404`.
- Files and DB rows are cleaned up if the DB insert fails; deleting a ticket removes its stored files (verified by test).

### 5.3 Attachments — download

- `GET /api/attachments/:id/download` requires authentication and applies `canViewTicket`; unauthorized requesters receive the same `404` as a missing attachment. A DB row whose MIME is outside the allowlist or whose storage key is invalid resolves to `404`.
- **Live headers captured 2026-12-21** (authenticated admin download of a requester's `.txt` attachment):

```http
HTTP/1.1 200 OK
X-Content-Type-Options: nosniff
X-Frame-Options: DENY
Referrer-Policy: strict-origin-when-cross-origin
Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()
Cross-Origin-Opener-Policy: same-origin
X-DNS-Prefetch-Control: off
Content-Security-Policy: default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'
Cache-Control: no-store
content-disposition: attachment; filename="door-sensor-log.txt"; filename*=UTF-8''door-sensor-log.txt
content-type: text/plain
cross-origin-resource-policy: same-origin
```

- Files are **always** served as attachments (never inline), with `nosniff`, a `default-src 'none'` CSP and `no-store`, so even a hypothetical HTML/SVG file could not execute in the app origin. The route handler additionally sets `Content-Security-Policy: default-src 'none'; sandbox`, `Cache-Control: private, no-store` and `Cross-Origin-Resource-Policy: same-origin`; in the deployed stack Next.js applies the `/api/*` config headers shown above (`no-store`, `default-src 'none'`).
- **Live E2E:** browser fetch of the rendered Download link returned `200`, bytes matched the uploaded 141-byte file exactly, and the disposition/filename were confirmed.

---

## 6. CSRF, SSE privacy and browser hardening

### 6.1 Finding OPSD-01 — CSRF origin check failed against the standalone bind host (fixed)

- **Severity:** High if left unfixed (it made legitimate same-origin mutations fail with `403 CSRF_BLOCKED` in the production container; it did not enable cross-site requests).
- **Discovery:** live smoke test of the production Compose stack: `POST /api/auth/request-otp` with `Origin: http://localhost:3000` returned `403 CSRF_BLOCKED`, while `Origin: http://0.0.0.0:3000` passed.
- **Root cause:** Next.js standalone reports the internal bind address (`HOSTNAME=0.0.0.0`, `nextUrl.host = 0.0.0.0:3000`) rather than the browser-visible authority; `assertSameOrigin` compared the browser `Origin` host only against `request.nextUrl.host`.
- **Fix:** `assertSameOrigin` (`src/lib/http.ts`) now accepts the host from the `Host` header (and `X-Forwarded-Host` only when `TRUST_PROXY=true`) in addition to `request.nextUrl.host`. Cross-origin requests still fail because a browser cannot forge `Host`.
- **Regression coverage:** integration test `blocks cross-site mutations and accepts same-origin or header-less clients` includes a `Host: public.example:8080` + matching `Origin` acceptance case and seven rejection vectors (foreign origin, wrong port, suffix-spoofed host `localhost:3000.evil.example`, `null`, `javascript:` URI, `Sec-Fetch-Site: cross-site`, `Sec-Fetch-Site: same-site`).
- **Re-verification:** rebuilt image; live `POST /api/auth/request-otp` with `Origin: http://localhost:3000` → `200`; evil origin → `403`; full browser E2E passed end-to-end against the rebuilt container.

### 6.2 CSRF guard behaviour

- Applied to every cookie-authenticated mutation (`request-otp`, `verify-otp`, `logout`, tickets/assets/comments/status/attachments). Safe methods are skipped.
- Layers: `SameSite=Lax` session cookie (blocks cross-site form posts from carrying the cookie) + `Sec-Fetch-Site` check (allows `same-origin`/`none`, rejects `cross-site`/`same-site`) + `Origin` host comparison (rejects malformed/non-HTTP(S) origins and mismatched hosts). Requests with neither header (non-browser clients such as scripts/curl) are allowed, which is intentional for a JSON API; they still need a valid session cookie and, for browser flows, cannot be triggered cross-origin.
- Integration tests confirm blocked cross-site auth requests produce no email/session side effects and do not revoke an existing session.

### 6.3 Real-time SSE

- `GET /api/events` requires a valid session (`401` otherwise). Requesters are scoped to their own ticket IDs (plus all asset events); admins/technicians receive all.
- Public event payloads contain only `{ type, ticketId, at }` for tickets and `{ type, assetId, at }` for assets. Internal events that carry `ownerId`/content are never serialized to the stream. Integration tests assert exact key sets (`["at","ticketId","type"]`, `["assetId","at","type"]`) and that titles, descriptions, names, codes, requester emails and `ownerId`/`createdById` never appear in stream chunks.
- Response headers: `Content-Type: text/event-stream; charset=utf-8`, `Cache-Control: no-cache, no-transform`, `X-Accel-Buffering: no`; initial `retry: 3000` and `: connected` comment; 15-second heartbeats.
- **Live E2E:** requester created a ticket through the dialog; the admin board — already open in a separate browser context with a marker confirming no reload — displayed the new card in the Open column **101 ms** later (other runs: 81–168 ms), with the live indicator active.

### 6.4 Security headers (live capture, 2026-12-21)

**Page routes** (`GET /login`):

```http
X-Content-Type-Options: nosniff
X-Frame-Options: DENY
Referrer-Policy: strict-origin-when-cross-origin
Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()
Cross-Origin-Opener-Policy: same-origin
X-DNS-Prefetch-Control: off
content-security-policy: default-src 'self'; script-src 'self' 'nonce-<redacted>' 'strict-dynamic'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; media-src 'none'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'
Cache-Control: private, no-cache, no-store, max-age=0, must-revalidate
```

- The page CSP is built per request in middleware with a fresh nonce and `'strict-dynamic'`; `object-src 'none'`, `base-uri 'self'`, `form-action 'self'`, `frame-ancestors 'none'`, `media-src 'none'`. `style-src 'unsafe-inline'` is retained because Next.js/Tailwind inject inline style attributes; script execution remains nonce-gated. `'unsafe-eval'` and `ws:`/`wss:` are added only in non-production development mode.
- **API routes** (`/api/*`): `Content-Security-Policy: default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'` and `Cache-Control: no-store`, plus the global headers above.
- **HSTS** is deliberately not emitted by the app over plain HTTP; the README instructs setting `Strict-Transport-Security` at the TLS-terminating reverse proxy (with `APP_URL=https://…` enforced by preflight outside loopback).

---

## 7. Abuse controls, secrets, privacy, containers

### 7.1 Rate limiting

| Bucket | Limit | Key | Response |
| --- | --- | --- | --- |
| OTP request per email | 5 / 15 min | lowercased email | `429 RATE_LIMITED` + `Retry-After` |
| OTP request per IP | 60 / 15 min | client IP (`X-Forwarded-For` only when `TRUST_PROXY=true`) | `429` |
| OTP verify per IP | 60 / 15 min | client IP | `429` |
| Authenticated mutations | 120 / min | user ID | `429 RATE_LIMITED` + `Retry-After` |
| OTP resend cooldown | 60 s | user | silent; newest code remains valid |
| OTP attempts | 5 | OTP row | row consumed; further attempts fail |

The limiter is an in-memory fixed-window limiter that prunes expired buckets once the map grows beyond 5,000 entries; integration tests cover the per-email OTP limit and the per-user mutation limit (including isolation between users and `Retry-After > 0`). **Operational note:** buckets are per process — a restart clears them, and multi-replica deployments need a shared store (see §8).

### 7.2 Secrets & configuration

- `.env` is gitignored; `.env.example` contains only placeholders and generation instructions.
- `docker-compose.yml` has **no default values** for `POSTGRES_PASSWORD`, `SESSION_SECRET`, or `OTP_HASH_SECRET` — Compose refuses to start if they are unset. Optional non-secret defaults (`POSTGRES_USER`, `POSTGRES_DB`, `APP_URL`, `ORG_NAME`, `MAIL_FROM`, `DEMO_LOGIN_HINTS`, `TRUST_PROXY`) are harmless.
- `scripts/preflight.mjs` runs before migrations on every container start and exits non-zero on: missing/short/placeholder secrets, identical session and OTP secrets, placeholder or <16-char database passwords in production, missing `APP_URL`, non-HTTPS `APP_URL` outside loopback, non-SMTP transport in production, missing `SMTP_HOST`/`STORAGE_DIR`, invalid SMTP port, half-configured SMTP credentials. Messages name variables only — **secret values are never printed**.
- `src/lib/env.ts` applies the same validation at runtime; errors never echo values.
- Production Compose logs show `OpsDeck preflight passed (production).` followed by migration check and `Ready`. When `DEMO_LOGIN_HINTS=true` in production the preflight prints a non-fatal warning to disable it.

### 7.3 Privacy & data minimisation

- All seed, test and demo identities are fictional `@example.com` accounts (`Demo Admin`, `Demo Technician`, `Demo Requester`, `Second Requester`). No real names, emails, companies or personal data exist in code, seeds, configs, tests or documentation.
- No analytics, telemetry, third-party scripts, CDNs or external fonts (Manrope and JetBrains Mono are bundled via `@fontsource-variable`). Next.js telemetry is disabled in the Docker image.
- SSE payloads carry identifiers and timestamps only. Download responses are `no-store`. Logs contain route-level errors without request bodies, codes or cookies.
- Files are stored under random keys; original filenames are shown only to users authorized to view the ticket.

### 7.4 Container & image hardening

- Multi-stage `Dockerfile` (`node:22-alpine`): dependency and build stages discarded; runtime contains the Next.js standalone output, static assets, Drizzle migrations and scripts only.
- Runtime user: **`uid=1001(nextjs) gid=65533(nogroup)`** (verified via `docker compose exec app id`); `/app/data/uploads` owned by `nextjs`.
- `HEALTHCHECK` via `node -e "fetch('http://127.0.0.1:3000/api/health')…"`; app, Postgres and Mailpit all reported **healthy**.
- Compose binds Postgres (`127.0.0.1:5433`) and Mailpit (`127.0.0.1:8025`, `127.0.0.1:1025`) to loopback only; `init: true`; `restart: unless-stopped`; Postgres healthcheck gates app start.
- Image size: **373 MB** (`opsdeck-app:latest`). `.dockerignore` excludes `.env*`, `.git`, `tests`, `docs/screenshots`, `data`, `node_modules`, `.next`, logs.
- Uploads use a named volume (`opsdeck_uploads`) and DB data `opsdeck_db`.

---

## 8. Findings, residual risks & recommendations

| ID | Severity | Status | Description |
| --- | --- | --- | --- |
| OPSD-01 | High (availability of legitimate mutations, found live) | **Fixed & verified** | Standalone bind host in `nextUrl.host` caused same-origin mutations to be rejected as CSRF. Fixed by trusting the `Host` header (and `X-Forwarded-Host` only when `TRUST_PROXY=true`); regression test + rebuilt container + E2E re-run. |
| — | Informational | Accepted | **Dev-only audit advisories:** 4 moderate entries for `esbuild ≤ 0.24.2` pulled transitively by `drizzle-kit → @esbuild-kit/esm-loader`. `drizzle-kit` is a devDependency, not present in the standalone runtime image; the only suggested fix downgrades `drizzle-kit` to 0.18.1 (breaking). Runtime `npm audit --omit=dev` is **0**. The `postcss` override pins 8.5.35 to clear production advisories inherited by Next 15.5.31. |
| — | Informational | Accepted | **In-memory event bus, rate-limit buckets and SSE** mean single-instance operation. Horizontal scaling requires a shared pub/sub and rate-limit store. |
| — | Operational | Documented | **HSTS/TLS** must be configured at the reverse proxy; the app does not terminate TLS, and `APP_URL` must be `https://` outside loopback. Disable `DEMO_LOGIN_HINTS` and Mailpit in real deployments. |
| — | Operational | Documented | **`TRUST_PROXY=true`** must be set only behind a trusted proxy; otherwise clients could spoof `X-Forwarded-For` (rate-limit buckets) or `X-Forwarded-Host` (origin check). Default is `false`. |
| — | Low | Accepted | **Attachments are validated by type, size and content signature but not malware-scanned.** For untrusted uploaders, route uploads through an AV/CDR step or restrict ticket creation to trusted accounts. |
| — | Low | Accepted | **No MFA/SSO** (explicitly out of scope for v1). Email OTP is the sole factor; mailbox compromise equals account compromise. Session lifetime is 7 days with server-side revocation on logout/deactivation. |
| — | Operational | Documented | **Backups** of `opsdeck_db` and `opsdeck_uploads` are the operator's responsibility (commands in README). Backups contain ticket data and must be protected. |

No open high or critical findings remain.

---

## 9. Verification log (final pass, 2026-12-21)

| Check | Result |
| --- | --- |
| `npm run lint` | Clean |
| `npm run typecheck` | Clean |
| `npm test` | **7 files, 73 tests passed** (unit: rbac 14, security 18, format 2; integration: auth 12, tickets 12, assets-attachments 10, hardening-realtime 5) |
| `npm run build` | Production standalone build succeeded |
| `npm audit --omit=dev` | **0 vulnerabilities** |
| `npm audit` (incl. dev) | 4 moderate, dev-only (`drizzle-kit` transitive esbuild) |
| `docker compose up -d --build` | app, db, mailpit all **healthy**; preflight passed; migrations up to date |
| Container user / image | `uid=1001(nextjs)`, `opsdeck-app:latest` 373 MB |
| Live headers | Pages (nonce CSP + global headers), APIs (`default-src 'none'`, `no-store`), download (attachment disposition, nosniff, CSP, no-store, CORP) — captured above |
| Live auth/CSRF | Same-origin OTP request 200; cross-origin mutation 403; unauthenticated APIs/downloads 401; unauthenticated pages redirect to `/login` |
| Browser E2E (headless Chrome, rebuilt image) | All 11 stages passed: OTP login for admin/requester/technician via Mailpit; dashboard/tickets/assets screenshots; **SSE push visible on admin board in 101 ms with no reload**; requester created ticket via dialog, posted a comment, uploaded `door-sensor-log.txt`, downloaded it with byte-for-byte verification; RBAC UI/API probes returned expected 403/404; logout and redirect protection verified; zero unexpected browser errors |
| Final database state | 1 organization, 4 users, 8 assets, 10 tickets (9 seeded + 1 created live during E2E), 10 comments, 1 attachment; all identities fictional |

---

## 10. Conclusion

OpsDeck meets the security baseline for a self-hosted v1: server-side authorization on every route and download, hashed single-use OTP authentication, signed opaque sessions, CSRF defence-in-depth, strict upload validation with safe storage/download semantics, payload-minimised SSE, comprehensive security headers, layered rate limits, fail-fast configuration checks, a non-root container with healthchecks, and a clean production dependency audit. The single high-impact defect found during live verification was fixed, regression-tested and re-verified in the rebuilt container before release.

---

## 11. Hosted demo addendum (2026-12-23)

**Scope:** Opt-in adapters that let the same codebase run as a public, read-only-for-visitors demo at `https://opsdeck-beige.vercel.app` without changing the self-host defaults (SMTP email, local disk uploads, SSE). The self-host defaults and Docker Compose stack are unchanged; §11 describes only the hosted-demo configuration.

### 11.1 What changed

| Change | Behaviour | Self-host impact |
| --- | --- | --- |
| `EMAIL_TRANSPORT=demo` + `DEMO_INBOX_ENABLED=true` | OTP emails for the three seeded `@example.com` accounts (`admin@example.com`, `technician@example.com`, `requester@example.com`) are written to `demo_outbox` instead of SMTP. The login screen's hosted demo inbox panel reads the newest code via `GET /api/demo/inbox?email=…`. | None. `demo` is rejected in production unless `DEMO_INBOX_ENABLED=true`; defaults remain `smtp`. |
| `STORAGE_DRIVER=vercel-blob` | Attachments are written to a private Vercel Blob store under random `32-hex.ext` keys and read/streamed only by the authorized download route. Deletes remove the blob. | None. Default is `fs` under `STORAGE_DIR`. |
| `NEXT_PUBLIC_OPSDECK_POLL_MS=5000` | Client views use a 5-second polling timer instead of opening `EventSource("/api/events")`. `/api/events` remains available for self-hosting. | None. Unset/0 keeps SSE. |
| Migration `drizzle/0001_lush_plazm.sql` | Adds `demo_outbox` (`to_email` lower-case check, index, no user FK). | Auto-applied on boot; empty table harmless. |

### 11.2 Controls and verification

| Area | Status | Evidence |
| --- | --- | --- |
| Demo inbox gating | ✅ Pass | Integration test: disabled by default → `404`; enabled only when `DEMO_INBOX_ENABLED=true`. Runtime env validator rejects `EMAIL_TRANSPORT=demo` without the flag. |
| Demo account scoping | ✅ Pass | Only the three `DEMO_ACCOUNTS` emails are recorded or readable. Integration + live checks: non-demo address (`someone@other-domain.test`) → `404`; another seeded account with no request (`technician@example.com`) → `{code:null}`. Responses are JSON only and `no-store`. |
| Demo inbox input & abuse controls | ✅ Pass | Invalid email → `422`; per-IP limit 120 requests / 15 min with `Retry-After`; `Cache-Control: no-store`, API CSP `default-src 'none'`. |
| Demo outbox retention | ✅ Pass | Rows pruned to the last hour on each write; after live verification all test rows/sessions/OTP rows were cleared. |
| Blob storage privacy | ✅ Pass | `@vercel/blob@3.0.1` private access (`access: "private"`), random keys, no user filenames in storage, overwrite disabled. Download still requires an authenticated, authorized request; live test confirmed anonymous download rejected (`401`/`404`), authorized download matches bytes with `Content-Disposition: attachment`, `nosniff`, sandbox CSP and `no-store`. Ticket deletion removes blobs (post-delete download → `404`). |
| Environment/secrets | ✅ Pass | Separate fresh 48-byte random `SESSION_SECRET` and `OTP_HASH_SECRET` set only in Vercel Production (stored as secrets, never printed). Neon `DATABASE_URL`/`DATABASE_URL_UNPOOLED` and Blob token injected by Vercel integrations. `APP_URL=https://opsdeck-beige.vercel.app`; `TRUST_PROXY=true` behind Vercel's proxy. |
| Live security headers | ✅ Pass | `/api/health` returned CSP (`default-src 'none'`), `X-Content-Type-Options`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy`, COOP, `no-store`, and HSTS (`max-age=63072000; includeSubDomains; preload`) supplied by Vercel. `/login` returned nonce CSP + global headers. |
| Live API E2E | ✅ Pass | Demo-inbox OTP → verify (`HttpOnly; Secure; SameSite=Lax`, host-only cookie) → `/api/auth/me`; 8 seeded assets; ticket create `201`, comment `201`, Blob upload `201`, download `200` with matching bytes and safe headers; anonymous download rejected; delete `204` and attachment download `404`; demo inbox scoping verified. |
| Live browser E2E (headless Chrome) | ✅ Pass | Hosted login page renders demo accounts; click Admin → send code → **Read code from demo inbox** auto-fills the 6-digit code → verify lands on `/dashboard`; `/board` shows 9 seeded tickets. Polling verified: `/api/tickets` calls `1 → 2` over 7.5 s with **0** `/api/events` calls; a requester-created ticket appeared on the admin board via polling in **3747 ms** and disappeared after deletion in **4430 ms**; zero page errors or relevant console errors. |
| Dependency audit | ✅ Pass | `npm audit --omit=dev` → **0 vulnerabilities** after adding `@vercel/blob@3.0.1`. |

**Current automated suite:** 8 files, **77 tests** (unit 35: rbac 14, security 19, format 2; integration 42: auth 12, tickets 12, assets-attachments 10, hardening-realtime 5, demo-inbox 3). `npm run lint`, `npm run typecheck`, `npm test` and `npm run build` were clean on the commit deployed. §1/§9 counts reflect the 2026-12-21 self-host audit snapshot.

### 11.3 Residual risks (hosted demo only)

| Risk | Severity | Mitigation / note |
| --- | --- | --- |
| Public demo inbox allows anyone to request and read OTP codes for the three seeded demo accounts | Accepted (by design) | Only fictional `@example.com` data exists. Demo endpoint is gated by `DEMO_INBOX_ENABLED=true` and refuses other addresses; never enable on a real deployment. |
| Demo outbox stores the OTP email body, including the 6-digit code, in plaintext for up to one hour | Low (demo only) | Codes are single-use, 10-minute TTL and limited to demo accounts; rows are pruned on write and were cleared after verification. Not used for real accounts. |
| Polling is not real-time SSE; updates are delayed up to ~5 s | Accepted | `< 5 s` observed (3.7–4.4 s). SSE remains the default for self-hosting. |
| Rate-limit buckets are in-memory per serverless function instance, so limits are best-effort across instances | Low | Same design limitation documented in §7.1/§8; acceptable for a public demo without sensitive data. Self-host keeps single-process buckets. |
| Vercel rejects request bodies above ~4.5 MB before the app's 5 MB attachment cap | Informational | App still enforces 5 MB; hosted demo effective max is Vercel's platform limit. |
| Free-tier Neon/Blob quotas, cold starts and provider retention apply; no automated cleanup cron | Operational | Data is seeded demo data; `demo_outbox` prunes on write; manual reset/cleanup commands are in the deployment notes. |
| Vercel production domain is `opsdeck-beige.vercel.app`; preview deployments use separate URLs and only Production has the app env/secrets | Informational | Verified on the production alias; previews do not receive production-only secrets. |

No open high or critical findings were identified for the hosted demo. The demo deliberately trades OTP confidentiality for the three fictional demo accounts to make the passwordless flow usable without an email provider; all real-deployment defaults remain SMTP, filesystem storage and SSE.
