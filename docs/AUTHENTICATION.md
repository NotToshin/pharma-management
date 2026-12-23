# Authentication and Sessions

There is no public signup. Accounts are `SystemUser` rows created by seed or by a super admin at `POST /api/rbac/users`. `Staff` and HR `Role` cannot log in. Login role is `SystemRole`.

Passwords are bcrypt hashes. The API never returns `passwordHash` or any session token. Unknown email and wrong password return the same `401`.

## Tokens

Signed in `backend/src/middlewares/token.ts`.

| Token | Env | Expiry | Claims |
|---|---|---|---|
| Access | `JWT_ACCESS_SECRET` | `JWT_ACCESS_EXPIRES_IN`, default `5m` | `sub`/`userId`, `email`, `role` (role **code**), `sessionId`, `iat`, `exp`, `iss`, `aud` |
| Refresh | `JWT_REFRESH_SECRET` | `JWT_REFRESH_EXPIRES_IN`, default `30d`, capped by the session's absolute expiry | `sub`/`userId`, `sessionId`, `tokenId`, `iat`, `exp`, `iss`, `aud` |

`iss` is `ak-pharma-api` and `aud` is `ak-pharma-web`; `verify` enforces both. `JWT_SECRET` is no longer read.

The access token authorizes every API request. The refresh token never authorizes a business endpoint by itself: it is read only inside `authGuard`, which uses it to mint a new access token and continues the original request.

## Sessions

Server-side sessions live in the `Session` collection, one row per login/device:

| Field | Meaning |
|---|---|
| `userId` | Owning `SystemUser` |
| `refreshTokenHash` | SHA-256 of the current refresh token |
| `previousRefreshTokenHash`, `previousValidUntil` | Short grace window for the token issued immediately before the current one |
| `expiresAt` | **Absolute** end of the session: login time + `SESSION_ABSOLUTE_DAYS` (default 30) |
| `userAgent`, `ipAddress` | Device metadata for auditing and support |
| `createdAt`, `lastUsedAt` | Login time and last accepted request |
| `revokedAt` | Set by logout, "revoke all", restricting the account, or refresh-token reuse |

Consequences:

* **Logging in on a second device does not kill the first.** Every login creates a new session.
* **Logout revokes only the current session.** `POST /api/auth/logout`.
* **"Sign out all devices"**: `POST /api/auth/sessions/revoke-all` keeps the caller's session and revokes the rest. Admins use `POST /api/rbac/users/:id/revoke-sessions` to revoke every session for an operator.
* **Restricting an account** (`status: "Restricted"`) revokes all its sessions and blocks login, refresh, and every guarded request.
* **Absolute limit**: refresh never extends `expiresAt`. On day 30 the operator signs in again even if active.
* Deleting an operator deletes their sessions.
* New session rows store `revokedAt: null` explicitly. Prisma/MongoDB does **not** match a missing field with `revokedAt: null`, so omitting it would make atomic rotation/revocation updates match zero rows. The auth test stub mirrors this MongoDB behavior.

## Transparent renewal (no client refresh call)

`authGuard` (`backend/src/middlewares/authGuard.ts`) runs on every business route:

1. If the access cookie is valid: verify signature/issuer/audience, then load the `Session` **with** its user, territory, role, and permissions in one Prisma include (`loadSessionWithUser`). Reject revoked/expired sessions and `Restricted` users. Authorization still comes from the database on every request; the access token's role claim is audit context only. `/api/auth/me` reuses the session already attached by the guard and performs no second session read.
2. If the access cookie is **expired** and a refresh cookie exists: rotate the refresh token (SHA-256 compare, atomic `updateMany`), set fresh cookies on the response, attach `req.user`, and continue the same request. The browser never sees a refresh endpoint.
3. If the access cookie is missing but a refresh cookie exists: same renewal path.
4. A **tampered/invalid signature** is `401` immediately; it is never downgraded into a refresh attempt.

Refresh rotation is single-use with a short race window:

* The current token rotates atomically.
* A request presenting the **immediately previous** token inside `REFRESH_GRACE_SECONDS` (default 45 s) is accepted **without rotating again**, so two tabs or several parallel requests cannot rotate each other out of the session. Only the winning response sets the new refresh cookie.
* Any older token is treated as re-use: that session is revoked and the request returns `401`.

There is no `/api/auth/refresh-token` endpoint any more. `apiFetch` makes no refresh call and has no 401 retry loop; a genuine `401` means the session is dead and the browser goes to `/login?expired=1`.

## Routes

Mounted once at `/api/auth`; the retired `/auth` alias is removed.

| Route | Guard | Result |
|---|---|---|
| `POST /api/auth/login` | public + rate limit | Sets `accessToken`, `refreshToken` (HttpOnly) and `ak_csrf`; returns `{ user, csrfToken }`. No token in JSON |
| `POST /api/auth/logout` | public | Revokes the refresh session if present, always `200`, clears every auth cookie |
| `GET /api/auth/me` | `authGuard` | `{ user, session: { id, expiresAt }, csrfToken }`; renews an expired access cookie transparently |
| `PATCH /api/auth/profile` | `authGuard` | Updates the caller's own `name` and/or Cloudinary `avatar` |
| `POST /api/auth/sessions/revoke-all` | `authGuard` | Revokes every **other** session for the caller |
| `POST /api/rbac/users/:id/revoke-sessions` | `authGuard` + super admin | Revokes every session for that operator |
| `POST /api/uploads/signature` | `authGuard` | Short-lived Cloudinary upload signature |

`POST /api/rbac/login` is removed.

## Cookies and deployment

| Cookie | Lifetime | Contents |
|---|---|---|
| `accessToken` | access TTL (default 5 min) | Access JWT |
| `refreshToken` | refresh TTL, never past the session's `expiresAt` | Refresh JWT |
| `ak_csrf` | session TTL | Double-submit CSRF token (readable, not a credential) |

Auth cookies use `httpOnly: true`, `secure: true`, `path: "/"`, and a request-derived `sameSite`: `"none"` when the browser `Origin` host differs from the API host, `"lax"` when they share a host (`shouldUseCrossSiteCookies`). `maxAge` comes from the signed token's `exp`, so changing either `JWT_*_EXPIRES_IN` value (or the absolute session limit) changes the cookie lifetime automatically. Token values never appear in a JSON body.

**Prefer same-site hosting.** Serve the API on a subdomain of the app's registrable domain, or proxy `/api` from the Next.js origin, so cookies are first-party and `SameSite=Lax` applies. Split `*.vercel.app` hosts must keep `SameSite=None`, which depends on the browser allowing third-party cookies (Safari, Firefox strict mode, and Chrome Incognito block them).

CORS uses an explicit allow-list (`config.cors.origins`, from `CORS_ORIGINS`) with `credentials: true`; a wildcard is never used. Local development defaults to `http://localhost:3000` and `http://127.0.0.1:3000`. Requests without an `Origin` header (server-to-server, curl) are allowed.

**CSRF.** Same-site deployments are protected by `SameSite=Lax`. When the API is cross-site, `csrfProtection` requires every unsafe request (`POST`/`PUT`/`PATCH`/`DELETE`) to echo the `ak_csrf` cookie in the `x-csrf-token` header. `apiFetch` sends it, and login/`me` return the token in the body so the app can hold it even though it cannot read the API host's cookie. Login and logout are exempt.

## Session helpers and limits

`setAuthSession` in `frontend/lib/auth.ts` stores only the non-sensitive profile returned by `/api/auth/me`:

| Store | Name | Contents |
|---|---|---|
| `localStorage` | `user`, `ak_user` | User JSON: id, name, email, role code, role name, `isSuperAdmin`, territory, avatar, permissions |

There are no `ak_session`/`ak_role`/`ak_rbac` flag cookies and no Next.js `middleware.ts` gate. The app shell calls `GET /api/auth/me` on boot, renders an optimistic cached profile while it resolves, and sends the browser to `/login?expired=1` when the API says the session is gone. `purgeLegacyClientTokens` still removes the retired cookies/tokens once, without reading them.

The Account Overview dialog updates the profile. A successful image upload is persisted immediately with `PATCH /api/auth/profile` as `{ avatar }`; **Save Changes** persists the display name as `{ name }`. Login, `me`, and profile responses include `avatar`. Each returned user is merged into the cached session user and broadcast with the `ak-user-updated` event. An avatar change is also copied to `Staff.avatar` for staff rows with the same email. The same dialog offers **Sign out others**, which calls `POST /api/auth/sessions/revoke-all`.

## Login protection

`loginRateLimit` counts failures per (IP, email) in the `LoginAttempt` collection: 5 failures lock that pair for 15 minutes (`429` + `Retry-After`), and a successful login clears the counter. Increments are atomic compare-and-set on `failures`, so every API instance shares the same counters (the API runs on Vercel/serverless). Rows carry `expiresAt` for lazy cleanup; an optional Mongo TTL index can be created with `db.LoginAttempt.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 })`. The unique `LoginAttempt_key_key` index is **required** for correctness. If the running Prisma Client predates the model, local development may use an in-process Map with a warning; **production fails closed with 503** rather than silently weakening brute-force protection. Provisioned and updated passwords must be at least **12** characters (`PASSWORD_MIN_LENGTH`). The seed validates `SUPERADMIN_PASSWORD` (present, ≥ 12) before creating a Prisma client, and refuses `NODE_ENV=production`, so a mistaken run performs zero writes.

## Where checks live

| Check | File | What it does |
|---|---|---|
| Session | `backend/src/middlewares/authGuard.ts` | Cookie → token → DB session → DB user; renewal; attaches `req.user` and `req.session` |
| Super admin | same file | `requireSuperAdmin`: `SystemRole.code === "SUPER_ADMIN"` only |
| Administrator | same file | `requireAdministrator`: super admin plus `ADMIN` / `ADMINISTRATOR` role code or name; gates expense approval and settlement |
| Module action | same file | `requirePermission(moduleName, "read" \| "create" \| "edit" \| "delete" \| "specialGranted")`; module-name arrays accept the action on any listed module |
| Audit actor | `backend/src/middlewares/actorContextMiddleware.ts` | Transport facts only (IP/UA). Never reads `x-user-*`, never sets `req.user` |
| Row scope | `backend/src/services/dataScopeService.ts` | MIO ownership filter (below) |
| Page access | `frontend/components/app-shell.tsx` | Redirects a catalogued page the role cannot view to the first allowed module; 403 card only when no module is granted |
| Buttons | `frontend/components/permission-gate.tsx` | `userCan` in `frontend/lib/permissions.ts`. `view` maps to `read`. Cards use `overview:<key>` |
| Landing | `frontend/app/page.tsx`, `frontend/lib/permissions.ts` | `firstAccessibleRoute` returns the first sidebar-ordered route the role can view |

`authGuard` is applied at router level (`router.use(authGuard)`) in every router. The only public routes are `POST /api/auth/login` and `POST /api/auth/logout`, plus `GET /api/health` and `GET /api` (outside the routers). Current inventory: **218 mounted endpoints, 216 authenticated, 212 permissioned, 2 public, 4 auth-only account/upload routes, 0 unguarded**. `npm run test:routes` fails CI if a new route is added without a guard. Every shared picker route is permission-gated with an any-of module list; an empty-matrix role gets 403. The Payments settlement-account picker (`GET /api/payments/settlement-accounts`, plus the `/api/expense-vouchers` alias) additionally requires `requireAdministrator`; the shared `/api/account-ledger/accounts/options` picker no longer lists Payments.

Thirteen authenticated endpoints have no module permission by design:

| Endpoint | Why it is authentication-only |
|---|---|
| `GET /api/staff/options` | minimal staff picker: id, employee ID, name, department, territory, avatar, role name — **no salary, NID, address, phone or email** |
| `GET /api/clients/options` | minimal client picker: id, pharmacy name, phone, territory, MIO, status — **no credit limit/balance/licence**; MIO scope applies |
| `GET /api/inventory/options` | batch picker: id, brand/generic/SKU/batch, units, expiry, bin, **`unitPrice`** (needed by order/adjustment forms) — no valuation or margin |
| `GET /api/wholesalers/options` (and the `/api/procurement/orders/wholesalers/options` alias) | supplier picker: id + name only |
| `GET /api/account-ledger/accounts/options` | account picker: id, title, BANK/CASH category — **no balance, account number or institution** |
| `GET /api/territories` | assignment master used by every form; names/divisions only |
| `GET /api/roles` | HR job-title picker; names only |
| `GET /api/auth/me`, `PATCH /api/auth/profile`, `POST /api/auth/sessions/revoke-all` | self-service session/profile |
| `POST /api/uploads/signature` | signed Cloudinary upload; the saving form enforces its own module grant |

Full list/detail reads require the owning module's `read` grant: staff → `Staff Directory & Roles`, clients → `Pharmacy Clients`, inventory → `Stock Inventory`, wholesalers → `Wholesale Purchase Orders`, accounts/ledger → `Bank Accounts Ledger`. Payroll data is returned only by `/api/salary`; no staff endpoint selects `salaries`.

### Super admin

Super admin means exactly `SystemRole.code === "SUPER_ADMIN"`. It is derived in one place (`isSuperAdminCode`), serialized as `isSuperAdmin` on the auth user, and consumed by `requirePermission`, `requireSuperAdmin`, the RBAC page, and the client. There is no email match, hardcoded address, role-name contains, or module-grant fallback.

`requireSuperAdmin` gates the whole `/api/rbac` router. The legacy `SUPERADMIN` code is accepted only by `npm run auth:migrate`, which renames it (or merges it into an existing `SUPER_ADMIN` role). HR job titles are never allowed to mint a reserved code: `POST /api/roles` and `DELETE /api/roles/:id` reject `SUPER_ADMIN`/`SUPERADMIN` (finding F-02).

### Row-level data scope (MIO)

The four field-sales APIs authenticate, then scope rows to the caller in `backend/src/services/dataScopeService.ts`:

| Caller | Sees |
|---|---|
| `SUPER_ADMIN`, `ADMIN` / `ADMINISTRATOR` (code or name) | Every row |
| MIO (`MIO_FIELD`, `MIO`, or a role name containing "Medical Information") | Only rows owned by `SystemUser.name` |
| Every other role | Every row (unchanged; territory is still not an authorization grant) |

Ownership columns: `Order.assignedMio`, `Client.assignedMio`, `TerritoryTarget.mioName`, and `Doctor.assignedMio`. `Doctor.assignedMio` is explicit; the legacy `territoryAndMio` label (`"<territory> / MIO: <name>"`) still matches until `npm run doctors:backfill-mio` fills the column. Name matching trims, collapses whitespace, and ignores case.

Scoping applies to list counts and rows, `GET /orders/stats`, doctor/client detail reads, target options, and every mutation. An out-of-scope record returns `404`, not `403`, so its existence is not disclosed. MIO creates and edits are force-assigned to the caller's name; bulk imports skip rows owned by another MIO. Target achievement is the exception to the raw-order filter: it resolves each order's MIO through the shared attribution before applying the MIO owner scope, so legacy `General MIO`/`Unassigned` orders count for the same MIO on both the administrator and MIO screens.

The MIO role needs module grants to open the screens and create its rows. `POST /api/rbac/users` does not seed them; run `npm run permissions:mio-scope` in `backend` after creating or renaming the role. A role's cached `permissions` refresh on the next `/auth/me` or session renewal.

### Expense creator scope

The Payments / Expenses API uses a separate creator scope. Super administrators and `ADMIN` / `ADMINISTRATOR` roles see all vouchers; every other role, including MIO, sees only vouchers created by its `SystemUser.name` (`ExpenseVoucher.preparedBy`). List, metrics, detail, update, and delete enforce ownership; out-of-scope rows return `404`. Creator responses omit funding source, financial account, payment method, and cheque/reference fields, while creates stamp the authenticated actor rather than accepting a client `preparedBy` and always start in `Pending Approval`.

Approval and settlement are administrator-only: `POST /api/payments/:id/authorize` requires `Payments` read plus `requireAdministrator`, and the service repeats the check. The old Payments `specialGranted` action is retired. Settlement requires a selected financial account and records both approval and disbursement. See [BACKEND_ARCHITECTURE.md](./BACKEND_ARCHITECTURE.md#expense-creator-scope).

## Status codes

| Case | Status |
|---|---|
| Unknown email or wrong password | `401`, same message |
| Missing session cookies | `401 Authentication required…` |
| Invalid or tampered access token | `401 Invalid access token…` |
| Expired session, revoked session, reused refresh token | `401` |
| `Restricted` account | `403` |
| Role not a super admin on `/api/rbac` | `403` |
| Non-administrator expense approval or settlement | `403` |
| `requirePermission` action denied | `403` |
| CSRF token missing/mismatched (cross-site) | `403` |
| Too many login failures | `429` + `Retry-After` |
| Out-of-scope MIO row | `404` |
| Unknown route or method | `404 Route not found: <METHOD> <path>` (JSON, via the final catch-all) |

Throw these with `AppError` from the service or middleware. Do not send a custom error JSON from the controller.

## Secure endpoint pattern

```typescript
router.use(authGuard);

router.post(
  "/",
  requirePermission("Doctors List", "create"),
  validateBody(createDoctorSchema),
  createDoctor
);
```

`feature` in `<PermissionGate feature="Doctors List" action="create">` must match `backend/src/constants/moduleCatalog.ts`. Call the API with `apiFetch`.

## Schema and migration

This release is **additive**: it adds the `Session` and `LoginAttempt` models. `SystemUser.refreshTokenHash` is restored as an optional, deprecated field that the API never reads; a later cleanup release removes it. Production already has the `Session` and `LoginAttempt` collections (created empty by a partially applied push) but not their indexes, and the full `prisma db push` is blocked on duplicate `DeliveryCollection.receiptNo` values. Do **not** run `prisma db push` for the auth release.

Use the targeted auth-index script (dry-run is the default; production requires the explicit flag):

```sh
cd backend
npx prisma generate

# Read-only: verifies schema definitions, collection counts, index conflicts
npm run auth:indexes
# Writes only the four Session/LoginAttempt indexes, after backup + approval
npm run auth:indexes -- --apply --i-understand-production

# This release, inside the deploy window: normalize the legacy role only
npm run auth:migrate -- --rename-role
npm run auth:migrate -- --rename-role --apply --i-understand-production

# Later cleanup release, only after new sessions are proven in production:
npm run auth:migrate -- --cleanup-legacy-field
npm run auth:migrate -- --cleanup-legacy-field --apply --i-understand-production
```

The auth-index script prints before/after collection counts and verifies the four definitions from `prisma/schema.prisma`; it never runs `db push` and never touches other collections. The role script refuses a production-like database name unless `--i-understand-production` is passed, prints before/after collection counts, and merges a legacy role into an existing canonical role idempotently (users move first, grants are copied before legacy rows are deleted, so a re-run finishes a partial merge). Do not run `npm run seed` in production; it is guarded, and operators are provisioned through RBAC instead.

`DeliveryCollection.receiptNo` remains unique by design (one permanent invoice-register row per sales order). The blocking duplicate values are orphan historical rows; `npm run collections:fix-receipts` is a dry-run-only preview that proposes renumbering them without deleting or changing financial amounts. Do not apply it or run a full push until the business approves the preview.

Restart any running API process before `prisma generate` (Windows may lock the query-engine DLL). Existing sessions do not survive the deploy: every operator signs in once.
