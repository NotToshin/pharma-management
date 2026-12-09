# System Overview

Internal pharmaceutical ERP: warehouse stock, doctors and field force, pharmacy sales, procurement, treasury, payroll, RBAC, and an audit trail. No public storefront and no payment gateway.

Detail lives in [FRONTEND_GUIDELINES.md](./FRONTEND_GUIDELINES.md), [BACKEND_ARCHITECTURE.md](./BACKEND_ARCHITECTURE.md), [AUTHENTICATION.md](./AUTHENTICATION.md), and [UI_UX_GUIDELINES.md](./UI_UX_GUIDELINES.md).

## Stack

| Area | Implemented |
|---|---|
| Frontend | Next.js 16.3 App Router, React 19, TypeScript, Tailwind CSS v4, shadcn (`radix-nova`), Sonner, Recharts |
| Backend | Express 4, TypeScript, `tsx` in development |
| Data | Prisma 5, **MongoDB** (`backend/prisma/schema.prisma`) |
| Auth | JWT access and refresh tokens in HttpOnly cookies, bcrypt. See [AUTHENTICATION.md](./AUTHENTICATION.md) |
| Validation | Zod 4 |
| Spreadsheets | `xlsx` in the browser |

The root README says PostgreSQL. The Prisma datasource is MongoDB. `@supabase/supabase-js` and `@supabase/ssr` are unused dependencies.

UI `http://localhost:3000`. API `http://localhost:5000/api`. Pages call Express through `frontend/lib/api.ts`. There are no Next.js Route Handlers for the API.

`getApiUrl()` reads `NEXT_PUBLIC_API_URL`, falls back to `http://localhost:5000/api`, and always ends with `/api`. `apiFetch` sends `credentials: "include"` and the `x-user-*` audit headers, and refreshes on `401`. Tokens travel only in HttpOnly cookies; no client code reads or attaches one. Login uses plain `fetch` to `POST /api/auth/login`.

Business JSON from `sendResponse`: `{ success, statusCode, message, data, meta }`. `GET /health` and `GET /api/health` return `{ status, service, uptimeSeconds, timestamp }` instead.

`GET /api` returns a successful JSON status response with a link to `/api/health`; it does not check database connectivity. Unknown API paths return `404`.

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
| Security | `SystemUser`, `SystemRole`, `RolePermission`, `AuditLog` |

`SystemRole` is login security. HR `Role` is a job title on `Staff`. They are not the same, and a staff row is not a login.

`Territory` is the assignment master. Users, doctors, visits, staff, clients, orders, collections, wholesalers, zones, and targets link through `territoryId` / `territoryRef`; canonical name strings remain for display and exports. All assignment writes resolve against a master record. Geographic defaults and hardcoded options are removed. See [BACKEND_ARCHITECTURE.md](./BACKEND_ARCHITECTURE.md#territory-assignments) for API contracts and the existing-data backfill, and [FRONTEND_GUIDELINES.md](./FRONTEND_GUIDELINES.md#division-and-territory-selection) for linked dropdowns.

`Client` and `Order` have no foreign key. Orders store `pharmacyName` and their own `contactNo` for invoice contact information. New order creation and editing require a contact number; older orders without it fall back to the client's phone on invoices. Collections store `orderId` and `invoiceNo` as strings. `Product` has many batches. `FinancialAccount` has debit and credit journal rows. `AuditLog` optionally points at `SystemUser`.

`SystemUser.avatar` stores the operator's Cloudinary profile picture URL. The browser requests a backend signature and uploads the image directly; the secure URL is persisted through `PATCH /api/auth/profile`. The profile display name is saved through the same endpoint. Login, refresh, and profile responses return `avatar`.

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

`RolePermission` stores `read`, `create`, `edit`, `delete`, optional `specialAction` / `specialGranted`, and `overviewGrants` for summary cards. Overview grants only choose cards inside a page the role can read; they never grant the page itself. Seed creates `SystemRole` code `SUPERADMIN`. Who passes checks, and which routes call `requireAuth`, is in [AUTHENTICATION.md](./AUTHENTICATION.md). RBAC user and role routes and territory master creation require a token. Doctor, client, order list/stats, and target routes authenticate and apply the MIO row scope; most other business routes still do not.

## Workflows

- **Territory management.** Territory Sales Breakdown includes a searchable, paginated master list with create, edit, status, and delete controls governed by its CRUD permissions. Renames synchronize linked labels transactionally; referenced territories are marked **In use**, cannot be deleted, and can instead be made inactive. The delete API returns the blocking relation counts. All mutations are audited. Existing target-screen territory creation remains available with Target Vs Achievement create permission.
- **MIO data scope.** Orders, pharmacy clients, doctors, and quota targets are owned by the MIO name in `assignedMio` / `mioName` (`Doctor.assignedMio`, parsed from the legacy `territoryAndMio` label for old rows). A `MIO_FIELD` (or "Medical Information") login sees only rows owned by its `SystemUser.name`; super administrators and administrators see all. Server writes force the owner, lists/stats/detail reads filter, and out-of-scope mutations return 404. `npm run permissions:mio-scope` opens the four field screens for the role (read; create on clients and orders), and `npm run doctors:backfill-mio` fills the doctor owner. See [AUTHENTICATION.md](./AUTHENTICATION.md#row-level-data-scope-mio).
- **Doctors.** Unique `bmdcRegNumber`. Create via `POST /api/doctors`. Excel import is parsed in the browser and posted as JSON to `/api/doctors/bulk-import`. No multipart upload.
- **Visit logs.** `DoctorVisitLog` stores practitioner and MIO names as strings and links to `Territory`. No foreign key to `Doctor` or `Staff`.
- **Sales.** `orderService` numbers orders `SO-2026-####` and challans `DC-2026-####` inside a transaction. Default status `FEFO Allocated`. Creation allocates stock in the same transaction using one candidate-batch query, in-memory FEFO allocation, and an atomic decrement per touched batch; attribution reads are scoped to the order and the audit event is written after commit. Cancellation restores stock. `paymentStatus` is `UNPAID`, `PARTIALLY_PAID`, or `PAID` from `paidAmount` versus `orderValue`. Orders match clients by name. Each order's Actions menu offers Edit Order, reusing the booking form and opening the saved order in the printable preview. Invoice Preview has no editing controls. The authenticated edit endpoint recalculates totals and reconciles quantity differences and receivables transactionally while preserving document numbers. Ambiguous historical batch returns require reconciliation; payment and cancelled-order safeguards are described in the backend guide.
- **Collections.** Saving a sales order creates one permanent `DeliveryCollection` invoice row in the same transaction. It is In Hand (`Pending Vault Clearance`) with the full invoice amount outstanding as due. Existing orders can be registered with `npm run collections:backfill` (`--apply` writes). The Collections page lists invoices with All / In Hand / Deposited tabs; In Hand and Due rows can be edited (unique invoice number, active pharmacy client, MIO, calendar date, amount, notes) and selected for settlement. Settlement uses a separate amount field per selected invoice: the full amount marks it Deposited, while a lower amount records the deposit and marks the invoice Due with the remaining balance available for later settlement. Each settlement posts a treasury deposit and journal inflow and credits the selected account. Legacy receipts linked by `orderId` are converted to invoice-register rows by the backfill; unlinked legacy rows remain excluded. There is no create/delete collection action. Deposited invoices, and invoices with any deposited amount, block order cancellation or total/pharmacy changes until finance reconciles. The Sales Orders row action opens the register filtered by invoice.
- **Profit and loss.** `/finance/profit-loss` is a read-only management-accounts view under Accounts & Cash. It reports non-cancelled order revenue, estimated batch-cost COGS with a disclosed fallback, disbursed operating expenses, accrued payroll (including pending slips), and approved stock write-offs. The page includes previous-period comparison, a rolling 12-month trend, statement, expense mix, territory profitability, top clients, and Excel export. Tax, depreciation, interest, and financing costs are outside the current model.
- **Procurement.** `PurchaseOrder` statuses: `Draft`, `Submitted`, `Approved`, `Partially Received`, `Received`, `Cancelled`. Receipt creates `Product`, `ProductBatch`, and `InventoryBatch` in one transaction. `productBatchService` mirrors batch quantity. A purchase discount is spread across the received unit cost, and stock valuation uses that net cost.
- **FEFO.** `calculateFefoMeta` in `inventoryService.ts`: ≤0 Expired, 1–60 Near Expiry, 61–180 Priority Out, otherwise Healthy. A bin containing `quarantine`, `[QUARANTINE]`, or starting with `Q-` is quarantined. `GET /api/inventory/movements` lists each medicine's purchase receipts, boxes sold, and stock adjustments with quantity and price.
- **Stock adjustments.** Write-off, quarantine transfer, count discrepancy, or inward correction. SKU and batch are strings. Adjustment value uses the discounted purchase cost when the batch still carries the pre-discount price.
- **Treasury.** `FinancialAccount.category` is `BANK` or `CASH`. `JournalTransaction.flowType` is `INFLOW`, `OUTFLOW`, `TRANSFER`, or `LOAN`. Balance changes run inside `prisma.$transaction` in the ledger, collection, payment, and settlement services. Editing a posted expense reverses the previous outflow and writes the revised amount, date, payee, and account onto the same bank-ledger line. Creating an account with an opening balance, or editing its balance, posts a journal entry instead of silently changing the number. Each account has a details statement page showing every journal transaction that credits or debits it, including opening balances and adjustments. An account linked to any business transaction, collection, expense voucher, or settlement cannot be deleted; opening-balance entries are removed with the account. `ExpenseVoucher` is the payments screen (TDS/VDS, line items). The expense page records staff welfare, facilities, regulatory, and general expenses. Wholesale settlements and doctor gift expenses are left off that page, including its form, filters, and register. Staff Welfare accepts a tax percentage and a VDS rate. `PartySettlement` allocates incoming or outgoing payments. Supplier payment creation filters the selected supplier's open purchase memos and applies the amount only to the memos that are checked. `TreasuryDeposit` is a cash or bank drop. No bank API.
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
| `JWT_SECRET` | Yes | Loaded at startup. Signing uses the two secrets below |
| `JWT_ACCESS_SECRET` | Yes | Access token |
| `JWT_REFRESH_SECRET` | Yes | Refresh token |
| `JWT_ACCESS_EXPIRES_IN` | No | Default `5m` |
| `JWT_REFRESH_EXPIRES_IN` | No | Default `30d`. Session cookies follow the signed token expiry |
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

Node.js 20+ and MongoDB. From `backend`: `npm install`, `npx prisma generate`, `npx prisma db push`, `npm run seed`, `npm run dev`. From `frontend`: `npm install`, `npm run dev`. Schema sync is `db push`, not SQL migrations. Seed credentials stay in `backend/prisma/seed.ts` and the root README.

Maintenance scripts in `backend`: `npm run permissions:mio-scope` opens the MIO screens (read on Doctors List, Pharmacy Clients, Sales Orders, Target Vs Achievement; create on the two sales modules; edit stays as configured), and `npm run doctors:backfill-mio` fills `Doctor.assignedMio` from legacy territory/MIO labels.

`npm run typecheck` is the real TypeScript check. `frontend/next.config.ts` sets `typescript.ignoreBuildErrors: true`. Backend production is `tsc` then `node dist/server.js`. The API on Vercel enters through `backend/api/index.ts` and `backend/vercel.json`. CORS uses an explicit origin allow-list with credentials enabled, so `CORS_ORIGINS` must be set when the frontend is deployed. No frontend hosting project or CI workflow is defined in this repo.

## Change these together

- Order stock updates and client names are not foreign keys.
- Collection, voucher, ledger, and settlement amount changes must stay inside the existing transactions.
- A new permission module must be added to `ALL_SYSTEM_MODULES` and `frontend/lib/permissions.ts` `ROUTE_FEATURES` with the same string.
- Do not merge `SystemRole` and HR `Role`.
