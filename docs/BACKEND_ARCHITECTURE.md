# Backend Architecture

Express API in `backend/`. System behavior is in [SYSTEM_OVERVIEW.md](./SYSTEM_OVERVIEW.md). Login, tokens, and role checks are in [AUTHENTICATION.md](./AUTHENTICATION.md).

```text
Client → Route → Middleware → Zod → Controller (catchAsync) → Service → Prisma → MongoDB → sendResponse
```

Zod is not on every route, but `authGuard` is. Every router calls `router.use(authGuard)`; `requirePermission(module, action)` is applied to sensitive reads and every mutation. This file says where each layer is applied.

## Layout

`npm run dev` is `tsx watch src/server.ts`. Production is `tsc` then `node dist/server.js`. Dependencies: Express, Prisma, Zod, `jsonwebtoken`, `bcryptjs`, `cookie-parser`, `cors`, `helmet`, `dotenv`. No rate-limiter package (login throttling is in-process), `multer`, or request logger.

```text
backend/src/server.ts          # listen, shutdown, unhandledRejection
backend/src/app.ts             # trust proxy, helmet, CORS, CSRF, route mounts
backend/api/index.ts           # Vercel entry, restores __url
backend/src/config/index.ts    # required env, see SYSTEM_OVERVIEW
backend/src/routes|controllers|services|validations/
backend/src/middlewares/       # authGuard.ts, token.ts, csrfProtection.ts,
                               # loginRateLimit.ts, actorContextMiddleware.ts
backend/src/errors/
backend/src/utils/             # catchAsync, response, validate, prisma, pagination
backend/prisma/schema.prisma
```

`server.ts` handles `EADDRINUSE`, `SIGTERM`, `SIGINT`, and exits if shutdown exceeds 10 seconds. Missing `DATABASE_URL`, `JWT_ACCESS_SECRET`, or `JWT_REFRESH_SECRET` throws before listen. `JWT_SECRET` is no longer required.

Middleware order in `app.ts`: `app.set("trust proxy", config.trust_proxy)`, Helmet, CORS, `express.json()`, `cookieParser`, `csrfProtection`, `actorContextMiddleware`, then the Vercel URL normalizer (`__url`, `x-matched-path`, `x-forwarded-uri`). After routes: `notFoundHandler`, `globalErrorHandler`.

`trust proxy` comes from `TRUST_PROXY` (default `1`, the platform proxy hop). `req.ip` and `req.hostname` are the only sources for the audit IP and the SameSite decision; raw `x-forwarded-for` is never read.

CORS is credential-aware and uses an explicit origin allow-list from `CORS_ORIGINS` (comma-separated). Local development defaults to `http://localhost:3000` and `http://127.0.0.1:3000`; production must name the deployed frontend origin. Requests without an `Origin` header are allowed, and `credentials: true` lets an allowed browser origin send and store the HttpOnly session cookies. `Authorization` is not a CORS-allowed header because the API authenticates from cookies only; `x-csrf-token` is. See [AUTHENTICATION.md](./AUTHENTICATION.md#cookies-and-deployment).

`actorContextMiddleware` fills the audit transport context (IP from `req.ip`, user agent, optional justification note) and never rejects the request. It does not read `x-user-*` headers and does not attach `req.user`; identity comes from `authGuard`.

## Routes

Mounted in `app.ts`. Use the first path. Duplicate mounts keep old clients working. Do not add another alias without a caller.

`GET /api` (including `/api/`) returns a `200` JSON status response through `sendResponse`, with `data.health` pointing to `/api/health`. It confirms the API is running without querying the database. Every other path and method that no route matched reaches the final `notFoundHandler` (`src/errors/notFoundHandler.ts`) mounted in `app.ts` after all routes and before `globalErrorHandler`. It passes an `AppError(404)` to the normal error pipeline, so the response is the standard JSON envelope — never HTML and never a `200`:

```json
{ "success": false, "statusCode": 404, "status": "fail", "message": "Route not found: GET /api/v1" }
```

| Mount | Router |
|---|---|
| `/api/auth` | `authRoutes.ts` |
| `/api/uploads` | `uploadRoutes.ts` |
| `/api/rbac` | `rbacRoutes.ts` |
| `/api/audit-logs` | `auditLogRoutes.ts` |
| `/api/territories` | `territoryRoutes.ts` |
| `/api/zone-allocations` | `zoneAllocationRoutes.ts` |
| `/api/targets` and `/api/territory-targets` | `territoryTargetRoutes.ts` |
| `/api/territory-analytics` and `/api/analytics/territories` | `territoryAnalyticsRoutes.ts` |
| `/api/stock-adjustments` | `stockAdjustmentRoutes.ts` |
| `/api/procurement/orders` and `/api/purchase-orders` | `purchaseOrderRoutes.ts` |
| `/api/wholesalers` | `wholesalerRoutes.ts` |
| `/api/clients` | `clientRoutes.ts` |
| `/api/orders` | `orderRoutes.ts` |
| `/api/treasury` | `treasuryRoutes.ts` |
| `/api/account-ledger` | `accountLedgerRoutes.ts` |
| `/api/inventory` | `inventoryRoutes.ts` |
| `/api/dashboard` | `dashboardRoutes.ts` |
| `/api/finance-overview` | `financeOverviewRoutes.ts` |
| `/api/profit-loss` and `/api/finance/profit-loss` | `profitLossRoutes.ts` |
| `/api/doctors` | `doctorRoutes.ts` |
| `/api/visit-logs` and `/api/doctor-visit-logs` | `doctorVisitLogRoutes.ts` |
| `/api/staff` | `staffRoutes.ts` |
| `/api/roles` | `roleRoutes.ts` (HR `Role`, not `SystemRole`) |
| `/api/salary` | `salaryRoutes.ts` |
| `/api/payments` and `/api/expense-vouchers` | `paymentRoutes.ts` |
| `/api/settlements` | `settlementRoutes.ts` |
| `/api/collections`, `/api/delivery-collections`, `/api/finance/collections` | `collectionRoutes.ts` |

Paths are plural. Create is `POST /`. Update is usually `PUT /:id`. Status-style changes use `PATCH` (`/:id/status`, `/:id/invoice`, `/:id/approve`, `/:id/receive`). Register static paths such as `/bulk-import` before `/:id`. Ids are ObjectId strings.

List queries accept `page`, `limit`, `sortBy`, `sortOrder`, and `searchTerm`. Audit logs, purchase orders, account-ledger transactions, payment vouchers, and the finance overview also accept `search`. Targets (`/api/targets`) additionally accept `search`, `division`, `territory`, `status`, and `fiscalYear` filters; `division`, `status`, and `rate` are derived after enrichment, so they are filtered and sorted on the formatted rows. A blank master division matches the `General Division` label. Missing `limit` (or `all`/`-1`) returns every row for backward compatibility across these endpoints. Filter and sort in the service with an allowlisted `sortBy`. `meta` includes `total` and `totalPage` (audit logs and targets also send `totalPages`).

Target list rows are grouped by normalized MIO + fiscal year: `targets` contains one ledger row per MIO with a nested `quotas` array for territory-level edit/delete actions, and `summary`/charts are per MIO rather than per quota. Orders are resolved through the shared attribution before MIO scoping and filtered by the target fiscal year, so an administrator and the MIO see the same achieved value. A quota's stored `achievedAmount` is an additive offline baseline; live `Delivered & Invoiced` and `Settled` orders are added to it. `GET /api/targets/options` returns `currentFiscalYear` and `fiscalYears` for the selector.

Doctor route shape:

```typescript
router.post("/bulk-import", validateBody(bulkImportDoctorSchema), bulkImportDoctors);
router.post("/", validateBody(createDoctorSchema), createDoctor);
router.put("/:id", validateParams(doctorIdParamSchema), validateBody(updateDoctorSchema), updateDoctor);
```

## Controllers and services

Controllers in `src/controllers/` do not import Prisma and do not use `try/catch`.

```typescript
export const createDoctor = catchAsync(async (req: Request, res: Response) => {
  const newDoctor = await doctorService.createDoctor(req.body);
  sendResponse(res, 201, "Doctor created successfully", newDoctor);
});
```

`catchAsync` (`src/utils/catchAsync.ts`) forwards rejections to `next`. Pass Zod-parsed `req.body`. List handlers `pick()` filter and pagination fields. `201` for creates. `200` for reads, updates, and deletes.

Services in `src/services/` own Prisma, document numbers, transactions, and audit writes. They do not take `req` or `res`. The audit actor comes from `requestContextStorage` (`src/utils/requestContext.ts`). Call `auditLogService` from the service after a mutation the module already audits. Do not add a second logger.

Territory assignments use `src/services/territoryAssignment.ts` to resolve IDs or legacy master names and persist the relation plus canonical label. The contracts and backfill workflow are documented below under Territory assignments.

`prisma.$transaction` is required when one action writes more than one collection: order create, cancel, and stock; purchase-order receipt; collection clearance; expense disbursement and expense edits that revise the posted outflow; ledger transfers; settlements. Pass `tx` into nested writes. Throw inside the callback so the whole action rolls back. Keep full-table attribution scans, audit-chain scans, and per-line stock queries outside long interactive transactions; set `maxWait` / `timeout` only after reducing the transaction's query count.

`src/utils/prisma.ts` reuses one `PrismaClient` outside production. Schema changes: `npx prisma db push` from `backend`, then `npx prisma generate`. MongoDB does not enforce every relation. Services throw `AppError` when a parent row is missing. Models are listed in [SYSTEM_OVERVIEW.md](./SYSTEM_OVERVIEW.md).

## Validation

Schemas are in `src/validations/`. Helpers in `src/utils/validate.ts`: `validate`, `validateBody`, `validateParams`, `validateQuery`. A failure calls `next(error)`. Do not `schema.parse` inside a controller. No Joi or Yup.

Body schemas are nested: `z.object({ body: doctorFormSchema })`. Keep that object aligned with `frontend/lib/validations/doctorValidation.ts`.

- Required strings: `z.string().min(1, "… is required")`.
- Email: `z.string().email("Invalid email format")` on login, doctors, and RBAC provisioning. Other contact fields are plain strings.
- Numbers: `z.coerce.number()`, often `.min(0)` and `.int()`.
- Optional blanks: `z.string().optional().or(z.literal(""))`.
- Closed sets: `z.enum([...])`.
- Passwords: login `min(1)`, provisioning and credential updates `min(12)` (`PASSWORD_MIN_LENGTH`).
- List queries coerce `page` and `limit`. `sortOrder` is `asc` or `desc`.

## Auth on routes

Session, renewal, and permission behavior is in [AUTHENTICATION.md](./AUTHENTICATION.md). Every router calls `router.use(authGuard)`; the only public routes are `POST /api/auth/login`, `POST /api/auth/logout`, `GET /api/health`, and `GET /api`.

| Routes | Guard |
|---|---|
| `/api/rbac/*` | `authGuard` + `requireSuperAdmin` (canonical `SystemRole.code === "SUPER_ADMIN"`) |
| `POST /api/auth/login`, `POST /api/auth/logout` | Public. Login is rate-limited; logout always clears cookies |
| `GET /api/auth/me`, `PATCH /api/auth/profile`, `POST /api/auth/sessions/revoke-all` | `authGuard` |
| `POST /api/uploads/signature` | `authGuard` |
| `/api/audit-logs/*` (including `DELETE /clear-all`) | `authGuard` + `Audit Logs (21 CFR Compliant)` read/create/delete/specialGranted |
| `/api/salary/*` | `authGuard` + `Salary` read/create/edit/delete |
| `/api/payments/*`, `/api/expense-vouchers/*` | `authGuard` + `Payments` read/create/edit/delete; settle/approve/reject and `GET .../settlement-accounts` = `Payments` read + `requireAdministrator`; creator scope; no special grant |
| `/api/procurement/orders/*`, `/api/purchase-orders/*` | `authGuard` + `Wholesale Purchase Orders` for full reads and mutations; approve = specialGranted. Supplier picker: `/options` (id + name). `GET .../inventory-prices` is the only procurement-cost picker (Wholesale Purchase Orders read) |
| `/api/inventory/*` | `authGuard`; full list/stats/movements/detail and mutations need `Stock Inventory`. `GET /api/inventory/options` is the order/adjustment picker (includes `unitPrice` for rate prefilling; no valuation totals) and requires an any-of grant from Sales Orders / Stock Adjustments / Stock Inventory / Wholesale Purchase Orders |
| `/api/stock-adjustments/*` | `authGuard` + `Stock Adjustments`; status change = specialGranted |
| `/api/account-ledger/*` | `authGuard`; full accounts/metrics/detail/transactions and mutations need `Bank Accounts Ledger`. `GET /api/account-ledger/accounts/options` is the minimal picker (no balance/number/institution) and requires an any-of grant from the modules that use an account dropdown; Payments uses its administrator-only settlement picker instead |
| `/api/treasury/*` | `authGuard` + `Bank Accounts Ledger` read/create |
| `/api/settlements/*` | `authGuard` + `Supplier Payments`; reverse = specialGranted |
| `/api/collections/*` (including aliases) | `authGuard`; read/edit/specialGranted on `Delivery Cash Collections` |
| `/api/orders/*` | `authGuard` + `Sales Orders` read/create/edit/delete; MIO row scope |
| `/api/clients/*` | `authGuard`; full list/detail and mutations need `Pharmacy Clients` (MIO scope applies). `GET /api/clients/stats` returns only MIO-scoped KPI aggregates; `GET /api/clients/options` is the minimal picker (no credit/balance) and requires an any-of grant from the sales/collections/treasury modules |
| `/api/doctors/*` | `authGuard` + `Doctors List` read/create/edit/delete; MIO row scope. `GET /api/doctors/options` is the visit-log/MIO-scoped minimal picker (Doctor Visit Logs or Doctors List read) |
| `/api/visit-logs/*`, `/api/doctor-visit-logs/*` | `authGuard` + `Doctor Visit Logs`. `GET .../stats` returns only the KPI counters (no full log payload) |
| `/api/targets/*`, `/api/territory-targets/*` | `authGuard` + `Target Vs Achievement`; MIO row scope |
| `/api/territories/*` | `authGuard`; `GET /api/territories/options` is the minimal picker with an any-of module grant; the full list (usage aggregation) requires Territory Sales Breakdown or Target Vs Achievement read; mutations need the territory create/edit/delete grants |
| `/api/roles/*` (HR job titles) | `authGuard`; list requires `Staff Directory & Roles` read; create/delete need the create/delete grant. Reserved codes rejected |
| `/api/staff/*` | `authGuard`; full directory list/next-id/supervisors and mutations need `Staff Directory & Roles`. `GET /api/staff/stats` returns directory KPI counters; `GET /api/staff/options` is the permission-gated minimal picker and never selects salary/email/contact PII. `GET /api/staff/provisioning-options` returns work email only to RBAC readers (super-admin route). Salary data comes only from `/api/salary` |
| `/api/dashboard/*` | `authGuard` + `Dashboard` read |
| `/api/finance-overview/*` | `authGuard` + `Treasury Overview` read |
| `/api/profit-loss/*` | `authGuard` + `Profit & Loss` read |

Run `npm run test:routes` from `backend` to print the full inventory (currently 218 endpoints: 216 authenticated, 212 permissioned, 2 public, 4 auth-only account/upload routes, 0 unguarded); the command exits non-zero when any non-public route lacks a guard. Express JSON responses are compressed with `compression()` (after `helmet()`, before CORS/routes); auth and CSRF behavior are unchanged.

### Sessions and transparent renewal

`Session` is a first-class collection (`sessionService.ts`). Each login creates one row; `authGuard` resolves it on every request:

1. Verify the access token (signature, issuer, audience).
2. Load the session **with** its user, territory, role, and permissions in one Prisma include (`loadSessionWithUser`) and reject missing/revoked/expired rows or `Restricted` users.
3. If the access token is missing or expired and a valid refresh cookie exists, rotate the refresh token, set fresh cookies on the response, and continue the same request.
4. Attach `req.user`, `req.session`, and the audit actor. `/api/auth/me` reuses `req.session` and performs no extra session query.

Rotation is atomic (`updateMany` with the current hash as a compare-and-set). The previously issued token remains valid for `REFRESH_GRACE_SECONDS` (default 45) so parallel requests do not log the operator out; presenting the previous token in that window issues an access token only, and the winning response owns the new refresh cookie. Older tokens revoke the session. `Session.expiresAt` is login + `SESSION_ABSOLUTE_DAYS` (default 30) and refresh never extends it. Logout and "revoke all" set `revokedAt`; `SystemUser.status === "Restricted"` revokes every session and blocks refresh.

### Data scope

`src/services/dataScopeService.ts` resolves a `DataScope` from `req.user` and is passed from each controller into the service. Administrators (`SUPERADMIN`/`SUPER_ADMIN`, `ADMIN`/`ADMINISTRATOR`) and all non-MIO roles are unrestricted. An MIO (`MIO_FIELD`, `MIO`, or "Medical Information" role name) is limited to rows whose owner equals `SystemUser.name`:

| Resource | Owner column |
|---|---|
| Orders | `assignedMio` |
| Clients | `assignedMio` |
| Targets | `mioName` |
| Doctors | `assignedMio`, with the legacy `territoryAndMio` label as fallback |

- List queries merge the owner filter with the existing search/filter predicates; counts use the same `where`.
- `GET /orders/stats`, `GET /targets` achievement orders, and target options are scoped too. Target achievement resolves an order's MIO through the shared attribution (`assignedMio`, client, zone allocation, or unique territory target owner) before applying the MIO owner filter, so legacy `General MIO`/`Unassigned` orders match the administrator view. Target options return only the MIO's own officer entry, collapse case/whitespace variants, and exclude placeholder owners.
- Detail reads and every mutation assert ownership first and throw `404` for an out-of-scope row.
- Restricted creates and edits overwrite the owner from the scope; client/doctor bulk imports skip rows owned by another officer.
- `npm run doctors:backfill-mio` fills `Doctor.assignedMio` from existing `"<territory> / MIO: <name>"` labels. Run it once after deploying the column.
- `npm run permissions:mio-scope` grants the MIO role `read` on `Doctors List`, `Pharmacy Clients`, `Sales Orders`, and `Target Vs Achievement`, plus `create` on the two sales modules; it never changes `edit`/`delete`. Super admins bypass these checks.

That scope is not a replacement for module permissions: a role still needs the matching `requirePermission` grant on routes that declare one (orders), and the UI still hides pages by matrix.

### Expense creator scope

Expense vouchers use `CreatorScope` from `resolveCreatorScope(req.user)` instead of the MIO `DataScope`. Super administrators and `ADMIN` / `ADMINISTRATOR` roles see every operating expense; **every other role**, including MIO and ordinary operator roles, sees only vouchers whose `preparedBy` equals the authenticated `SystemUser.name` (case/whitespace-insensitive). The scope is applied to list, `GET /api/payments/metrics`, detail, update, and delete; out-of-scope creator reads and mutations return `404`. Creator responses omit `fundingSource`, `sourceDetail`, `financialAccountId`, `paymentMethod`, and `chequeNumber`; their searches, funding-source filter, and funding-source sort ignore those fields, and `fundingSourceBreakdown` metrics are empty.

Voucher creation stamps `preparedBy` from the authenticated actor, ignores client-supplied `status` and account/payment fields, stores the request as `Pending Approval` with placeholder settlement fields, and never posts a ledger entry. Only administrators can call `POST /api/payments/:id/authorize`: the route combines `Payments` read with `requireAdministrator`, and the service repeats the check, so a non-admin receives `403`. The `disburse` action is the Settle flow; it requires a `FinancialAccount`, derives `fundingSource`/`sourceDetail` from that account, records `approvedBy`/`approvedAt` and `disbursedBy`/`disbursedAt`, debits the account, and writes the outflow journal in the same transaction. Administrator `approve` (queue only) and `reject` actions remain available. Creator updates may change request basics only while the row is `Draft`, `Pending Approval`, or `Rejected`; attempts to change status, payment, account, or approval fields return `403`, and editing a rejected or draft request returns it to `Pending Approval`. Creator deletes are limited to those same pending statuses.

The Settle modal loads account choices from `GET /api/payments/settlement-accounts` (alias `/api/expense-vouchers/settlement-accounts`), which requires `Payments` read plus `requireAdministrator`; the shared `/api/account-ledger/accounts/options` picker no longer lists Payments. The Payments `specialGranted` module action is removed from the catalog; approval is role-based. `npm run expenses:backfill-creators` replaces legacy generic owners (`Finance Officer`, `Finance Controller`, `Accounts Officer`) with the creator from the `Expense Voucher Created` audit event; it is dry-run by default and accepts `-- --apply`.

## Response

`sendResponse(res, statusCode, message, data?, meta?)` in `src/utils/response.ts`:

```json
{ "success": true, "statusCode": 200, "message": "Operation successful", "data": {}, "meta": {} }
```

`success` is true only for 200–299. Paginated `meta` from `src/utils/paginationHelper.ts`: `page`, `limit`, `total`, `totalPage`, `hasNextPage`, `hasPrevPage`. Default page size is 10. Default sort is `createdAt` descending. `limit` of 0 means no skip window. `GET /health` does not use `sendResponse`.

## Error handling rules

`globalErrorHandler` (`src/errors/globalErrorHandler.ts`) is mounted last. `catchAsync` and the Zod helpers forward errors to it.

| Piece | Result |
|---|---|
| `AppError` | `status` is `fail` for 4xx and `error` for 5xx. `isOperational` defaults to `true` |
| `handleZodError` | 400, `errors: [{ field, message }]`, message lists `field (message)` |
| `handlePrismaError` | P2002 → 400 duplicate, P2025 → 404, P2003/P2014/P2000/P2023 → 400, connection errors → 500 |
| `notFoundHandler` | 404 `Route not found: <METHOD> <path>` for any unmatched path or method (final catch-all, before `globalErrorHandler`) |

```json
{ "success": false, "statusCode": 400, "status": "fail", "message": "Validation failed: body.email (Invalid email format)", "errors": [{ "field": "body.email", "message": "Invalid email format" }] }
```

`stack` is included only when `NODE_ENV` is `development`. A non-operational 500 outside development says `Something went wrong on the server`. The handler logs non-operational errors and any 5xx. The UI toasts `message` only.

1. Controllers do not catch errors and do not send failure JSON. `sendResponse` is for completed work.
2. Expected failures throw `new AppError("…", status)` from the service.
3. Status: Zod or duplicate unique field `400`, missing record `404`, bad or expired credentials `401` with the same message for unknown email and wrong password, restricted account or denied role `403`, unexpected failure `500`.
4. Do not invent a second error shape (`error`, `msg`, or a bare string).
5. Let Prisma errors reach `handlePrismaError` unless the service replaces one with a clearer `AppError`.
6. Do not put passwords, hashes, JWTs, or connection strings in messages or logs.
7. Do not add a catch-all route that returns `200`. Do not swallow a rejection with an empty `catch`. `unhandledRejection` in `server.ts` shuts the process down.

Unknown-route behavior details:

- The final catch-all is `app.use(notFoundHandler)` in `app.ts`, placed after `GET /`, `GET /api`, and `GET /api/health`, and immediately before `globalErrorHandler`. It handles every method (GET, POST, PUT, PATCH, DELETE, HEAD, …) and every path, API or not.
- It throws `AppError("Route not found: <METHOD> <originalUrl>", 404)`. `statusCode` is `404`, `status` is `fail`, and the body is JSON. The query string is preserved.
- A path that matches a mounted router but no route inside it runs that router's middleware first. A guarded router therefore returns `401`/`403` for an unauthenticated or unauthorized caller instead of `404` (for example `GET /api/audit-logs/not-a-route`).
- A malformed JSON body is rejected by `express.json()` with `400` before routing; that is a client body error, not a missing route.
- `OPTIONS` is answered by the CORS preflight middleware (`204`), which is standard and required for cross-origin writes.
- Production responses never include `stack` (the global handler only adds it when `NODE_ENV` is `development`).
- Route/error handling belongs in `app.ts`; `server.ts` only starts and stops the HTTP listener.

Auth failures use `AppError`: `401` for unknown email, wrong password, missing/invalid/expired sessions, and reused refresh tokens; `403` for a restricted account, a denied role, a denied module action, or a failed CSRF check. Auth 401 and 403 text is in [AUTHENTICATION.md](./AUTHENTICATION.md#status-codes).

## Territory assignments

`Territory` is the master for territory names, divisions, and active status. `SystemUser`, `Doctor`, `DoctorVisitLog`, `Staff`, `Client`, `Order`, `DeliveryCollection`, `Wholesaler`, `MioZoneAllocation`, and `TerritoryTarget` have an indexed `territoryId` ObjectId and `territoryRef` relation. Deleting a referenced master is restricted. IDs remain nullable for legacy MongoDB documents and optional doctor/staff assignments; `territory` strings remain canonical labels for existing lists, invoices, filters, and exports.

- Resolve assignment writes through `src/services/territoryAssignment.ts`; store the master ID and canonical name together. An ID takes precedence over a supplied label. Imports and legacy callers may submit an exact, case-insensitive master name. Unknown IDs, unknown or ambiguous names, and newly assigned inactive territories throw `AppError` 400. Existing inactive assignments may be retained.
- `POST /api/rbac/users` requires `territoryId`. Updates may omit assignment fields to preserve the existing territory. User list, provisioning, editing, login, and `/auth/me` responses include the ID; user/session responses also expose `territoryRef`. Territory assignments do not grant permissions or automatically scope business data.
- Doctors and staff may clear an optional assignment; clear both ID and label. Clients, orders, collections, wholesalers, zones, and targets require a master for new assignments. An order may inherit its client's assignment. Client and collection forms send `territoryId` with the canonical name; their Division and Territory Station pattern is in [FRONTEND_GUIDELINES.md](./FRONTEND_GUIDELINES.md#division-and-territory-selection).
- Zone allocation derives division from the master and synchronizes the staff territory in the same transaction. Territory analytics uses master records, matching operations by ID with exact-name fallback for legacy rows. Do not invent territories or infer divisions from name fragments.
- New collection invoice defaults came from the retired `GET /api/collections/order-context/:orderId` flow. The simplified register no longer edits territory or creates receipts; sales booking supplies the invoice's recorded territory, MIO, and pharmacy when the row is created.
- `GET /api/territories` only reads. It accepts validated `page`, `limit` (1–100), `search` / `searchTerm`, `division`, `status`, `sortBy` (`name`, `division`, `status`, `createdAt`), `sortOrder`, and optional `includeUsage=true`. A `division` value filters case-insensitively; `General Division` also matches null, blank, or absent divisions so legacy masters appear under the label the UI displays. The usage flag adds a per-row `usage` summary (`total` plus a non-zero `breakdown` of linked relation counts, including legacy name-only assignments); it is opt-in so assignment dropdowns stay lightweight. Omitting `limit`, or using `all` / `-1`, retains the full list for assignment dropdowns. Search, sorting, and paging run in Prisma; an emptied last page is clamped to the last available page.
- `POST /api/territories` validates its body, requires authentication, and accepts create permission on either `Territory Sales Breakdown` or `Target Vs Achievement`. Target forms still explicitly create custom masters before saving quotas. `PUT /api/territories/:id` and `DELETE /api/territories/:id` require the corresponding edit/delete permission on `Territory Sales Breakdown` and validate ObjectId params. Create and update accept only a trimmed name (1–200 characters), optional division (up to 200; blank defaults to `General Division`), and `Active` / `Inactive` status. Duplicate names are checked case-insensitively.
- Renaming a master updates canonical territory labels and IDs across all ten assignment collections in one transaction, including exact-name legacy records with null or absent IDs. Doctor combined labels retain their MIO suffix; zone allocations also synchronize the division. Inactivation preserves existing assignments. Deletion checks both linked and legacy references for all ten collections and returns 409 with the per-relation counts plus guidance to mark the territory inactive when it is in use. Successful create, update, and delete operations write audit events. These operations do not change which territory a historical order or receipt belongs to.
- Seed finds or creates the administrator's territory using `SUPERADMIN_TERRITORY` (default `Head Office`) and stores the relation.

### Schema sync and existing records

From `backend`:

```sh
npx prisma generate
npx prisma db push --skip-generate
npm run territories:backfill
npm run territories:backfill -- --apply
```

`scripts/backfill-territories.ts` previews counts without writes by default. `--apply` creates missing masters from stored names and links existing assignments. It does not merge similar names or guess divisions; it copies a division from zone allocations only when those records agree. Unassigned placeholders are preserved without fake masters. Duplicate master names and dangling references stop the script. Writes check the original assignment to avoid overwriting concurrent changes; rerunning after completion makes no assignment changes.

Target quotas are unique per MIO name, territory, and fiscal year (`TerritoryTarget` compound unique index). Where a full `prisma db push` is blocked, `npm run targets:indexes` is a dry-run by default; it checks for case-insensitive duplicate quota groups and creates only that index with `--apply --i-understand-production`. It never touches other collections. `npm run test:targets` covers target grouping, MIO/admin attribution parity, fiscal-year isolation, additive baselines, duplicate prevention, and MIO option normalization.

The script loads assignment fields and logs counts without credentials or connection details. Review master divisions after importing legacy labels. Restart running API processes after regenerating Prisma; on Windows, a running process may lock its engine DLL. `npm run test:territories` compiles the API and runs isolated regression tests using database stubs. Frontend validation is checked with `npm run typecheck` in `frontend`.

Maintain this existing guide and the frontend guide when contracts or workflows change. Do not create separate documentation files for individual features or logic changes unless requested.

## Employee IDs

`staffRoutes.ts` exposes authenticated `GET /api/staff/next-employee-id` with staff create permission. The controller returns `{ empId }` in `data` with `Cache-Control: no-store`; the service reads the highest current-year sequence, including legacy IDs, and previews the next `AKP-YYYYNNN` number without reserving it. Sequence values can grow beyond three digits.

`POST /api/staff` and `PUT /api/staff/:id` authenticate and require staff create/edit permission respectively. `employeeIdSchema` in `validations/staffValidation.ts` trims and requires `AKP-`, a four-digit year, and at least three sequence digits, with the second hyphen optional so both `AKP-YYYYNNN` (for example, `AKP-2026001`) and the earlier `AKP-YYYY-NNN` form are accepted. Earlier years remain valid for edits. Omit `empId` during creation to generate the next `AKP-YYYYNNN` ID at save time; omit it during update to retain it. Explicit blank, malformed, or duplicate IDs are rejected rather than silently replaced. The unique `Staff.empId` index enforces concurrency safety; automatic creation retries employee-ID collisions up to five attempts, while custom IDs remain unchanged or fail.

Updating an ID persists it and synchronizes `MioZoneAllocation.employeeId` in the same transaction, matching the stable staff ID or the previous employee ID on unlinked legacy allocations. Successful changes retain the existing audit event with prior/new payloads. No schema migration is required. `npm run test:staff` runs isolated schema, service, concurrency, allocation rollback, and route-authentication regression checks without connecting to MongoDB.

`Staff.avatar` stores an optional Cloudinary staff-directory photo. `PUT /api/staff/:id` accepts it, and `PATCH /api/auth/profile` copies a changed operator avatar to staff rows with the same email so the two records stay visually aligned. `utils/avatarResolver.ts` attaches `avatar` to staff list, create, update, zone `staff-mios`, and enriched allocation responses, preferring the stored staff photo and otherwise matching the staff email to a `SystemUser` first, then a unique normalized full name; it also attaches `actorAvatar` to audit log rows by actor id or email. The helpers are cosmetic: they fall back to an empty string if lookup fails so a profile-picture query cannot break staff or audit reads. The field is nullable and needs no data backfill, but deployment must run `npx prisma generate` and sync the schema with `npx prisma db push`.

## Sales order creation and FEFO allocation

`POST /api/orders` creates the order, deducts stock, mirrors product-batch quantities, and increments the pharmacy receivable in one interactive transaction. The transaction uses `maxWait: 10_000` and `timeout: 15_000`; the longer budget is a safety net, not a substitute for the query reductions below.

- Attribution reads only clients matching the submitted pharmacy name. After territory resolution, MIO fallback reads only allocations and targets for that territory; the full attribution scan remains for list/statistics enrichment and is not used during creation.
- Candidate batches for every line item are fetched in one query, then FEFO allocation runs in memory. Each touched batch is written once with an atomic `decrement`, and its `ProductBatch.quantity` is mirrored. Split rows that resolve to the same batch produce one update.
- A post-decrement negative quantity aborts with `409`; stock-query, stock-write, mirror, or receivable-write failures propagate so the order and all stock changes roll back. No broad `catch` suppresses allocation failures.
- Receivables update the resolved exact client IDs rather than scanning by pharmacy name inside the transaction.
- The audit event is written after the transaction commits. `auditLogService` already used the global client (not `tx`), so this removal shortens transaction time without changing the order's atomic writes.
- Concurrent orders that touch the same batch rely on MongoDB's atomic decrement and transaction write-conflict handling instead of read-then-overwrite values. A conflicting submission rolls back rather than overselling stock.

`npm run test:orders` covers create-time FEFO allocation, split-row deduplication, transaction options, rollback on a failed stock write, post-commit auditing, and territory-scoped attribution.

After compiling the backend, run `node --test scripts/integration-stock.cjs` with mongodb-memory-server 10 available on NODE_PATH. This suite starts its own loopback replica set, generates synthetic orders and tests receipt, allocation, cancellation and adjustment invariants. No production database or schema push is needed.


## Automatic invoice collections and bank settlement

Sales creation calls `invoiceCollection.createInvoiceCollection` inside the existing stock/receivable transaction. Its permanent receipt number is `AKP-INV-<orderNumber>`; the existing unique receipt index prevents duplicate automatic entries. This uses the existing schema, so no schema push is needed. The register stores the full order value as both `totalInvoiceAmount` and `amountCollected`, keeps `dueAmountRemaining` at zero, and starts as `Pending Vault Clearance` (**In Hand**). Creating the invoice does not credit a bank, deposit cash, or change the order's payment fields.

- The register exposes only sales-invoice rows (`AKP-INV-*`). GET list/detail/metrics authenticate and require the `Delivery Cash Collections` read grant. `PUT /api/collections/:id` requires the edit grant and allows corrections only while the row is In Hand: unique invoice number, pharmacy client, sales representative, collection date, notes, and invoice amount. A changed pharmacy must match an existing client and supplies that client's territory; the amount updates `totalInvoiceAmount` and `amountCollected` together. There is no create or delete collection endpoint. Legacy `AKP-COL-*` due receipts remain stored for history but are excluded from this register and from settlement.
- Invoice numbers are unique case-insensitively across the collections register and sales-order invoices. A conflicting edit returns 409. Deposited or cancelled invoices reject edits.
- `POST /api/collections/settle` requires `specialGranted`. It accepts one or more `collectionIds`, a destination type, destination name, and a matching `FinancialAccount`. It validates every selected row is In Hand with a positive invoice amount inside one transaction, credits the account, writes one journal inflow and one treasury deposit, then marks the selected invoices `Cleared & Deposited` with their full collected amounts in one `updateMany`. The interactive transaction uses `maxWait: 10_000` and `timeout: 15_000`, matching order booking, so the bulk invoice write removes the per-invoice round trips that previously hit Prisma's 5-second default on the serverless API. Re-settling a deposited invoice is rejected.
- Settlement does not change `Order.paidAmount`, `paymentStatus`, or the pharmacy outstanding balance. The invoice register is a cash/bank deposit queue, separate from sales-order receivables.
- An order referenced by a register invoice cannot be deleted. Cancelling an order with a pending invoice marks that row `Bounced / Rejected` and clears its amount; a deposited invoice blocks cancellation until finance reconciles the bank deposit. Order total or pharmacy edits are blocked after its invoice is deposited.
- A signed-in order creator does not need a separate Collections grant for the automatic row. New routes around collections should follow the same read/settlement authorization pattern.

Run `npm run test:collections` for isolated creation, settlement, metrics, lifecycle and permission tests. `npm run test:orders` covers the booking/edit regression suite. Neither suite writes operational data.

Existing sales orders and older rows created by the previous due-based flow can be previewed and normalized from `backend`:

```sh
npm run collections:backfill
npm run collections:backfill -- --apply
```

The script creates one missing `AKP-INV-<orderNumber>` row per order and is idempotent. When an order has a legacy receipt linked by `orderId`, it converts that receipt to the `AKP-INV-*` register instead of duplicating it, preserving the historical collected amount and clearing the excluded legacy status. Unlinked legacy receipts remain untouched and excluded. Review the preview before applying.

## Profit and loss

`GET /api/profit-loss?from=YYYY-MM-DD&to=YYYY-MM-DD` (alias `/api/finance/profit-loss`) requires `requireAuth()` and the `Profit & Loss` read grant. Dates default to the full current calendar year. `profitLossService` builds a management-accounts statement from existing records; no new schema is required.

- **Revenue** is `Order.orderValue` for non-cancelled orders dated in the period.
- **COGS** comes from order line quantities times a weighted-average batch purchase cost (`ProductBatch.purchasePrice`, populated from the inward-stock `InventoryBatch.purchasePrice`; the inventory-batch `unitPrice` is only a fallback). Brands with only depleted lots use the average recorded purchase price. Unmatched lines fall back to 50% of their allocated sales value, and the response reports `cogsCoveragePct` and `cogsEstimated`; the UI exposes that estimate.
- **Operating expenses** are `ExpenseVoucher` rows in `Disbursed` status, excluding supplier/wholesaler payee types and inventory-purchase categories. Expense categories are grouped for the cost mix.
- **Payroll** includes salary slips whose `payPeriod` overlaps the period, split into paid and pending. Using an overlapping month includes the full month's payroll.
- **Inventory write-offs** are approved negative `StockAdjustment` rows for write-off, damage, or count-discrepancy types.
- The response includes current and previous-period summaries, period-over-period changes, a 12-month trend, territory and top-client gross-profit rankings, the expense mix, and methodology notes. Tax, depreciation, interest, and financing costs are not recorded in this statement.

The controller uses `catchAsync`/`sendResponse`; query validation enforces ISO date strings. Results are computed in the service from the raw date strings because historical finance records store display-formatted dates.

## Stock valuation and medicine movements

`stockValuation.ts` spreads a purchase order's `discountBDT` across line unit cost. Tax stays out of stock value. Receiving stock stores that net cost. Listing, stats, the dashboard, and stock-adjustment impact use the same net cost when a batch still holds the pre-discount price; a later edited price is left unchanged.

`GET /api/inventory/movements` requires `brandName` and accepts `genericName` and `skuCode`. It returns purchase receipts (received quantity and discounted unit cost), non-cancelled sales lines (boxes and selling price), and stock adjustments, plus on-hand quantity and value.

## Sales order corrections

Both `POST /api/orders` and `PATCH /api/orders/:id` require a trimmed, non-empty `contactNo` string, without a phone-number pattern. It is stored on `Order.contactNo`, independently of the pharmacy client's phone. The Prisma field is nullable for existing MongoDB orders; no backfill is required. Regenerate Prisma Client after updating the schema. Invoice rendering falls back to the client phone only when an older order has no contact number.

`PATCH /api/orders/:id` updates an existing order through `updateOrderSchema`, `orderController.updateOrder`, and `orderService.updateOrder`. The existing `PUT /api/orders/:id` remains the status endpoint; `PATCH /api/orders/:id/invoice` remains the invoice-metadata endpoint. The edit body accepts pharmacy, master territory, representative, delivery method, product rows, exactly one discount method (a percentage from 0–100 or a fixed amount that cannot exceed the subtotal), and comments. It rejects identity, status, payment, and total overrides. The service recalculates line totals, box counts, summary, whole-taka discount, and order value, preserving document numbers, date, and payment terms.

Order, stock, mirrored product-batch quantities, and customer receivable changes run in one transaction. Product quantity differences are aggregated by normalized description so price edits and splitting rows do not allocate stock again. Additional units use exact brand/SKU matches and FEFO order, excluding expired, invalid-expiry, or quarantined batches; insufficient stock rejects the entire edit. Each new order embeds stockLots containing the exact batch IDs, printed numbers, product identities and quantities. Reductions unwind the most recent issues first. Cancellation retains the allocation history. Missing, altered or incomplete history requires manual reconciliation before stock changes. Active orders cannot be deleted.

Cancelled orders are rejected. Non-rejected collections matched by order ID or invoice/order number, together with the saved paid amount, prevent reducing the new total below payments or transferring a paid order to another pharmacy. Unpaid pharmacy changes transfer receivables; duplicate pharmacy matches reject the transaction. A previously Settled order with a new outstanding balance becomes Delivered & Invoiced. Legacy payment receipts retain historical values. The automatic invoice register entry synchronizes invoice identity, pharmacy, territory, representative and invoice amount in the same transaction; deposited invoices block total/pharmacy changes. Moving an unpaid order clears that entry's previous client code. Successful edits record a Sales Order Updated audit event after the transaction. `npm run test:orders` compiles and runs isolated service, validation, rollback, and route-guard regression tests without a database connection.

## Bank accounts and statements

`GET /api/account-ledger/accounts` returns each `FinancialAccount` plus `transactionCount`, `blockingTransactionCount`, `linkedCollections`, `linkedExpenses`, `linkedSettlements`, `canDelete`, and `lastTransactionAt`. `transactionCount` includes opening-balance entries; `blockingTransactionCount` excludes them and drives `canDelete`. The counts come from `groupBy` queries over the journal source/destination IDs and the three `financialAccountId` references.

`GET /api/account-ledger/accounts/:id` requires authentication and read permission on `Bank Accounts Ledger`. It returns `{ account, summary, linked, canDelete, deleteBlockedReason }`. `summary` contains `balance`, `totalCredits`, `totalDebits`, `netMovement`, `transactionCount`, and `lastTransactionAt`. `linked` includes `journal`, `openingJournal`, `blockingJournal`, and the three source-document counts. Credits are journal rows whose `destinationAccountId` is the account (inflows, loans, incoming transfers, positive openings/adjustments); debits are rows whose `sourceAccountId` is the account (outflows, outgoing transfers, negative openings/adjustments). The paginated statement itself uses the existing `GET /api/account-ledger/transactions?accountId=...` query.

`DELETE /api/account-ledger/accounts/:id` returns 409 when a business `JournalTransaction`, `DeliveryCollection`, `ExpenseVoucher`, or `PartySettlement` references the account. The message lists the linked counts by record type. Opening-balance entries do not block deletion; they are removed with the account. `financialAccountId` on the last three models is a plain string without a database foreign key, so the service guard is the only protection against dangling references. Indexes cover the journal account IDs and those three fields; regenerate Prisma and run `npx prisma db push --skip-generate` after schema changes.

Account creation uses `initialBalance` to post an `INFLOW` or `OUTFLOW` journal entry with method `Opening Balance` and increments or decrements the new account's balance in the same transaction. Updating `balance` posts a `Balance Adjustment` entry for the difference instead of overwriting the balance. The entries have sequential `JRN-OPEN-001` and `JRN-ADJ-001` references and appear on the account statement. `node scripts/backfill-account-openings.cjs` previews missing opening entries; `--apply` posts them for accounts created before this behavior existed.

Journal references use a readable prefix plus a zero-padded sequence (`JRN-SPAY-001`, `JRN-BPAY-001`, `JRN-REV-001`, `JRN-OPEN-001`, `JRN-ADJ-001`). `src/utils/journalRef.ts` reads existing numeric suffixes and returns the next number; legacy random suffixes are ignored. `node scripts/renumber-journal-refs.cjs` previews converting legacy random references, and `--apply` renumbers them oldest-first. Numeric references are kept. Historical audit entries retain the reference text they recorded at the time.

## Cloudinary signed uploads

Images upload directly from the browser to Cloudinary, but only with a short-lived payload signed by the authenticated API. `POST /api/uploads/signature` is the only place the Cloudinary API secret is used.

- The route calls `requireAuth()` and `validateBody(createUploadSignatureSchema)`. `resource` is one of `profile`, `medicine`, `product`, or `general`; it defaults to `general`.
- `cloudinaryService.generateUploadSignature` resolves the folder (`ak-pharma/profile-pictures`, `ak-pharma/medicines`, `ak-pharma/products`, or `ak-pharma/uploads`), generates a random `public_id`, sets `timestamp` and `allowed_formats` (`jpg,jpeg,png,webp`), and signs the sorted parameters with SHA-1 plus `CLOUDINARY_API_SECRET`.
- The response contains `uploadUrl`, `cloudName`, `apiKey`, `timestamp`, `signature`, `resource`, and the signed `params` object. The browser uploads `file`, `api_key`, `timestamp`, `signature`, and every signed param to `uploadUrl`. No upload preset is used.
- Cloudinary rejects the upload if any signed field is changed, so the browser cannot choose another folder, overwrite a chosen public ID, or use another file format. Signatures are short-lived and the response is `Cache-Control: no-store`.
- Backend config is in `src/config/index.ts` (`cloudinary.cloud_name`, `api_key`, `api_secret`). If any value is missing, the endpoint returns `503` with configuration guidance; the rest of the API still starts.
- `resource` selects the signed Cloudinary folder only. It is not an authorization grant: the form that saves the returned URL must still enforce its own module permissions.
- Use the same endpoint for new image fields by passing the appropriate `resource`; each business record still stores its own nullable Cloudinary URL column.

## Image uploads and profile update

Operators update their own name and profile picture from the Account Overview dialog. The browser requests a signature from `POST /api/uploads/signature`, uploads the image directly to Cloudinary, and the Express API never receives a file. A successful upload is persisted immediately with `PATCH /api/auth/profile` as `{ avatar }`, and the dialog's **Save Changes** action persists the display name as `{ name }`. Both requests target the same endpoint, which updates only the supplied fields.

- The profile route calls `requireAuth()` and `validateBody(updateProfileSchema)`. The controller uses `req.user!.id`; the service updates only the supplied `SystemUser` fields, writes an `Operator Profile Updated` audit event, and returns the refreshed auth user.
- `updateProfileSchema` requires at least one of `name` or `avatar`. `name` is trimmed (1–120 characters). `avatar` accepts only HTTPS URLs on `res.cloudinary.com` whose path contains `/image/upload/`, preventing arbitrary remote URLs while keeping Cloudinary credentials on the backend.
- The uploader is a generic frontend component; the backend does not care which form field a Cloudinary URL belongs to. Other image fields should add their own nullable URL column and validation rather than reusing `SystemUser.avatar`.
- `SystemUser.avatar` is nullable, so existing MongoDB operators require no backfill. `npx prisma generate` is required; MongoDB does not need a data migration for the added optional field.
- Login and refresh responses include `avatar`. The backend reads the Cloudinary cloud name, API key, and secret; the frontend only receives the public key and signed upload payload.

## Other constraints

Login throttle counters live in the `LoginAttempt` collection (`key`, `failures`, `windowStartedAt`, `lockedUntil`, `expiresAt`) so every API instance shares them; increments are compare-and-set, and an optional TTL index on `expiresAt` cleans expired rows. `SystemUser.refreshTokenHash` is restored as a deprecated, unused field for an additive-only schema diff and is removed by a later cleanup release.

There is no server file upload or multipart parsing. Images go from the browser directly to Cloudinary using a backend-signed payload; the API stores only the validated URL. Bulk import accepts a JSON array. Logs are `console` plus `AuditLog`. Passwords are hashed; session tokens are never returned in a response body or stored in client storage. Every route authenticates except login, logout, and the health/status endpoints. Helmet sets API security headers, CORS uses an explicit origin allow-list with credentials enabled, and cross-site deployments additionally require the `x-csrf-token` header. Login failures are throttled in-process (`loginRateLimit`); a multi-instance deployment should share that store.

New module: schema and `db push`, `validations/{module}Validation.ts`, `services/{module}Service.ts`, `controllers/{module}Controller.ts` with `catchAsync` and `sendResponse`, `routes/{module}Routes.ts` mounted in `app.ts`, then `ALL_SYSTEM_MODULES` and `ROUTE_FEATURES` if it is a permission screen. Every router starts with `router.use(authGuard)`; sensitive reads and every mutation add `requirePermission(moduleName, action)`. `npm run test:routes` fails if a route lacks a guard.


## ERP operations

Vercel distributes requests across stateless functions. MongoDB owns sessions, mutation receipts for booking and settlement, and the shared dashboard job. A 55 second lease protects the report worker. Reads can return results under a minute old while revalidation runs. Three failures pause retries for a minute. Request logs contain route patterns and trace IDs. See RELEASE.md for recovery.
