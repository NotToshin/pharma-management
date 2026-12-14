# AK Pharma — Performance Audit Report

**Date:** 12 December 2026
**Branch:** `feat/auth-security-hardening` (uncommitted; no code, schema, or production data changed by this audit)
**Scope:** module page loads and the main create flows, measured against **production builds** of the Next.js frontend and Express API on the **development** MongoDB.

> All numbers below are from the raw files in [`perf-audit/results/`](../perf-audit/results/). The complete per-page tables, per-API timings, query counts, index plans and create-flow breakdowns are in [`summary.md`](../perf-audit/results/summary.md), `pages.json`, `api.json`, `creation.json`, `db.json`, `explain.json` and `bundle.json`.

---

## 1. Executive summary

Ranked by user impact:

1. **Database round-trip latency dominates every request.** The dev API talks to a remote MongoDB: the measured average Prisma query costs **90 ms** (201 queries across 31 endpoints), and every authenticated endpoint pays **at least 2 auth queries** before its own work. `GET /api/health` (no DB) answers in **3 ms**; `GET /api/auth/me` answers in **261 ms** and spends **258 ms in 3 queries**. Every page load makes 3–9 API calls, so this repeats several times per screen.
2. **Pages make too many, partly duplicated API calls.** Modules issue 3–9 API calls; duplicates include `/api/clients` **×6** on Pharmacy Clients, `/api/territories` **×3** and `/api/doctors` **×3** on Doctors, `/api/account-ledger/*` **×2 each** on Bank Ledger, `/api/staff` and `/api/salary` **×2**. The app shell adds `/auth/me` **plus** `/clients?limit=1` on every full navigation.
3. **`GET /api/rbac/roles` takes 5.07 s.** `syncModuleCatalog()` runs on every RBAC page load and performs **21 sequential `rolePermission.updateMany` writes (3.66 s) plus 12 `findMany` reads (0.71 s)** — 39 queries in total. The RBAC page is the slowest module (**6.35 s** median ready).
4. **Audit-log writing is O(number of audit rows) per mutation.** Each write reads the latest row, then **scans the entire `AuditLog` collection for `auditRef`** before inserting. Creation flows take **0.81–1.52 s**, of which **340–630 ms is audit overhead**. It grows linearly with the statutory trail.
5. **Heavy JS is shipped to pages that only use it for export/charts.** `xlsx` is imported by **17 pages**, `recharts` by 5. Measured JS transfer per route is **251–874 KB** (Profit & Loss 874 KB, Staff 819 KB, Doctors 776 KB, Orders 657 KB). The first cold Dashboard load needs **10.6 s** to settle and LCP **5.1 s**.

Scale risk that did not show at current data volume: **many list queries run `COLLSCAN` + in-memory `SORT`** (Order, Client, Doctor, Staff, Territory, Salary, TerritoryTarget) and searches use unanchored case-insensitive regex. With production volumes these will dominate.

**Three slowest modules (warm median ready):** `/settings/rbac` 6.35 s, `/finance/bank-ledger` 4.81 s, `/dashboard` 4.57 s.
**Three slowest measured create flows:** staff 1.52 s, salary 1.09 s, pharmacy client 0.91 s.
**Single highest-impact fix:** collapse AuthGuard’s per-request session + user queries into one joined read and delete the duplicate session read in `/auth/me` — it removes one ~90–160 ms round trip from **every** API call on **every** page (and the RBAC batching below is the largest single-page win).

---

## 2. Methodology and environment

### Build and runtime
- Frontend: `next build` + `next start` (`127.0.0.1:3010`), production mode, `NEXT_PUBLIC_API_URL` pointed at the audit API.
- Backend: `npm run build` (`tsc`) + `node dist` equivalent inside an instrumented harness (`127.0.0.1:5001`), `NODE_ENV=production`, always warm (no serverless cold start observed).
- Database: development MongoDB configured in `backend/.env`; classified as development-like by the audit guard before profiling. **No connection strings or secrets are printed here.**
- Auth: a temporary super-admin audit session (unique `perf-audit-*@example.test`) created directly against the dev DB; a 2-hour access-token TTL was used for measurement only so the browser audit would not expire mid-run. Session cookies were injected with CDP.

### Browser and network
- Headless Google Chrome (`--headless=new`), 1440×900, same machine as API and frontend.
- No CPU/network throttling; localhost traffic (so TTFB/FCP are optimistic).
- Custom CDP harness (`perf-audit/page-audit.mjs`, `bundle-audit.mjs`): `Page.navigate`, Network domain for request/response/bytes, `PerformanceObserver` for LCP/CLS, `performance.getEntriesByType()` for TTFB/FCP.
- 5 runs per route: **run 1 = cold** (browser HTTP cache cleared), runs 2–5 = warm. Median/p95 are over the 4 warm runs. 20 routes × 5 runs.
- “Ready” = page load event + API network idle (500 ms quiet) + main content no longer skeleton-only. It is a data-settled proxy, not Lighthouse TTI.
- API timings: 5 sequential requests per endpoint, median/p95, decoded payload size, and Prisma query counts from a proxied Prisma client inside the audit server.
- CSP was bypassed in the browser (`Page.setBypassCSP`) because the measured build points at `:5001`, which the app’s CSP allow-list does not include. This affects network policy, not JS execution or API latency.
- The PWA service worker was bypassed for the bundle pass (`Network.setBypassServiceWorker`), otherwise cached chunks hide transfer sizes.

### Data volume (development DB)

| Collection | Rows | Collection | Rows |
|---|---|---|---|
| SystemUser | 3 | Client | 1 |
| SystemRole / RolePermission | 2 / 42 | Doctor | 2 |
| Staff | 3 | Order | 9 |
| InventoryBatch / ProductBatch | 3 / 3 | PurchaseOrder | 5 |
| FinancialAccount | 5 | JournalTransaction | 23 |
| DeliveryCollection | 13 | ExpenseVoucher | 1 |
| Salary | 8 | AuditLog | 230 |
| Territory | 45 | | |

MongoDB: 27 collections, 0.46 MB data, 3.30 MB indexes. **This is a development dataset.** Timings are realistic for the remote-DB round trip, but index and payload problems will be worse with production volume; Vercel/Atlas regions and cold starts may change absolute numbers substantially.

### Test data
Five create flows were executed and deleted (client, doctor, territory, staff, salary); business counts before/after match (client 1, doctor 2, territory 45, staff 3, salary 8). Cleanup returned 200 for all five. **10 audit rows remain** (append-only hash chain; deleting them would break the chain) with actor `Perf Audit Operator` / `perf-audit-*@example.test`. Temporary audit users and sessions were removed (users back to 3, sessions to 2). No production data was touched, no migration or `db push` was run.

---

## 3. Module results

Warm median of 4 runs; cold = first run with cache cleared. “API” excludes CORS preflights; “Pre” is preflights observed; “JS” is gzip transfer measured with cache and service worker bypassed; “API KB” is the decoded API payload sum of the warm run.

| Route | Ready ms | p95 | Cold ready | TTFB | FCP | LCP | API | Pre | JS KB | API KB | Slowest API | Rating |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| /dashboard | 4572 | 6478 | 10595 | 32 | 564 | 2880 | 3 | 3 | 384 | 3 | dashboard/telemetry 1621 ms | slow |
| /analytics/targets | 4012 | 8279 | 5400 | 50 | 688 | 2204 | 4 | 4 | 405 | 12 | targets 1036 ms | slow |
| /analytics/territories | 3260 | 3439 | 3199 | 36 | 324 | 1240 | 3 | 0 | 251 | 3 | territory-analytics 934 ms | slow |
| /doctors/database | 4272 | 5019 | 4632 | 44 | 324 | 1552 | 9 | 2 | 776 | 9 | territories 1131 ms | slow |
| /field-force/visit-logs | 3772 | 6267 | 3207 | 53 | 824 | 2016 | 7 | 7 | 521 | 7 | doctors 1097 ms | slow |
| /inventory/ledger | 3598 | 4332 | 4692 | 47 | 504 | 1904 | 4 | 0 | 435 | 4 | inventory/stats 1272 ms | slow |
| /inventory/adjustments | 3033 | 3427 | 3656 | 17 | 320 | 1332 | 5 | 0 | 428 | 5 | clients 717 ms | slow |
| /logistics/orders | 4101 | 5345 | 2911 | 36 | 356 | 1440 | 8 | 2 | 657 | 16 | staff/options 1578 ms | slow |
| /sales/clients | 4110 | 5670 | 5229 | 13 | 156 | 1176 | 9 | 2 | 525 | 9 | clients 1257 ms | slow |
| /finance/overview | 2990 | 3149 | 3173 | 15 | 224 | 1288 | 4 | 0 | 542 | 4 | finance-overview 882 ms | acceptable |
| /finance/profit-loss | 3376 | 5503 | 7163 | 30 | 324 | 2556 | 3 | 3 | 874 | 7 | profit-loss 911 ms | slow |
| /finance/bank-ledger | 4811 | 5794 | 4867 | 15 | 320 | 1708 | 8 | 3 | 599 | 7 | transactions 1423 ms | slow |
| /finance/collections | 2963 | 3200 | 4271 | 22 | 300 | 1196 | 7 | 0 | 459 | 9 | staff/options 673 ms | acceptable |
| /finance/supplier-payments | 3122 | 4707 | 3273 | 30 | 264 | 1084 | 5 | 0 | 283 | 5 | settlements/open-bills 1316 ms | slow |
| /procurement/orders | 3150 | 3663 | 3045 | 16 | 240 | 1408 | 8 | 0 | 447 | 9 | accounts/options 772 ms | slow |
| /finance/payments | 2842 | 3231 | 2953 | 13 | 204 | 1268 | 5 | 0 | 461 | 5 | payments/metrics 728 ms | acceptable |
| /hr/staff-directory | 2484 | 2630 | 2707 | 13 | 152 | 1008 | 5 | 0 | 819 | 5 | staff 398 ms | acceptable |
| /hr/salary | 2469 | 2762 | 2659 | 12 | 144 | 928 | 6 | 0 | 435 | 7 | salary 595 ms | acceptable |
| /settings/rbac | 6350 | 6436 | 6350 | 13 | 160 | 888 | 6 | 6 | 436 | 47 | rbac/roles 5062 ms | critical |
| /settings/audit-logs | 3771 | 3852 | 3560 | 11 | 164 | 900 | 4 | 0 | 432 | 4 | audit-logs/stats 1718 ms | slow |

Ratings: good < 1.5 s, acceptable < 3 s, slow < 5 s, critical ≥ 5 s (data-settled time).

### Repeated / duplicate calls (warm average)

- `/sales/clients`: `GET /api/clients` **×6**, plus staff options and aggregates.
- `/doctors/database`: `GET /api/territories` **×3**, `GET /api/doctors` **×3**.
- `/finance/bank-ledger`: accounts **×2**, transactions **×2**, metrics **×2**.
- `/field-force/visit-logs`: visit logs **×2**; `/hr/staff-directory`: staff **×2**; `/hr/salary`: salary **×2**; `/finance/overview`: metrics **×2**.

Every full navigation also loads the shell, which calls `GET /api/auth/me` **and** `GET /api/clients?limit=1` (sidebar badge). This audit used full page loads; in-app client-side navigation keeps the shell mounted and avoids repeating those two calls, so real SPA navigation is faster than the table by roughly one auth + one client request (~0.5 s at this DB latency).

---

## 4. Root-cause analysis

### 4.1 API / backend

**a) RBAC role listing does per-row writes on every read.** `GET /api/rbac/roles` → `rbacService.getRoles()` calls `syncModuleCatalog()` (`backend/src/services/rbacService.ts:210`), which loops and calls `rolePermission.updateMany` per catalog row (`rbacService.ts:129`, loop 107–173). Measured: **39 queries, 4.98 s DB time**, of which **21 updates = 3.66 s** and **12 reads = 0.71 s**. Endpoint 5.07 s; RBAC page 6.35 s.

**b) Audit writes scan the whole audit trail.** `recordAuditEvent` (`backend/src/services/auditLogService.ts:461`) does `findFirst` latest (`:463`) then `auditLog.findMany({ select: { auditRef: true } })` over the **entire collection** (`:469`) to compute the next sequence, then creates (`:536`). Measured per create: client audit 342 ms, staff 628 ms, salary 455 ms. Audit rows grow forever (statutory), so this is O(n) on every mutation.

**c) Multiple sequential queries per request, no batching.**
- AuthGuard: session read + user read (`backend/src/middlewares/authGuard.ts:170,181`) = 2 round trips; `/auth/me` then reads the same session again (`authService.ts:152`), 3 total.
- Creation flows: 7–10 queries each (auth 2, validation lookups 1–3, write 1, audit 3, extras).
- Settlement open-bills loads **all clients or all wholesalers** (`settlementService.ts:290,301`) plus all bills (`:277`) into memory; supplier-payments page slowest API 1.32 s.

**d) Unbounded lists.** `orderService.getAllOrders` treats missing/`all`/`-1` limit as “return every row” (`orderService.ts:90`). `inventoryService.getAllBatches` fetches **all batches**, then filters, sorts and paginates **in memory** (`inventoryService.ts:141,162,222`). `app/finance/overview/page.tsx:187,199` calls `/orders` and `/inventory` without a limit, so the dashboard pulls whole collections and aggregates client-side.

**e) No response compression or cache policy.** `express.json`/`cors`/`helmet` are configured (`app.ts:69-73`) but no `compression`; `GET /api/orders?limit=25` returns `Content-Length: 6391` with **no `Content-Encoding`** even when the client sends `Accept-Encoding: gzip, br`. Data endpoints also have no `Cache-Control`; only static Next assets do (`public, max-age=31536000, immutable`, gzip).

**f) Large payloads on some lists.** `/api/audit-logs?limit=25` = **73.5 KB** decoded (actor avatar resolution in `auditLogService.ts:143`); `/api/account-ledger/transactions` 18.8 KB; `/api/rbac/roles` 30 KB.

### 4.2 Database

- **Round-trip latency:** 201 measured queries / 18.1 s total DB time → **90.2 ms per query**; individual reads 47–182 ms. This points to a remote MongoDB (Atlas region distance) rather than host-local. It multiplies every N+1 and every extra auth query.
- **Query plans (development data, `explain.json`):**

| Query | Plan | Index used |
|---|---|---|
| Order sort createdAt | **COLLSCAN + SORT** | none |
| Order status + createdAt | **COLLSCAN + SORT** | none |
| Client regex name | **COLLSCAN** | none |
| Client sort createdAt | **COLLSCAN + SORT** | none |
| Doctor regex name | **COLLSCAN** | none |
| Staff sort createdAt | **COLLSCAN + SORT** | none |
| Territory sort name | **COLLSCAN + SORT** | none |
| Salary payPeriod | **COLLSCAN** | compound `[staffId,payPeriod]` unusable for payPeriod alone |
| Salary sort effectiveDate | **COLLSCAN + SORT** | none |
| PurchaseOrder status + createdAt | IXSCAN `status` + **in-memory SORT** | status only |
| ExpenseVoucher status + createdAt | IXSCAN `status` + **in-memory SORT** | status only |
| AuditLog timestamp | IXSCAN `timestamp` | ✅ |
| DeliveryCollection status + createdAt | IXSCAN compound | ✅ |
| TerritoryTarget mioName | **COLLSCAN** | none |

- Index inventory is in `db.json`; notable gaps: `Order.createdAt/assignedMio/status`, `Client.createdAt/assignedMio/status`, `Doctor.createdAt/assignedMio`, `Staff.createdAt/department/roleId`, `Territory.name/division`, `Salary.payPeriod/effectiveDate`, `TerritoryTarget.mioName`, compound `PurchaseOrder(status,createdAt)`, `ExpenseVoucher(status,createdAt)`.
- Search uses `contains` + `mode: "insensitive"` everywhere (e.g., orders, clients, doctors, audit). Unanchored regex cannot use a normal index; every keystroke search scans the collection.

### 4.3 Authentication / session overhead

- Every authenticated request: `Session.findUnique` + `SystemUser.findUnique` (with role + permissions). Measured **~210 ms** (session 50–57 ms, user 150–182 ms).
- `/api/auth/me`: **3 queries / 258 ms DB / 261 ms total**; the third query is a duplicate session read in `authService.me` (`authService.ts:152`).
- `/api/health` (no auth/DB): **3 ms**. So >98% of a minimal authenticated response is DB round-trip.
- Once permissions are loaded, `requirePermission` and MIO scope resolution are in-memory and effectively free.
- Every full page navigation repeats `/auth/me`; with 3–9 page APIs, auth is 2 of 15–59 Prisma calls per page but is on the critical path of each request.

### 4.4 Frontend

- **Duplicate fetches:** effect dependency chains refetch the same endpoint (`app/sales/clients/page.tsx:306-373` fetches `/clients` six times per warm page; doctors runs its support-data effect repeatedly → `territories` ×3, `doctors` ×3; bank ledger doubles accounts/transactions/metrics).
- **Shell work on every navigation:** `app-shell` calls `/auth/me` on boot and the sidebar fetches `/clients?limit=1` (`components/app-sidebar.tsx:280`).
- **Heavy, eagerly imported libraries:** `xlsx` imported by **17 pages** (e.g., doctors, staff, salary, bank ledger, orders, profit & loss) and `recharts` by 5 (dashboard, targets, territories, finance overview, profit & loss). Bundle transfer: Profit & Loss **874 KB**, Staff **819 KB**, Doctors **776 KB**, Orders **657 KB**, Bank Ledger 599 KB, Dashboard 384 KB (charts). Only Dashboard/Targets/Territories/Finance need charts on first paint; spreadsheets are needed only when the operator clicks Export.
- **LCP:** 0.9–2.9 s warm; Dashboard 2.88 s, Profit & Loss 2.56 s. TTFB is 11–53 ms, so LCP is client render/data, not server HTML.
- **Images:** Cloudinary URLs are stored and rendered untransformed (`components/ui/person-avatar.tsx:37` passes `src` straight to `AvatarImage`); the uploader accepts images up to 5 MB, so a 32 px avatar can download a multi-hundred-KB original. No `w_/h_/q_auto,f_auto` transformation is applied.
- **Client-side work over full lists:** finance overview aggregates `/orders`, `/payments`, `/expense-vouchers`, `/inventory` in the browser; inventory filtering/sorting/pagination happens on the server but **in memory after loading every batch**.
- **CORS preflights:** the frontend (`:3010`) and API (`:5001`) are cross-origin, so JSON GETs trigger `OPTIONS` (server answers in 3 ms, but each preflight is an extra network round trip). 0–7 preflights per page were observed (Chrome caches them for ~5 min). Production same-origin proxying removes this entirely.

### 4.5 Deployment / network

- Frontend, API and database are on different network paths: local browser → local Next → local Express → remote MongoDB. The 90 ms/query is the dominant cost and is consistent with a cross-region Atlas cluster.
- The API is designed for Vercel serverless (`backend/api/index.ts`, `vercel.json`), so cold starts and per-instance Prisma pools apply in production; this audit ran one warm local process and **cannot measure cold starts**.
- No API compression and no cache headers mean every byte and every round trip is paid on every navigation.
- Static Next chunks are correctly compressed and immutably cached; the problem is the size and duplication of what is shipped, not how it is served.

---

## 5. Recommendations

### Quick wins (days, low risk)

| # | Change | Expected impact | Effort | Risk | Verification |
|---|---|---|---|---|---|
| 1 | Batch `syncModuleCatalog`: read all `RolePermission` once, compute needed `overviewGrants`, update only changed rows, skip the write loop when nothing changed | `/rbac/roles` 5.07 s → ~0.3 s; RBAC page 6.35 s → ~1.5 s | S | Low | endpoint query count from 39 → <8; `test:auth` RBAC tests |
| 2 | Collapse AuthGuard session+user into one nested query (`session.findUnique({ include: { user: { include: { role: { include: { permissions: true } } } } } })`); remove the duplicate session read in `authService.me` | −90–160 ms on **every** authenticated request; `/auth/me` 261 → ~170 ms | S | Low | Prisma query count 3→1 for `/me`, 2→1 for other routes; `test:auth` |
| 3 | Remove duplicate page fetches and stabilize effect dependencies (clients 6→1, territories/doctors 3→1, bank ledger 2→1, staff/salary 2→1) | 0.3–1.5 s per affected page | M | Low | repeat page audit: API count per route |
| 4 | Bound list calls: explicit `limit` in finance overview, cap server default for `/orders`/`/inventory` (e.g., 200) | Protects payload/CPU as data grows; removes full-collection fetches | S/M | Medium (behaviour change for `limit=all`) | API payload sizes; tests |
| 5 | Add `compression` middleware to Express | 60–80% smaller JSON (audit 73.5 KB, orders 6.4 KB) | S | Low | `Content-Encoding` header; curl sizes |
| 6 | Index the measured COLLSCAN/SORT paths (additive indexes, `db push` after backup): Order(createdAt,status,assignedMio), Client(createdAt,assignedMio,status), Doctor(createdAt,assignedMio), Staff(createdAt,department,roleId), Territory(name), Salary(payPeriod,effectiveDate), TerritoryTarget(mioName), PurchaseOrder(status,createdAt), ExpenseVoucher(status,createdAt) | Turns scans/sorts into IXSCAN at scale; no effect on today's 1–45-row collections | S | Low (write cost) | `explain()` shows IXSCAN; `db.json` index list |

### Medium fixes (weeks)

| # | Change | Expected impact | Effort | Risk | Verification |
|---|---|---|---|---|---|
| 7 | Replace audit `auditRef` scan with an atomic sequence (dedicated counter document or `AuditCounter` model) or `findFirst`-only if refs are not required to be dense | −100–250 ms per mutation; O(1) instead of O(n) | M | Medium (statutory ref uniqueness) | create-flow timings; audit chain `verify-chain` |
| 8 | Dynamic-import `xlsx` in export handlers and lazy-load `recharts` per chart (`next/dynamic`); keep only Dashboard’s above-the-fold charts eager | −300–450 KB JS on 17 pages; LCP improvement 0.3–1 s | M | Low | bundle transfer per route |
| 9 | Server-side pagination/aggregation for inventory (DB filter/sort/skip/take) and settlement open-bills (query only the selected party + paginated bills) | Removes full-collection loads; supplier-payments 1.32 s API → ~0.3 s at scale | M | Medium | query count/payload; service tests |
| 10 | Serve Cloudinary avatars with transformations (`w_64,h_64,c_fill,q_auto,f_auto`) and validate/allowlist transformed URLs | 100–500 KB saved per avatar-heavy page; faster LCP | S/M | Low | network waterfall; image bytes |
| 11 | Cache immutable reference data (territories, roles, options) with a short private TTL/ETag on the API or a client cache with revalidation | Cuts repeated options calls on navigation | M | Low | 304s/`Cache-Control`; repeat page audit |

### Larger architectural changes (quarters)

| # | Change | Expected impact | Effort | Risk | Verification |
|---|---|---|---|---|---|
| 12 | Co-locate API and MongoDB (same region) and use a pooled/serverless-safe Prisma strategy | 90 ms/query → single-digit ms; **largest global win** (most endpoints are DB-bound) | L | Medium (infra) | API p50/p95 per region; query timing logs |
| 13 | Serve API same-origin behind the Next host (`/api` rewrite/proxy), removing CORS preflights and third-party cookie issues | Removes 1 extra request per API call on first interaction; improves reliability | M | Low/Medium | preflight count 0; auth flows |
| 14 | Precomputed/materialised dashboard and finance-overview aggregates; move the client-side finance calculations into the API | Dashboard 4.6 s → target < 1.5 s; removes 4 cross-module list calls | L | Medium | page ready/LCP; payload sizes |
| 15 | Query-shape review across services (`select` instead of full records; batch relation loads) | Lower memory/CPU/payload at scale | M/L | Low | Prisma query counts and payload bytes |

---

## 6. Proposed implementation order (safe alongside the auth rollout)

1. **Before the auth release** (no schema/data impact): RBAC batching (#1), auth query join (#2), duplicate-fetch cleanup (#3), explicit limits (#4), API compression (#5), Cloudinary transform (#10).
2. **With the auth release window**: additive indexes (#6) via the existing schema/`db push` process — after the verified backup and dry-run already required by `docs/AUTH_ROLLOUT_CHECKLIST.md`. Index creation is reversible (`dropIndex`) and does not touch documents.
3. **After the auth release is proven**: audit sequence (#7), server-side pagination/aggregation (#9), reference-data caching (#11).
4. **Rollout-independent**: bundle splitting (#8) can ship any time; same-origin proxy (#13) and region co-location (#12) are deployment changes to schedule with the platform work.

Ordering rationale: 1–5 and 10 are code-only, testable with the existing stub suites, and do not touch the session/migration work; indexes are additive but should follow the same backup/dry-run gate as the auth schema change; audit refactoring touches a statutory table and should not share a release with the auth migration.

---

## 7. Raw measurements

| File | Contents |
|---|---|
| [`perf-audit/results/summary.md`](../perf-audit/results/summary.md) | Generated tables: module, API, creation, DB counts, indexes, per-route API detail |
| [`perf-audit/results/pages.json`](../perf-audit/results/pages.json) | 20 routes × 5 runs: timings, metrics, every API call, query counts, preflights |
| [`perf-audit/results/api.json`](../perf-audit/results/api.json) | 31 endpoints × 5 runs, payload bytes, Prisma query counts/time, per-model breakdown |
| [`perf-audit/results/creation.json`](../perf-audit/results/creation.json) | Create-flow timings, query counts, per-model breakdown, cleanup status |
| [`perf-audit/results/bundle.json`](../perf-audit/results/bundle.json) | Per-route JS/CSS transfer, script/request counts |
| [`perf-audit/results/db.json`](../perf-audit/results/db.json) | Collection counts, Mongo stats, full index inventory |
| [`perf-audit/results/explain.json`](../perf-audit/results/explain.json) | `explain("queryPlanner")` for 16 list/search patterns |
| [`perf-audit/results/next-build.log`](../perf-audit/results/next-build.log) | Production build output |

Scripts (temporary, not application code): `perf-audit/instrumented-server.cjs` (production build + query-counting Prisma proxy + local management endpoints), `api-measure.mjs`, `page-audit.mjs`, `bundle-audit.mjs`, `creation-audit.mjs`, `explain-audit.cjs`, `db-audit.cjs`, `summarize.mjs`.

### Limitations

- Development data is tiny; module times are dominated by fixed DB round trips and JS, not by row volume. Index/scan findings are proven by query plans and will matter more in production.
- Localhost has no real network latency; TTFB/FCP are optimistic. A remote/Vercel frontend adds RTT per API call, worsening every multi-call page.
- No Lighthouse run and no CPU/network throttling; metrics are custom CDP timings.
- Serverless cold starts, Atlas region distance and production connection pooling were not measured — the local API process was warm.
- Full-page navigations were measured, so shell calls (`/auth/me`, `/clients?limit=1`) appear on every route; real client-side navigation avoids repeating them.
- Create flows that mutate stock/ledger (sales order, purchase order, payment voucher, settlement, stock adjustment) were **not executed** because cleanup cannot be guaranteed without altering stock/receivables/ledger; their cost is inferred from the same auth + audit + write pattern and from static query analysis.
- The browser audit used a CSP bypass because the audit build targets the audit API port; this does not change rendering or API timings.
- 10 audit rows from the test create/delete flows remain by design (append-only chain); they are marked with the audit operator email.

---

## 8. Post-audit remediation (same branch)

Implemented after the measurement pass (no production writes):

- RBAC `GET /api/rbac/roles` is now read-only: the GET no longer runs `syncModuleCatalog` or creates missing system roles. Measured on the verification database: **39 ? 3 Prisma queries**, **5.07 s ? ~1.1 s** (remaining time is the remote-DB round-trip latency; the local <500 ms target is not meaningful against a remote Atlas cluster).
- AuthGuard loads the session with user, territory, role and permissions in one Prisma include; `/auth/me` reuses the guard session and no longer re-reads it. Measured include on real MongoDB: 4 Prisma queries. The login throttle now fails closed in production when `LoginAttempt` is unavailable.
- Real-Mongo session testing exposed and fixed a missing `revokedAt: null` on new Session rows; Prisma/Mongo does not match missing fields with `revokedAt: null`, which previously made CAS rotation/revocation update zero rows.
- Duplicate page fetches removed: client staff/reference loading separated from the client list (6 ? 1 list call), doctor territory/staff fetches separated (territories/doctors triple fetch removed), bank-ledger source-account effect loop removed, visit-log KPI fetch moved from full `?limit=0` logs to `GET /api/visit-logs/stats`, and finance overview uses one Treasury-permissioned metrics request (no `/orders`, `/inventory`, `/payments`, `/expense-vouchers` fallback calls and no 403 toasts for Treasury-only roles).
- `GET /api/finance-overview/metrics` is now the single source for overview + transaction rows; the finance page no longer fetches unbounded `/orders` or `/inventory`.
- Express JSON compression added. `xlsx` is dynamically imported only in export handlers; all Recharts charts are lazy `next/dynamic` client components; small avatars use Cloudinary delivery transformations.
- Deliberately deferred: staff/salary KPI overview still loads the full dataset alongside the paged list; audit hash-chain sequence unchanged; settlement open-bills full scan unchanged.

### Re-run after remediation (production builds, verification copy)

5-run medians (warm): Dashboard 2.68 s (was 4.57), RBAC 3.10 s (was 6.35), Clients 2.02 s (was 4.11), Finance Overview 2.01 s (was 2.99), Profit & Loss 2.26 s (was 3.38), Bank Ledger 2.45 s (was 4.81), Doctors 3.00 s (was 4.27). API counts per page: Doctors 9 ? 5, Clients 9 ? 6 with duplicate `/clients` calls 6 ? 2 (sidebar count + page list; aggregate moved to `/api/clients/stats`), Bank Ledger 8 ? 5, Finance Overview 4 ? 3, Staff 5 with no duplicate (`/api/staff/stats` added and full roster fetched only on export). RBAC Query count: 39 ? 3. Auth include: 4 Prisma queries, duplicate `/me` session read removed. Salary still issues two `/api/salary` calls (full month + paged table); audit chain and settlement open-bills scans are unchanged by design.

Bundle pass (cache/SW bypass, single cold pass) showed the heavy Excel pages dropping: Doctors 776 ? 384 KB, Staff 819 ? 466 KB, Profit & Loss 874 ? 307 KB, Clients 525 ? 382 KB. Some routes increased in the single cold pass (Targets 405 ? 594 KB, RBAC 436 ? 543 KB) because the measured window includes lazily loaded chart chunks and shared-chunk fetch order; per-library imports were removed from the route modules, but a multi-run bundle comparison is still recommended before claiming byte-level budgets for every route.

### Deferred statutory-risk change: audit sequence

`auditLogService.recordAuditEvent` currently reads every `auditRef` to compute the next sequence. This release intentionally does not change the statutory hash-chain code. Next release design (to review before implementation):

1. Add an `AuditSequence` collection keyed by year; atomically increment it with `findOneAndUpdate({ _id: "AUD-YYYY" }, { $inc: { seq: 1 } }, { upsert: true })`.
2. Bootstrap each year's counter once from the current maximum `auditRef` under the same write lock/dry-run; fail if the counter is below an existing sequence.
3. Allocate the sequence before the audit insert; write the audit row and the hash-chain link as today. A failed insert may burn a sequence (gap) but must never duplicate one; document gaps as acceptable or reconcile via a maintenance script.
4. Keep a verification script that recomputes the chain; benchmark before/after; no production apply without backup and dry-run.
