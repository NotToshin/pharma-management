# System Overview

Internal pharmaceutical ERP: warehouse stock, doctors and field force, pharmacy sales, procurement, treasury, payroll, RBAC, and an audit trail. No public storefront and no payment gateway.

Detail lives in [FRONTEND_GUIDELINES.md](./FRONTEND_GUIDELINES.md), [BACKEND_ARCHITECTURE.md](./BACKEND_ARCHITECTURE.md), [AUTHENTICATION.md](./AUTHENTICATION.md), and [UI_UX_GUIDELINES.md](./UI_UX_GUIDELINES.md).

## Stack

| Area | Implemented |
|---|---|
| Frontend | Next.js 16.3 App Router, React 19, TypeScript, Tailwind CSS v4, shadcn (`radix-nova`), Sonner, Recharts |
| Backend | Express 4, TypeScript, `tsx` in development |
| Data | Prisma 5, **MongoDB** (`backend/prisma/schema.prisma`) |
| Auth | 5-minute JWT access token + 30-day server-side session in HttpOnly cookies, transparent renewal, bcrypt. See [AUTHENTICATION.md](./AUTHENTICATION.md) |
| Validation | Zod 4 |
| Spreadsheets | `xlsx` in the browser |

The root README says PostgreSQL. The Prisma datasource is MongoDB. `@supabase/supabase-js` and `@supabase/ssr` are unused dependencies.

UI `http://localhost:3000`. API `http://localhost:5000/api`. Pages call Express through `frontend/lib/api.ts`. There are no Next.js Route Handlers for the API.

`getApiUrl()` reads `NEXT_PUBLIC_API_URL`, falls back to `http://localhost:5000/api`, and always ends with `/api`. `apiFetch` sends `credentials: "include"` and the `x-csrf-token` header on writes; it performs no token handling and no client-side refresh. Tokens travel only in HttpOnly cookies; no client code reads or attaches one. The app shell boots from `GET /api/auth/me`, and the API renews an expired access cookie inside the same request. Login uses plain `fetch` to `POST /api/auth/login`.

Business JSON from `sendResponse`: `{ success, statusCode, message, data, meta }`. `GET /health` and `GET /api/health` return `{ status, service, uptimeSeconds, timestamp }` instead.

`GET /api` returns a successful JSON status response with a link to `/api/health`; it does not check database connectivity. Any other path or method reaches the final catch-all and returns `404` in the standard JSON envelope, for example `{"success":false,"statusCode":404,"status":"fail","message":"Route not found: GET /api/v1"}`. Guarded routers still return `401`/`403` for their own paths before the catch-all runs.

## Data

IDs are MongoDB ObjectIds. Embedded types, not collections: `OrderItem`, `PurchaseOrderItem`, `ExpenseVoucherLineItem`, `SettlementAllocation`, `AdvanceDraw`. Money is `Float` BDT. Many business dates are strings (`orderDate`, `visitDate`, `expiryDate`).

| Area | Models |
|---|---|
| Clinical | `Doctor`, `DoctorVisitLog` |
| Field force | `Territory`, `MioZoneAllocation`, `TerritoryTarget` |
| Sales | `Client`, `Order` |
| Procurement | `Wholesaler`, `PurchaseOrder` |
| Warehouse | `Product`, `ProductBatch`, `InventoryBatch`, `StockAdjustment` |
| Treasury | `FinancialAccount`, `JournalTransaction`, `TreasuryDeposit`, `DeliveryCollection`, `ExpenseVoucher`, `PartySettlement` |
| HR | `Staff`, `Role`, `Salary` |
| Security | `SystemUser`, `SystemRole`, `RolePermission`, `Session`, `LoginAttempt`, `AuditLog` |

`SystemRole` is login security. HR `Role` is a job title on `Staff`. They are not the same, and a staff row is not a login. Super admin is exactly `SystemRole.code === "SUPER_ADMIN"`; the legacy `SUPERADMIN` spelling is renamed by `npm run auth:migrate`. An HR job title may never mint a reserved security code.

`Session` stores one row per login/device: the current and previous refresh-token hashes, the absolute 30-day expiry, device metadata, and `revokedAt`. New rows store `revokedAt: null` explicitly because Prisma/Mongo does not match a missing field with `revokedAt: null` in CAS updates. Logout and revocation are server-side. `SystemUser.refreshTokenHash` remains only as a deprecated, unused field for an additive-only release; a later cleanup removes it. `LoginAttempt` holds shared login-throttle counters; the unique key index is required and the throttle fails closed in production if the model is unavailable.

`Territory` is the assignment master. Users, doctors, visits, staff, clients, orders, collections, wholesalers, zones, and targets link through `territoryId` / `territoryRef`; canonical name strings remain for display and exports. All assignment writes resolve against a master record. Geographic defaults and hardcoded options are removed. See [BACKEND_ARCHITECTURE.md](./BACKEND_ARCHITECTURE.md#territory-assignments) for API contracts and the existing-data backfill, and [FRONTEND_GUIDELINES.md](./FRONTEND_GUIDELINES.md#division-and-territory-selection) for linked dropdowns.

`Client` and `Order` have no foreign key. Orders store `pharmacyName` and their own `contactNo` for invoice contact information. New order creation and editing require a contact number; older orders without it fall back to the client's phone on invoices. Collections store `orderId` and `invoiceNo` as strings. `Product` has many batches. `FinancialAccount` has debit and credit journal rows. `AuditLog` optionally points at `SystemUser`.

`SystemUser.avatar` stores the operator's Cloudinary profile picture URL. The browser requests a backend signature and uploads the image directly; the secure URL is persisted through `PATCH /api/auth/profile`. The profile display name is saved through the same endpoint. Login, `/api/auth/me`, and profile responses return `avatar`.

## Modules

Names come from `backend/src/constants/moduleCatalog.ts`. The sidebar is `frontend/components/app-sidebar.tsx`.

| Group | Routes |
|---|---|
| Overview & Analytics | `/dashboard`, `/analytics/targets`, `/analytics/territories`, `/field-force/zones` |
| Doctor Management | `/doctors/database`, `/field-force/visit-logs` |
| Inventory & Warehouse | `/inventory/ledger`, `/inventory/adjustments` |
| Sales & Deliveries | `/logistics/orders`, `/sales/clients` |
| Finance & Treasury | `/finance/overview`, `/finance/profit-loss`, `/finance/bank-ledger`, `/finance/collections`, `/finance/supplier-payments`, `/procurement/orders`, `/finance/expenses` |
| HR & System Control | `/hr/staff-directory`, `/hr/salary`, `/settings/rbac`, `/settings/audit-logs` |

`/doctors/timeline` and `/field-force/approvals` exist and are not in the sidebar or `ROUTE_FEATURES`, so any signed-in user can open them.

`RolePermission` stores `read`, `create`, `edit`, `delete`, optional `specialAction` / `specialGranted`, and `overviewGrants` for summary cards. Overview grants only choose cards inside a page the role can read; they never grant the page itself. Seed creates `SystemRole` code `SUPER_ADMIN`. Every router authenticates with `authGuard`; sensitive reads and mutations add `requirePermission`. The only public endpoints are login, logout, health, and the API status route. Current inventory is 218 mounted endpoints, 216 authenticated, 212 permissioned, 0 unguarded (`npm run test:routes`). Full list/detail reads require their module grant; minimal `/options` pickers require an any-of grant from the modules that use them, so an empty-matrix role gets 403. The expense settlement account picker is administrator-only, and the shared account picker no longer lists Payments. RBAC provisioning email is only on `/api/staff/provisioning-options`. `/api/inventory/options` returns `unitPrice` for order and adjustment line-rate prefills; `/api/purchase-orders/inventory-prices` prefills the batch purchase cost. Batch `purchasePrice` (mirrored to `ProductBatch.purchasePrice`) is the COGS source used in profit and loss, and no other picker exposes cost or valuation. See [AUTHENTICATION.md](./AUTHENTICATION.md) for the endpoint list and session semantics.

## Workflows

- **Territory management.** Territory Sales Breakdown includes a searchable, paginated master list with create, edit, status, and delete controls governed by its CRUD permissions. Renames synchronize linked labels transactionally; referenced territories are marked **In use**, cannot be deleted, and can instead be made inactive. The delete API returns the blocking relation counts. All mutations are audited. Existing target-screen territory creation remains available with Target Vs Achievement create permission.
- **Target vs. Achievement.** The ledger returns one row per normalized MIO per fiscal year, with territory quotas nested for edit/delete actions; summary cards and the chart are computed per MIO. Orders are resolved through the shared MIO attribution before the MIO owner scope is applied and are filtered to the selected fiscal year, so MIO and administrator achievement totals agree. A quota's stored `achievedAmount` is an additive offline **Realized Baseline** on top of live `Delivered & Invoiced`/`Settled` orders. The fiscal-year selector defaults to the current calendar year. `npm run targets:indexes` creates the `TerritoryTarget(mioName, territory, fiscalYear)` uniqueness index (dry-run by default), and `npm run permissions:mio-scope` grants the MIO role read access to the screen.
- **MIO data scope.** Orders, pharmacy clients, doctors, and quota targets are owned by the MIO name in `assignedMio` / `mioName` (`Doctor.assignedMio`, parsed from the legacy `territoryAndMio` label for old rows). A `MIO_FIELD` (or "Medical Information") login sees only rows owned by its `SystemUser.name`; super administrators and administrators see all. Server writes force the owner, lists/stats/detail reads filter, and out-of-scope mutations return 404. `npm run permissions:mio-scope` opens the four field screens for the role (read; create on clients and orders), and `npm run doctors:backfill-mio` fills the doctor owner. See [AUTHENTICATION.md](./AUTHENTICATION.md#row-level-data-scope-mio).
- **Doctors.** Unique `bmdcRegNumber`. Create via `POST /api/doctors`. Excel import is parsed in the browser and posted as JSON to `/api/doctors/bulk-import`. No multipart upload.
- **Visit logs.** `DoctorVisitLog` stores practitioner and MIO names as strings and links to `Territory`. No foreign key to `Doctor` or `Staff`.
- **Sales.** `orderService` numbers orders `SO-2026-####` and challans `DC-2026-####` inside a transaction. Default status `FEFO Allocated`. Creation allocates stock in the same transaction using one candidate-batch query, in-memory FEFO allocation, and an atomic decrement per touched batch; attribution reads are scoped to the order and the audit event is written after commit. The Create Sales Order modal accepts a calendar **Order Date** (defaulting to today), which is printed on the invoice and drives the reporting period; edits preserve the existing order date. Cancellation restores stock and moves the linked delivery invoice to `Bounced / Rejected`; the order remains in the Sales Orders register for audit (filter by Cancelled) but is excluded from profit and loss. `paymentStatus` is `UNPAID`, `PARTIALLY_PAID`, or `PAID` from `paidAmount` versus `orderValue`. Orders match clients by name. Each order's Actions menu offers Edit Order, reusing the booking form and opening the saved order in the printable preview. Workflow status actions require `Sales Orders` edit permission and are hidden on cancelled rows. Invoice Preview has no editing controls and prints `INVOICE` and `OFFICE COPY` copies using the shared invoice sheet, matching Delivery Cash Collections. The authenticated edit endpoint recalculates totals and reconciles quantity differences and receivables transactionally while preserving document numbers. Ambiguous historical batch returns require reconciliation; payment and cancelled-order safeguards are described in the backend guide.
- **Collections.** Saving a sales order creates one permanent `DeliveryCollection` invoice row in the same transaction. It is In Hand (`Pending Vault Clearance`) with the full invoice amount recorded. Existing orders can be registered with `npm run collections:backfill` (`--apply` writes). The Collections page lists invoices with All / In Hand / Deposited tabs; In Hand rows can be edited (unique invoice number, active pharmacy client, MIO, calendar date, amount, notes) and selected for settlement. Settlement deposits the full invoice amount for each selected In Hand invoice into the chosen bank/cash account, posts one treasury deposit and journal inflow, and marks all selected rows Deposited in one transaction with a 15-second budget; there is no partial-settlement or Due state. Legacy receipts linked by `orderId` are converted to invoice-register rows by the backfill; unlinked legacy rows remain excluded. There is no create/delete collection action. Deposited invoices block order cancellation or total/pharmacy changes until finance reconciles. The Sales Orders row action opens the register filtered by invoice.
- **Profit and loss.** `/finance/profit-loss` is a read-only management-accounts view under Accounts & Cash. It reports non-cancelled order revenue, estimated batch-cost COGS with a disclosed fallback, disbursed operating expenses, accrued payroll (including pending slips), and approved stock write-offs. COGS uses the explicit batch purchase price and retains the recorded average for fully sold-out lots. The page includes previous-period comparison, a rolling 12-month trend, statement, expense mix, territory profitability, top clients, and Excel export. Tax, depreciation, interest, and financing costs are outside the current model.
- **Expenses.** The Payments / Expenses register is creator-scoped: super administrators and administrators see every operating expense, while MIO and all other roles see only vouchers they created (`preparedBy`) and receive responses without Funding Source, financial account, Payment Method, or cheque/reference details. Each new request is always `Pending Approval` with no ledger posting and no account/payment fields. Only super administrators and `ADMIN`/`ADMINISTRATOR` roles can approve, reject, or settle; settling requires a selected financial account, records approval and disbursement, and posts the outflow. Creator edits/deletes are limited to their own pending or rejected requests. The create/edit modal captures the expense date, category, payee, amount, PO reference, and notes with no tax-rate section; new and edited requests store zero TDS/VDS withholding, while untouched legacy rows may still show historic values. Expense voucher previews and PDFs use the same branded sheet style as sales invoices and print two copies (`EXPENSE` and `OFFICE COPY`); settlement account details remain administrator-only. The list, KPI metrics, detail, update, delete, and settlement actions enforce the scope and administrator checks. Legacy placeholder owners can be repaired from the creation audit event with `npm run expenses:backfill-creators` (dry-run default; `-- --apply`).
- **Procurement.** `PurchaseOrder` statuses: `Draft`, `Submitted`, `Approved`, `Partially Received`, `Received`, `Cancelled`. Receipt creates `Product`, `ProductBatch`, and `InventoryBatch` in one transaction. `productBatchService` mirrors batch quantity. A purchase discount is spread across the received unit cost, and stock valuation uses that net cost.
- **Stock intake.** The Stock Inventory inward-stock modal requires both the unit price (used to prefill sales-order line rates and batch valuation) and the per-unit purchase price. Purchase price is stored on `InventoryBatch.purchasePrice` and mirrored to `ProductBatch.purchasePrice`, which profit and loss uses for COGS; editing a legacy batch lets the operator supply it. Purchase-order receipts record their discounted receipt cost in both fields.
- **FEFO.** `calculateFefoMeta` in `inventoryService.ts`: ≤0 Expired, 1–60 Near Expiry, 61–180 Priority Out, otherwise Healthy. A bin containing `quarantine`, `[QUARANTINE]`, or starting with `Q-` is quarantined. `GET /api/inventory/movements` lists each medicine's purchase receipts, boxes sold, and stock adjustments with quantity and price.
- **Stock adjustments.** Write-off, quarantine transfer, count discrepancy, or inward correction. SKU and batch are strings. Adjustment value uses the discounted purchase cost when the batch still carries the pre-discount price.
- **Stock integrity.** Orders must resolve to one exact brand or SKU identity. All requested quantities must be covered by eligible lots. Legacy quantities without complete issue records need reconciliation before automatic returns. Procurement and direct intake require printed batch numbers and real manufacture and expiry dates. Posted adjustments are final. Record corrections as separate movements.
- **Treasury.** `FinancialAccount.category` is `BANK` or `CASH`. `JournalTransaction.flowType` is `INFLOW`, `OUTFLOW`, `TRANSFER`, or `LOAN`. Balance changes run inside `prisma.$transaction` in the ledger, collection, payment, and settlement services. Editing a posted expense reverses the previous outflow and writes the revised amount, date, payee, and account onto the same bank-ledger line. Creating an account with an opening balance, or editing its balance, posts a journal entry instead of silently changing the number. Each account has a details statement page showing every journal transaction that credits or debits it, including opening balances and adjustments. An account linked to any business transaction, collection, expense voucher, or settlement cannot be deleted; opening-balance entries are removed with the account. `ExpenseVoucher` is the payments screen; untouched legacy TDS/VDS fields remain on stored rows, while the create/edit modal now records a single amount and administrators add payment details when settling. The expense page records staff welfare, facilities, regulatory, and general expenses. Wholesale settlements and doctor gift expenses are left off that page, including its form, filters, and register. `PartySettlement` allocates incoming or outgoing payments. Supplier payment creation filters the selected supplier's open purchase memos and applies the amount only to the memos that are checked. `TreasuryDeposit` is a cash or bank drop. No bank API.
- **Payroll.** `Salary` is unique per `staffId` and `payPeriod`. `PaymentStatus` is `PENDING`, `PAID`, or `PROCESSING`. Wages are not sent to a bank.
- **Employee IDs.** Staff onboarding previews the next available `AKP-YYYYNNN` ID (for example, `AKP-2026001`) and supports custom IDs in that form or the earlier `AKP-YYYY-NNN` form. Profile updates can change IDs while retaining the fixed `AKP-` prefix. The authenticated API validates format and uniqueness, generates IDs when omitted on creation, and synchronizes zone-allocation references when an ID changes.
- **Profile update and image uploads.** The Account Overview dialog edits the operator's display name and profile picture. `components/image-uploader.tsx` is a reusable image picker: it previews the file, requests a short-lived signature from authenticated `POST /api/uploads/signature`, uploads directly to Cloudinary with signed parameters, and immediately persists the returned secure URL through `PATCH /api/auth/profile` (`{ avatar }`). **Save Changes** persists the display name with `{ name }`; the API verifies that an avatar is a Cloudinary image-delivery URL. The header and sidebar refresh immediately from the stored session. Operator and staff lists render the picture through `components/ui/person-avatar.tsx`, with initials as the fallback. `Staff.avatar` stores an optional HR-uploaded staff-directory photo; the Staff Directory dossier can set it through `PUT /api/staff/:id`, and an operator profile update copies its new avatar to staff rows with the same email. When no staff photo exists, staff views resolve the avatar from the `SystemUser` with the same email, falling back to a unique matching full name, and audit rows resolve it from the actor id or email. The Cloudinary API secret stays in the backend. The signature endpoint supports `profile`, `medicine`, `product`, and `general` resource folders.
- **Audit.** `auditLogService.recordAuditEvent` stores actor, payloads, `sha256Hash`, and `previousHash`. Signature fields `signerName` and `signatureMeaning` are stored. There is no separate signing ceremony. Services write the log. A controller-only change does not.

List screens that page should request `page`, `limit`, search, sort, and filters and render `meta`. Audit Logs and the RBAC operator table use `frontend/components/server-list-controls.tsx`. Older screens still filter in the browser.

Excel import and export stay in the browser. Profile pictures are Cloudinary secure URLs persisted on `SystemUser.avatar` and mirrored in `localStorage` key `ak_user`; they are not data URLs. Tender labels (Cash, Cheque, BEFTN / RTGS, Pay Order, bKash / Nagad) are recorded types, not a gateway.
## Environment

Names only. Do not copy values.

| Variable | Required | Role |
|---|---|---|
| `DATABASE_URL` | Yes | MongoDB |
| `JWT_ACCESS_SECRET` | Yes | Access token |
| `JWT_REFRESH_SECRET` | Yes | Refresh token |
| `JWT_ACCESS_EXPIRES_IN` | No | Default `5m` |
| `JWT_REFRESH_EXPIRES_IN` | No | Default `30d`. Cookie lifetime follows the signed token expiry |
| `SESSION_ABSOLUTE_DAYS` | No | Default `30`. Hard end of a session, measured from login; refresh never extends it |
| `REFRESH_GRACE_SECONDS` | No | Default `45`. Window in which the previous refresh token is still accepted |
| `TRUST_PROXY` | No | Express `trust proxy`; default `1` (one platform proxy hop). Set `false` to ignore forwarded headers |
| `SALT_ROUNDS` | No | bcrypt cost, default `12` |
| `PORT` | No | Default `5000` |
| `NODE_ENV` | No | `production` hides error stack traces. Do not set `development` on a deployed API |
| `CORS_ORIGINS` | Production | Comma-separated browser origins allowed to call the API with credentials. Development defaults to `http://localhost:3000` and `http://127.0.0.1:3000`. Auth-cookie `SameSite` is derived from the request origin, so no extra variable is needed for a split frontend/API deployment |
| `CLOUDINARY_CLOUD_NAME` | Yes for uploads | Backend Cloudinary cloud name |
| `CLOUDINARY_API_KEY` | Yes for uploads | Backend Cloudinary API key |
| `CLOUDINARY_API_SECRET` | Yes for uploads | Backend-only signing secret. Never add it to frontend env |
| `NEXT_PUBLIC_API_URL` | No | Frontend API base. Code appends `/api` if missing |

Missing required backend variables throw before listen. Cloudinary variables are optional at startup; the upload-signature endpoint returns `503` until all three are set. Config is `backend/src/config/index.ts`.

## Run and deploy

Node.js 20+ and MongoDB. From `backend`: `npm install`, `npx prisma generate`, `npx prisma db push`, `npm run seed`, `npm run dev`. From `frontend`: `npm install`, `npm run dev`. Schema sync is `db push`, not SQL migrations. Seed requires `SUPERADMIN_EMAIL` (default `superadmin@pharma.com`) and `SUPERADMIN_PASSWORD` (minimum 12 characters); it refuses to run with a missing or short password and never prints it. Retired sessions do not survive the auth deploy, so operators sign in once.

Auth schema: production already has empty `Session`/`LoginAttempt` collections but none of their indexes, and a full `prisma db push` is blocked on duplicate `DeliveryCollection.receiptNo` values. Use `npm run auth:indexes` (dry-run by default) and apply only with `-- --apply --i-understand-production` after backup/approval; it creates exactly the four auth indexes. Auth migration: `npm run auth:migrate` is a read-only dry run. This release runs `npm run auth:migrate -- --rename-role --apply --i-understand-production` inside the deploy window. The later cleanup release runs `npm run auth:migrate -- --cleanup-legacy-field --apply --i-understand-production` after the new sessions are proven. The scripts refuse production-like names unless the flag is passed. Restart running API processes before `prisma generate` (on Windows they can lock the query engine).

Maintenance scripts in `backend`: `npm run permissions:mio-scope` opens the MIO screens (read on Doctors List, Pharmacy Clients, Sales Orders, Target Vs Achievement; create on the two sales modules; edit stays as configured), `npm run doctors:backfill-mio` fills `Doctor.assignedMio` from legacy territory/MIO labels, `npm run targets:indexes` creates only the quota uniqueness index (dry-run default; `--apply --i-understand-production` to write), and `npm run expenses:backfill-creators` repairs legacy generic expense owners from the creation audit trail (dry-run default; `-- --apply` to write).

`npm run typecheck` is the real TypeScript check; `next.config.ts` no longer ignores build errors. Backend production is `tsc` then `node dist/server.js`. The API on Vercel enters through `backend/api/index.ts` and `backend/vercel.json`. CORS uses an explicit origin allow-list with credentials enabled, so `CORS_ORIGINS` must be set when the frontend is deployed; same-site hosting is preferred so cookies stay first-party. No frontend hosting project or CI workflow is defined in this repo.

Security regression commands (backend): `npm run test:auth` exercises sessions, renewal, rotation, revocation, permissions, CSRF, login throttling, and production fail-closed throttle behavior; `npm run test:options` covers the permission-gated minimal pickers, the staff salary regression, RBAC provisioning email, and MIO client scope; `npm run test:migration` covers the idempotent role merge and the migration/seed guards; `npm run test:not-found` covers the JSON 404 catch-all for every method while proving real routes and guards still answer 200/401; `npm run test:routes` prints the endpoint inventory and fails if a non-public route lacks `authGuard`. Existing module suites (`test:staff`, `test:orders`, `test:collections`, `test:profit-loss`, `test:territories`, `test:targets`, `test:payments`) still run against stubs. Real-Mongo verification was performed against the temporary `pharma_management_backup_verify` database (never production) and covered rotation, grace/reuse, second-device revoke, absolute expiry, and shared throttle CAS.

## Change these together

- Order stock updates and client names are not foreign keys.
- Collection, voucher, ledger, and settlement amount changes must stay inside the existing transactions.
- A new permission module must be added to `ALL_SYSTEM_MODULES` and `frontend/lib/permissions.ts` `ROUTE_FEATURES` with the same string.
- Do not merge `SystemRole` and HR `Role`.


## ERP operations

Only Delivered & Invoiced and Settled contribute to MIO achievement, once per order in the fiscal year. Imported achievement is for reference. Cancellation restores recorded lots and voids the invoice. Reversing an existing deposit requires settlement privileges and creates a compensating journal against the original account. Reconcile separate payments and missing lot history first.
