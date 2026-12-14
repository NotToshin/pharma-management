# AK Pharma — Authentication & Authorization Report

**System:** AK Pharma Management System (Next.js 16 App Router + Express + Prisma/MongoDB)
**Scope:** login, access/refresh tokens, role-based access control (RBAC), module permissions, super-admin access, and the route coverage between them
**Revision:** `26f70d2` (2026-12-09)
**Report date:** 12 December 2026
**Method:** source inspection of every auth-relevant file (backend middlewares, auth/RBAC routes, controllers, services, Prisma schema, frontend middleware, API client, permissions library, app shell, sidebar, RBAC page) plus a computed audit of all 151 API route declarations.

> This is the single consolidated view. The normative per-layer docs remain `docs/AUTHENTICATION.md`, `docs/BACKEND_ARCHITECTURE.md`, and `docs/FRONTEND_GUIDELINES.md`; this report explains how they combine, and where the implementation diverges from them.

---

> **Status after remediation (branch `feat/auth-security-hardening`):** this document is the pre-fix audit that drove the work. Findings F-01 to F-12 are addressed in code; current behavior, the session design, and the final route counts are documented in [AUTHENTICATION.md](./AUTHENTICATION.md). Keep this report as the before-state record, not as a description of the running system.

---

## 1. Executive summary

The system has a **well-designed authentication core** and a **partially-enforced authorization layer**. The token design is genuinely strong for a browser application: JWTs exist only in HttpOnly cookies, refresh tokens rotate and are stored as SHA-256 hashes, the API re-reads the user's role from the database on every authenticated request, and the React app never touches a token. Nothing in the frontend can leak a JWT because it never receives one.

The weakness is **coverage, not design**. Only **49 of 151 API route declarations (32%) authenticate**, and many that do stop at "is logged in" without checking the module permission. Two findings are critical: the statutory audit trail can be read and **deleted anonymously**, and an unauthenticated request can create a `SUPERADMIN` system role. A third structural issue is that "super admin" is defined **four different ways in four different places**, so the same account can be a super admin to the UI, a module-scoped user to one endpoint, and an ordinary user to another.

### Scorecard

| Area | Rating | Basis |
|---|---|---|
| Password storage | **Good** | bcrypt, 12 rounds, hash never serialized |
| Token handling | **Strong** | HttpOnly + Secure cookies, no JS access, no `Authorization` fallback |
| Refresh lifecycle | **Good** | Rotation, hashing, single-flight client refresh, tab-race handling |
| Session revocation | **Fair** | Refresh revoked on logout; access token lives up to 5 min more |
| RBAC data model | **Good** | 21-module catalog, per-module CRUD + special + overview grants |
| Server-side route coverage | **Weak** | 102 of 151 endpoints unauthenticated |
| Module-permission enforcement | **Weak** | 20 `requirePermission` call sites — 41% of protected routes |
| Super-admin determination | **Fragile** | 4 conflicting definitions, one keyed on email text |
| Audit-trail integrity | **Critical** | Anonymous read/delete; actor identity trusted from headers |
| Brute-force resistance | **Absent** | No rate limit, lockout, MFA, CAPTCHA |
| Browser hardening | **Weak** | No CSP/Helmet/HSTS; `ignoreBuildErrors: true` |
| Deployment posture | **Conditional** | Split-host setups depend on third-party cookies |

### Top five actions

1. Put `requireAuth()` on every router (`router.use(requireAuth())`) and close the anonymous audit-log and HR-role endpoints today.
2. Remove the `SUPERADMIN` code-generation path from unauthenticated role creation.
3. Collapse super-admin detection into one database flag consulted by every layer.
4. Make the client fail **closed** when a permission matrix is empty, and stop deriving privilege from email text.
5. Add login rate limiting and a password policy before exposing the system beyond the internal network.

---

## 2. How the pieces fit

```
┌──────────────────────────── Browser (Next.js 16) ────────────────────────────┐
│                                                                              │
│  Page request ──► middleware.ts ──► ak_session cookie? ──no──► /login        │
│                        │ yes                                                 │
│                        ▼                                                     │
│  AppShell ──► cached profile in localStorage ? ──no──► refreshSession()      │
│                        │ yes                                │  (cookie)      │
│                        ▼                                    ▼                │
│  userCan() / PermissionGate / sidebar        POST /api/auth/refresh-token    │
│  (UI only — never trusted)                                                   │
│                        │                                                     │
│                        ▼                                                     │
│  apiFetch()  credentials:"include"  +  x-user-* audit headers                │
└────────────────────────┬─────────────────────────────────────────────────────┘
                         │  accessToken + refreshToken (HttpOnly, Secure)
                         ▼
┌──────────────────────── Express API ────────────────────────────────────────┐
│  cors (allow-list, credentials) → express.json → cookieParser                │
│  actorContextMiddleware   (audit actor; does NOT reject)                     │
│        │                                                                     │
│  requireAuth(...roles)    (JWT verify → DB user → status → role check)       │
│        │                                                                     │
│  requirePermission(module, action)   (superadmin bypass, else matrix)        │
│        │                                                                     │
│  Zod validate → controller → service (resolveDataScope) → Prisma/MongoDB     │
└─────────────────────────────────────────────────────────────────────────────┘
```

Two rules hold the design together:

* **The API is the only authority.** Page guards and permission gates are UX. A forged `ak_session` cookie opens a page but cannot satisfy `requireAuth`.
* **Tokens are never JSON.** Login, refresh, and `POST /api/rbac/login` set cookies and return only `{ user }`. No code path returns a JWT in a response body.

Both rules are true today. The risk is that rule one is moot on the 102 endpoints that never call `requireAuth`.

---

## 3. Identities and roles

| Model | Purpose | Can log in? | Used for authorization? |
|---|---|---|---|
| `SystemUser` | Operator login account: email, bcrypt hash, status, `roleId`, territory, avatar, `refreshTokenHash` | **Yes** | Yes — this is the subject |
| `SystemRole` | Security role: `code` (unique), `name`, `isSystemDefault` | — | **Yes** — `code` drives every check |
| `RolePermission` | One row per role × module: `read`/`create`/`edit`/`delete`, `specialAction`, `specialGranted`, `overviewGrants` | — | **Yes** — the permission matrix |
| `Role` | HR job title with a legacy `permissions String[]` (e.g. `["ALL_ACCESS"]`) | No | **No** — but it is dual-written with `SystemRole` (see F-02) |
| `Staff` | HR directory record; may carry `roleId` (job title) | No | No |

The separation of `SystemRole` (login security) from `Role` (HR job title) is the intended model and is documented in `AGENTS.md`. In practice the RBAC service keeps them in sync: creating a corporate `Role` also creates or reuses a `SystemRole` whose code is derived from the name (`generateCode` in `backend/src/services/rbacService.ts`). That bridge is where the critical finding in §10 originates.

There is **no self-registration**. Accounts exist only through `npm run seed` or `POST /api/rbac/users` (super admin). Passwords are never returned; `passwordHash` and `refreshTokenHash` are not in any serializer.

---

## 4. Authentication

### 4.1 Login

`POST /api/auth/login` (also mounted at `POST /auth/login`)

1. `validateBody(loginSchema)` requires an email and a non-empty password.
2. `authService.login` lowercases/trims the email and loads `SystemUser` with `role.permissions` and `territoryRef`.
3. Unknown email → `401 Invalid credentials…`; wrong password (bcrypt compare) → the **same** `401`. No account enumeration.
4. `status === "Restricted"` → `403` before the password check.
5. Access token is signed with `JWT_ACCESS_SECRET`, payload `{ userId, email, role: role.code }`, TTL `JWT_ACCESS_EXPIRES_IN` (default **5m**).
6. Refresh token is signed with `JWT_REFRESH_SECRET`, payload `{ userId, tokenId: <uuid> }`, TTL `JWT_REFRESH_EXPIRES_IN` (default **30d**).
7. SHA-256 of the refresh token is written to `SystemUser.refreshTokenHash`. **One active refresh token per account**, so a second login silently ends the first session's ability to refresh.
8. `lastLogin` is formatted in `Asia/Dhaka`; audit event `Operator Authenticated` is written to module `RBAC Security`.
9. Response: both cookies set, body `{ user }` with `id, name, email, role (code), roleName, territory, avatar, permissions[]`. **No token in JSON.**

Cookie attributes (`backend/src/middlewares/token.ts`):

| Attribute | Value |
|---|---|
| `httpOnly` | `true` |
| `secure` | `true` |
| `sameSite` | `"none"` if the browser `Origin` host ≠ API host, else `"lax"` |
| `path` | `/` |
| `maxAge` | derived from the signed token's own `exp`, not a hardcoded value |

The `sameSite` decision is request-derived (`shouldUseCrossSiteCookies`) rather than `NODE_ENV`-derived, which is the correct call for split Vercel deployments. The trade-off is explicit in the docs: `SameSite=None` cookies are third-party cookies, and Safari/Firefox strict mode/Chrome Incognito block them regardless.

Browser side, `setAuthSession({ user })` writes only non-sensitive state:

| Store | Name | Life | Contents |
|---|---|---|---|
| Cookie | `ak_session` | 30 d | `"true"` — read by Next middleware |
| Cookie | `ak_role` | 30 d | role text |
| Cookie | `ak_rbac` | 30 d | `"true"` if super admin or holder of an RBAC-module grant |
| localStorage | `user`, `ak_user` | until logout | full user JSON incl. `permissions` |

A one-way `purgeLegacyClientTokens()` deletes the retired `accessToken`/`refreshToken`/`token`/`ak_token` cookies and localStorage keys without ever reading them.

### 4.2 Access token anatomy

| Property | Value | Consequence |
|---|---|---|
| Algorithm | HS256 (`jsonwebtoken` default) with `JWT_ACCESS_SECRET` | Symmetric; secret compromise forges any user |
| Claims | `userId`, `email`, `role`, `iat`, `exp` | No `iss`, `aud`, `jti`, `sub` |
| Transport | `accessToken` cookie **only** | No `Authorization` header path exists |
| Verification | `jwt.verify` in `requireAuth` | Expired → 401 "refresh"; invalid → 401 "log in again" |
| Authorization input | **DB re-read** of user + role + permissions | A stale `role` claim cannot grant access |
| Revocation | None | Valid until `exp` (≤ 5 min) even after logout/restrict |

The DB re-read is the single most important design decision here: role edits, permission-matrix saves, and `Restricted` status take effect on the **next protected request**, not at the next login. It costs one extra query per authenticated request (and `actorContextMiddleware` already did one, so protected calls do two lookups).

`req.user` is typed as `SystemUser & { role: SystemRole & { permissions: RolePermission[] } }` in `backend/src/types/express.d.ts`.

### 4.3 Refresh, rotation, and the sliding session

`POST /api/auth/refresh-token` reads **only** `req.cookies.refreshToken`; any request body is ignored.

1. Missing/empty → `401`.
2. `verifyRefreshToken` → invalid/expired `401`.
3. Load user + role + permissions → missing user `401`; `Restricted` `403`.
4. `refreshTokenHash` null (logged out) → `401`.
5. `compareTokenHash` = SHA-256 + `crypto.timingSafeEqual` → mismatch `401`.
6. Issue **new access and new refresh** token, overwrite the hash, return fresh `{ user }`.

Consequences worth knowing operationally:

* **Single-use refresh tokens.** The old one is dead the moment a new one is issued.
* **Sliding 30-day session.** Any activity that triggers a refresh extends it; an operator who returns at least monthly never re-authenticates.
* **No reuse detection / token families.** A replayed old refresh token simply fails; it does **not** revoke the currently active session. An attacker who steals a refresh token and races the legitimate client causes a logout, not an alarm.
* **Role changes propagate on refresh**, because the response re-serializes the current DB permissions.

### 4.4 Silent refresh in the browser

`apiFetch` (`frontend/lib/api.ts`) is the only client transport:

* `credentials: "include"` on every request; never builds an `Authorization` header.
* Sends `x-user-email`, `x-user-name`, `x-user-role` for **audit attribution only**.
* On `401` (and not an auth call): `refreshSession()` → retry the original request once.
* `refreshInFlight` guarantees one rotation for concurrent 401s; `sessionVersion` lets a request whose 401 was caused by another tab's rotation skip a second rotation.
* Refresh `401` → wait 250 ms, retry once (covers the two-tab rotation race); still failing → clear client flags and hard-navigate to `/login?expired=1&from=…`.

The 250 ms retry is a pragmatic fix for a real race, and it is documented rather than accidental.

### 4.5 Logout

`POST /api/auth/logout` uses the refresh **cookie** only.

* Invalid/expired cookie still returns `200` and clears `accessToken`, `refreshToken`, and the legacy `token` cookie with matching options.
* Valid cookie → `refreshTokenHash = null` and audit event `Operator Session Terminated`.
* The access token is **not** revoked server-side; it remains usable for up to 5 minutes. No denylist exists.
* Client: `clearAuthSession()` removes flags/localStorage, then a full navigation to `/login`.

### 4.6 Boot sequence

1. Next middleware sees `ak_session=true` and lets the page through (otherwise `/login`, preserving `from`).
2. `AppShell` renders "Authenticating secure session…", purges legacy tokens, then:
   * cached profile exists → render immediately;
   * otherwise `refreshSession()` → render, or hard-navigate to `/login?expired=1`.
3. `/login?expired=1` is special-cased in middleware: it deletes `ak_session`, `ak_role`, `ak_rbac`, and the legacy aliases so a stale flag cannot bounce the browser back.

### 4.7 Profile updates

`PATCH /api/auth/profile` (`requireAuth()`) accepts `{ name?, avatar? }`, updates only supplied fields, validates the avatar is a Cloudinary `https://res.cloudinary.com/.../image/upload/...` URL, syncs `Staff.avatar` for matching emails, writes audit event `Operator Profile Updated`, and returns the refreshed user. The client merges it via `updateStoredUser()` and fires `ak-user-updated` so the header/sidebar re-render without a reload.

---

## 5. Authorization

### 5.1 Three enforcement layers

| Layer | Mechanism | Protects | If bypassed |
|---|---|---|---|
| Page (edge) | `frontend/middleware.ts` + `ak_session` (and `ak_role`/`ak_rbac` for `/settings/rbac`) | Which page renders | User sees a page; API still refuses (for protected routes) |
| UI (client) | `userCan`, `PermissionGate`, sidebar filter, app-shell redirect | Buttons, dialogs, cards, menu items | User sees a control and gets `403` from the API |
| API (server) | `requireAuth`, `requirePermission`, `resolveDataScope` | Data and mutations | **Full compromise** — nothing else checks |

Only the third layer is a security boundary. The first two are described accurately in the code comments as UX.

### 5.2 The RBAC model

`backend/src/constants/moduleCatalog.ts` defines **21 modules**, each with a route, category, allowed matrix actions, an optional special action, and Dashboard/summary card keys:

| # | Module | Route | Matrix actions | Special action |
|---|---|---|---|---|
| 1 | Dashboard | `/dashboard` | — (overview only) | — |
| 2 | Target Vs Achievement | `/analytics/targets` | CRUD | Re-allocate Quotas |
| 3 | Territory Sales Breakdown | `/analytics/territories` | CRUD | Export Analytical Raw Data |
| 4 | MIO Zone Allocation | `/field-force/zones` | CRUD | Re-assign Territory Boundaries |
| 5 | Doctors List | `/doctors/database` | CRUD | BMDC Verification Bypass |
| 6 | Doctor Visit Logs | `/field-force/visit-logs` | CRUD | Audit MIO Geo-stamp |
| 7 | Stock Inventory | `/inventory/ledger` | CRUD | Quarantine / Write-off Batch |
| 8 | Stock Adjustments | `/inventory/adjustments` | R, C, D | Authorize Discrepancy Write-offs |
| 9 | Sales Orders | `/logistics/orders` | CRUD | Override Credit Hold |
| 10 | Pharmacy Clients | `/sales/clients` | CRUD | Approve Credit Line Expansion |
| 11 | Treasury Overview | `/finance/overview` | R | Authorize Bank Release |
| 12 | Profit & Loss | `/finance/profit-loss` | R | — |
| 13 | Bank Accounts Ledger | `/finance/bank-ledger` | CRUD | Electronic Fund Transfer |
| 14 | Delivery Cash Collections | `/finance/collections` | CRUD | Force Cash Vault Clearance |
| 15 | Supplier Payments | `/finance/supplier-payments` | R, C, D | Disburse Supplier Settlement |
| 16 | Wholesale Purchase Orders | `/procurement/orders` | CRUD | Approve Multi-tier PO |
| 17 | Payments | `/finance/payments` | CRUD | Authorize Cheque Sign-off |
| 18 | Staff Directory & Roles | `/hr/staff-directory` | CRUD | Issue Appointment Letters |
| 19 | Salary | `/hr/salary` | CRUD | Authorize Salary Advice |
| 20 | Role Permissions (RBAC) | `/settings/rbac` | CRUD | Modify Master Security Matrix |
| 21 | Audit Logs (21 CFR Compliant) | `/settings/audit-logs` | R, C | Cryptographic Ledger Export |

Storage: `RolePermission` is unique on `(roleId, module)` and carries `read/create/edit/delete/specialGranted` plus `overviewGrants Json`. Card visibility is packed into `specialAction` as `{"v":1,"grants":{…}}` to avoid a schema migration (`packOverviewGrants` / `unpackOverviewGrants`).

`GET /api/rbac/roles` calls `syncModuleCatalog()` on every read, which renames legacy module names, deletes 11 deprecated modules, and backfills missing rows for every role (super roles get full grants; other roles get `read` on Dashboard only). A **newly created role therefore starts with Dashboard-only visibility** until an admin saves the matrix.

### 5.3 Server-side checks

**`requireAuth(...allowedRoles)`** — `backend/src/middlewares/requireAuth.ts`

```
cookie accessToken present?            no  → 401 "Access token missing"
jwt.verify                             bad → 401 "Invalid access token"
                                      exp  → 401 "Access token expired"
DB SystemUser by id (+role+permissions) none → 401
status === "Restricted"                     → 403
if allowedRoles.length > 0:
    normalize both sides: uppercase, strip spaces/underscores
    match role.code OR role.name
    OR both sides contain "SUPERADMIN"
    OR (allowedRoles mentions SUPERADMIN and user can read|create|edit
        a module whose name contains "role permission" or "rbac")
    otherwise                               → 403
req.user = user; audit context = user
```

**`requirePermission(module | modules[], action)`**

```
no req.user                            → 401
role.code ∈ {SUPER_ADMIN, SUPERADMIN}  → next()   (bypass)
matrix row with module name match (case-insensitive)
       and action flag truthy          → next()
otherwise                              → 403 "You do not have permission to <action> <module>"
```

An array of modules means "that action on **any** listed module" (used by territory creation: `["Target Vs Achievement", "Territory Sales Breakdown"]`).

Two asymmetries to note: the `requirePermission` bypass is **code-only**, while `requireAuth("SUPER_ADMIN")` also matches role **names** and the RBAC-module fallback. So a role named "Super Administrator" but coded `OPS` can reach `/api/rbac/*` without being able to bypass module checks elsewhere.

### 5.4 Client-side checks

`frontend/lib/permissions.ts` mirrors the catalog:

* `ROUTE_FEATURES` maps 21 route prefixes to module names, longest prefix first.
* `normalizeModuleName` lowercases and strips punctuation; `LEGACY_ALIASES` keeps old module names working.
* `userCan(user, feature, action)`:
  1. no user → `false`;
  2. `isUserSuperAdmin(user)` → `true`;
  3. `permissions.length === 0` → **`true`** (fail-open);
  4. find the row; no row → `false`;
  5. `overview:<key>` → requires `read` and the specific card grant;
  6. Dashboard `view` → requires `read` (a card grant alone never opens the page);
  7. otherwise map `view→read`, `create/edit/delete/special` and return the flag.

`usePermission()` re-reads the stored user on mount and on `ak-permissions-updated` / `storage` events, so a matrix save in another tab propagates. `PermissionGate` renders `fallback` (default `null`) while `!ready`.

Coverage: **20 of 28 pages** use `PermissionGate` (372 occurrences), gating create/edit/delete/special buttons and every summary card. The sidebar hides modules the role cannot view (`canAccessRoute`), and `AppShell` enforces page-level access:

* denied page + another accessible module → `router.replace(firstAccessibleRoute)`;
* denied page + no accessible module → 403 card with sign-out;
* unknown path → allowed.

Landing is resolved, not hardcoded: `resolveLandingRoute(user, from)` keeps the originally requested page when allowed, otherwise `firstAccessibleRoute` (sidebar order, Dashboard first).

### 5.5 Page-level middleware

`frontend/middleware.ts`:

* skips `/_next`, `/api`, and any path containing a dot;
* `/` requires `ak_session`, else `/login`;
* `/login` with a session → `/` (unless `expired=1`, which clears the flags);
* any other path without `ak_session` → `/login?from=…`;
* `/settings/rbac` additionally requires super-admin role text **or** `ak_rbac=true`, else `/dashboard?unauthorized=rbac` (note the hardcoded destination — a role without Dashboard access is then re-routed by the app shell).

Because the flags are plain, script-writable cookies, this layer is bypassable by anyone with browser devtools. That is acceptable only because the API is supposed to be authoritative — which is exactly why the 102 unprotected routes matter so much.

### 5.6 Row-level scope (MIO)

`backend/src/services/dataScopeService.ts` adds a second, orthogonal authorization dimension on the four field-sales read/write APIs:

| Caller | Rows visible |
|---|---|
| `SUPERADMIN`/`SUPERADMINISTRATOR`/`ADMIN`/`ADMINISTRATOR` (code or name) | all |
| MIO (`MIO`, `MIO_FIELD`, or name containing "Medical Information") | only rows owned by `SystemUser.name` |
| any other role | all |

Ownership columns: `Order.assignedMio`, `Client.assignedMio`, `TerritoryTarget.mioName`, `Doctor.assignedMio` (legacy `territoryAndMio` fallback). Matching trims, collapses whitespace, ignores case. Out-of-scope rows return **404**, not 403, so existence is not disclosed. Creates/edits are force-assigned to the caller; bulk imports skip other owners' rows. The client locks the MIO selector for UX only.

Note that this layer recognises `ADMIN`/`ADMINISTRATOR` while `requirePermission` does not — another inconsistency in role semantics (see F-04).

---

## 6. Super admin: what it actually means

There is no `isSuperAdmin` column. Super-admin status is inferred in four places, with four different rules:

| # | Location | Rule | Effect |
|---|---|---|---|
| 1 | `requirePermission` (`requireAuth.ts:141`) | `role.code` is `SUPER_ADMIN` or `SUPERADMIN` | Bypasses all 21 module checks |
| 2 | `requireAuth("SUPER_ADMIN")` (`requireAuth.ts:67-95`) | role code **or name** equals the string after stripping `_`/spaces, **or** contains `SUPERADMIN`, **or** the user can read/create/edit a module containing `role permission`/`rbac` | Access to all `/api/rbac/*` role & user administration |
| 3 | `isUserSuperAdmin` (`frontend/lib/auth.ts:145`) | email contains `superadmin`, **or** email is `toshin@akpharma.com`, **or** role text contains `SUPERADMIN`/`SUPERADMINISTRATOR` | Full UI: `userCan` returns true for every module and action |
| 4 | RBAC page cookie (`setAuthSession` → `ak_rbac`) | super admin **or** any RBAC-module grant | Renders `/settings/rbac` |

Practical consequences:

* **Provisioning a super admin** = create a role whose code is `SUPERADMIN` (the seed does this and grants all 21 modules) and assign it via `POST /api/rbac/users`. Because of rule 1, the module grants are not even required for API access — the bypass alone is enough.
* **Demotion is immediate for protected APIs.** Changing the user's `roleId` takes effect on the next request (DB re-read). Their existing access token still carries the old `role` claim, but nothing authorizes from it.
* **Restriction** (`status: "Restricted"`) blocks login, refresh, and every `requireAuth` route immediately — but **not** the 102 unauthenticated routes, which never look at `status`.
* **Last-super-admin protection exists only for role change and delete.** `updateUser` refuses to move the last active super admin to a non-super role; `deleteUser` refuses to delete the sole super-admin account. `toggleUserStatus` has **no** such guard, so the only super admin can be restricted and RBAC becomes unreachable from the UI (recovery requires the seed script or direct DB access).
* **Admin-created names are privileged input.** Any role whose code or name normalizes to include `SUPERADMIN` gains rule 2. Combined with rule 3's email substring check, a user such as `superadmin.contractor@…` gets the whole UI regardless of their actual role — and then receives `403`s from the API they cannot see coming.

**Recommended model:** one explicit `SystemRole.isSuperAdmin` boolean (or a `SystemUser.isSuperAdmin` flag), consulted by `requirePermission`, `requireAuth`, the client `userCan`, and the RBAC page guard. Nothing should infer privilege from an email address or a display name.

---

## 7. Permission matrix in practice

### 7.1 How an admin assigns access

1. Super admin opens `/settings/rbac` (page guard: super-admin role text or the `ak_rbac` cookie).
2. `GET /api/rbac/roles` → all roles with their matrix and user counts.
3. Toggle read/create/edit/delete/special and Dashboard cards → `PUT /api/rbac/roles/:id/permissions` (Zod-validated array; deprecated modules filtered).
4. `POST /api/rbac/users` provisions an operator with name, email, password (≥ 6 chars), role code, territory ID.
5. `PUT /api/rbac/users/:id` edits name/role/territory/password (email immutable); `PUT …/:id/status` toggles Active/Restricted; `DELETE …/:id` removes the account.

### 7.2 The 403 experience

* Page not granted → app shell silently redirects to the first granted module, or shows the 403 card when nothing is granted.
* Button not granted → control is not rendered (no error).
* API denies → `403` surfaced by the page's own error handling.
* API denies because the **client** thought it was allowed (empty matrix or email-based super admin) → the confusing case: visible control, server refusal. This is the fail-open mismatch in F-05.

---

## 8. End-to-end flows

### 8.1 Successful login

```
POST /api/auth/login {email,password}
  → 200 + Set-Cookie accessToken(5m), refreshToken(30d)
  → { user: {…, permissions[21]} }
setAuthSession(user) → ak_session, ak_role, ak_rbac, localStorage
resolveLandingRoute(user, from) → /dashboard or first granted module
AppShell renders; every API call carries the cookies
```

### 8.2 Access token expires mid-session

```
GET /api/orders → 401 "Access token expired"
apiFetch → POST /api/auth/refresh-token (cookie only) → 200 + rotated cookies
apiFetch retries GET /api/orders → 200
```

### 8.3 Two tabs refresh at once

Both requests 401 → single `refreshInFlight` → one rotation → the second tab's 401 is retried after the shared refresh (`sessionVersion` check), or after the 250 ms + one retry if it hit the endpoint directly. Session survives.

### 8.4 Session genuinely dead

```
refresh → 401 (hash null / rotated / expired)
apiFetch → clearAuthSession() → /login?expired=1&from=/current
middleware deletes ak_* flags → login page shows "session expired"
```

### 8.5 Second login on another device

New login overwrites `refreshTokenHash`. Device A keeps working until its access token expires (≤ 5 min), then its refresh returns `401` and it is sent to the login screen. This is "single active session" behaviour by design, not a bug — but it is not obvious to operators.

### 8.6 Forbidden module

Sidebar hides it. Direct URL → app shell redirect to `firstAccessibleRoute`. Direct API call → `403` (protected routes) or **`200` with data** (the 102 unprotected routes).

### 8.7 MIO scoping

`requireAuth()` → controller calls `resolveDataScope(req.user)` → service appends the owner filter → out-of-scope detail/mutation returns `404`. Creates force the caller's name even if the payload names another officer.

### 8.8 Restricted account

Login `403`; refresh `403`; every `requireAuth` route `403`. Unauthenticated routes are unaffected — a still-valid access token or no token at all can read them.

---

## 9. Route coverage audit

Computed from all 27 router files: **151 route declarations, 49 behind `requireAuth` (32%), 102 open (68%)**.

| Router | Mount(s) | Routes | Auth | Notable exposure |
|---|---|---|---|---|
| `authRoutes` | `/api/auth`, `/auth` | 4 | 1 | login/refresh/logout public by design; profile protected |
| `rbacRoutes` | `/api/rbac` | 9 | 8 | strong: all role/user admin requires super admin |
| `uploadRoutes` | `/api/uploads` | 1 | 1 | signature requires auth |
| `orderRoutes` | `/api/orders` | 7 | 7 | full CRUD + Sales Orders permission |
| `clientRoutes` | `/api/clients` | 6 | 6 | full CRUD + MIO scope |
| `doctorRoutes` | `/api/doctors` | 6 | 6 | full CRUD + MIO scope |
| `territoryTargetRoutes` | `/api/targets`, `/api/territory-targets` | 5 | 5 | MIO scope |
| `collectionRoutes` | `/api/collections`, `/api/delivery-collections`, `/api/finance/collections` | 6 | 6 | router-level auth + module actions |
| `territoryRoutes` | `/api/territories` | 4 | 3 | list open; create/update/delete protected |
| `staffRoutes` | `/api/staff` | 6 | 4 | **list and delete open** (PII, deletions) |
| `profitLossRoutes` | `/api/profit-loss`, `/api/finance/profit-loss` | 1 | 1 | read permission enforced |
| `accountLedgerRoutes` | `/api/account-ledger` | 11 | 1 | **10 open, incl. account/transaction create, update, delete** |
| `auditLogRoutes` | `/api/audit-logs` | 10 | **0** | **read, sign, and clear-all open** |
| `roleRoutes` | `/api/roles` | 3 | **0** | **HR role create/delete open — can mint `SUPERADMIN`** |
| `purchaseOrderRoutes` | `/api/procurement/orders`, `/api/purchase-orders` | 15 | 0 | procurement lifecycle open |
| `inventoryRoutes` | `/api/inventory` | 9 | 0 | stock open |
| `paymentRoutes` | `/api/payments`, `/api/expense-vouchers` | 8 | 0 | disbursements open |
| `stockAdjustmentRoutes` | `/api/stock-adjustments` | 7 | 0 | stock write-offs open |
| `doctorVisitLogRoutes` | `/api/visit-logs`, `/api/doctor-visit-logs` | 5 | 0 | field activity open |
| `salaryRoutes` | `/api/salary` | 5 | 0 | **payroll open** |
| `settlementRoutes` | `/api/settlements` | 5 | 0 | settlements open |
| `wholesalerRoutes` | `/api/wholesalers` | 5 | 0 | supplier master open |
| `zoneAllocationRoutes` | `/api/zone-allocations` | 5 | 0 | territory assignments open |
| `treasuryRoutes` | `/api/treasury` | 3 | 0 | treasury open |
| `territoryAnalyticsRoutes` | `/api/territory-analytics`, `/api/analytics/territories` | 2 | 0 | analytics open |
| `financeOverviewRoutes` | `/api/finance-overview` | 2 | 0 | finance KPIs open |
| `dashboardRoutes` | `/api/dashboard` | 1 | 0 | dashboard aggregates open |

Of the 49 protected routes, only **20 handlers** (41% of them, 13% of the whole API) also call `requirePermission`. Everything else is authenticated-but-not-authorized: any logged-in user — including one with an empty matrix — can call it.

The docs already call this "a gap, not a pattern to copy". The audit above quantifies it: two thirds of the API is anonymous, and the anonymous set includes the audit trail, payroll, payments, procurement, inventory, and staff records.

---

## 10. Findings and risk register

Severity reflects exploitability plus business/statutory impact.

| ID | Sev | Finding | Evidence |
|---|---|---|---|
| F-01 | **Critical** | 102/151 endpoints unauthenticated; includes audit log read **and delete**, payroll, payments, purchase orders, inventory, staff delete | §9; `auditLogRoutes.ts`, `roleRoutes.ts` |
| F-02 | **Critical** | Unauthenticated `POST /api/roles` with a name containing "Super Admin" creates a `SystemRole` coded `SUPERADMIN` with full permissions | `roleService.ts:19-92`, `generateCode` |
| F-03 | **Critical** | 21 CFR Part 11 audit trail can be wiped or back-filled anonymously; actor identity is taken from client headers when no token verifies | `auditLogRoutes.ts:21-22`, `actorContextMiddleware.ts:26-34` |
| F-04 | **High** | Four conflicting super-admin definitions; one depends on email text and a hardcoded personal address | §6 |
| F-05 | **High** | Client authorization fails open on an empty matrix; RBAC page guard is a forgeable cookie | `permissions.ts:95-96`, `middleware.ts:70-87` |
| F-06 | **High** | No rate limiting, lockout, MFA, or CAPTCHA; password minimum 6; seed falls back to a known default password when env is unset | `app.ts`, `rbacValidation.ts:15`, `prisma/seed.ts` |
| F-07 | **Medium** | Access tokens cannot be revoked; logout/restrict/role-change leaves them valid ≤ 5 min. Refresh has no reuse detection or family revocation | §4.2, §4.5 |
| F-08 | **Medium** | `SameSite=None` deployments have no CSRF token; JSON-body requirement mitigates most but not all mutations | `token.ts:168-173` |
| F-09 | **Medium** | Audit `x-forwarded-for` IP is trusted without `app.set("trust proxy")`; headers allow spoofing actor name/role | `actorContextMiddleware.ts:13-34` |
| F-10 | **Medium** | No Helmet/CSP/HSTS/X-Frame-Options; `typescript.ignoreBuildErrors: true` | `next.config.ts`, `package.json` |
| F-11 | **Low** | `/api/auth` and `/auth` both mounted; `POST /api/rbac/login` issues an access-only cookie and accepts `email+".com"` fallback; `JWT_SECRET` required but unused; refresh `tokenId` never validated | `app.ts`, `rbacService.ts:876-885` |
| F-12 | **Low** | Last-super-admin guard missing on status toggle; deleting/restricting the only super admin can lock RBAC out | `rbacService.ts:836-874` |

### F-01 — Unauthenticated API surface

**What:** 102 route handlers never call `requireAuth`. The most serious are `DELETE /api/audit-logs/clear-all` and `DELETE /api/audit-logs/` (no auth at all), `GET /api/audit-logs` (full statutory trail), `POST/PUT/DELETE /api/account-ledger/transactions*`, `/api/salary*`, `/api/payments*`, `/api/procurement/orders*`, `/api/inventory*`, `DELETE /api/staff/:id`, and `/api/roles*`.

**Impact:** anyone who can reach the API — including a browser that merely holds a forged `ak_session=true` cookie — can read payroll and financial data, mutate stock and payments, delete staff, and erase the audit trail. Frontend gating is irrelevant because these requests can be made directly.

**Fix:** add `router.use(requireAuth())` at the top of every router, then layer `requirePermission` per route. Start with the deliberate exceptions only: `POST /auth/login`, `POST /auth/refresh-token`, `POST /auth/logout`, `GET /api/health`. Keep the RBAC router as-is. Add a CI check that fails when a new `router.<method>` line has no `requireAuth` in its chain.

### F-02 — Anonymous `SUPERADMIN` role creation

**What:** `POST /api/roles` is unauthenticated. `roleService.createRole` calls `generateCode(name)`, which returns `SUPERADMIN` when the name contains "SUPER ADMIN" (e.g. "Super Administrator"), then creates a `SystemRole` with that code and all 21 permissions granted (`isSuper` branch).

**Impact:** an anonymous caller can plant a fully privileged role. Anyone later provisioned into it — or any staff record assigned that job title — is a super admin (rule 1 bypass). It also poisons the matrix and could be used to make a future provisioning mistake catastrophic.

**Fix:** authenticate and authorize `/api/roles` (`Staff Directory & Roles` create/delete), reject reserved codes (`SUPERADMIN`, `SUPER_ADMIN`) from the HR role path entirely, and make super-admin status an explicit flag that cannot be produced by name derivation.

### F-03 — Audit trail integrity

**What:** `auditLogRoutes.ts` has no middleware. `DELETE /clear-all` deletes the trail. `POST /api/audit-logs` lets a caller insert an event. Separately, `actorContextMiddleware` accepts `x-user-email`, `x-user-name`, `x-user-role` as the actor when no valid access token is present, and `POST /api/audit-logs` on an unprotected route will record whatever those headers say.

**Impact:** under 21 CFR Part 11 the audit trail must be tamper-evident and attributable. Today it is neither for anonymous callers: entries can be created with a forged actor, and the whole ledger can be deleted. `verify-chain` proves integrity only of what remains.

**Fix:** authenticate and authorize all audit routes (read → `Audit Logs` read; clear → `specialGranted` or remove entirely); never accept an actor from headers when the request is unauthenticated — attribute to `anonymous` or reject; store the token-derived `userId` only; set `trust proxy` so the recorded IP is the proxy-verified client.

### F-04 — Four definitions of super admin

Covered in §6. The remediation is a single source of truth: `SystemRole.isSuperAdmin` (or `SystemUser.isSuperAdmin`) checked by `requirePermission`, `requireAuth`, `isUserSuperAdmin`, and the RBAC page guard. Remove the email-substring rule and the hardcoded `toshin@akpharma.com`.

### F-05 — Client fail-open on an empty matrix

**What:** `userCan` returns `true` when `permissions.length === 0`, so a role with no rows sees every page, button, and card. The server denies those actions (no rows → `403`), producing visible-but-broken UI. Meanwhile the RBAC page guard trusts `ak_role`/`ak_rbac` cookies that any script can set.

**Impact:** confusing failures for newly created roles; a false sense that access is controlled by the UI; page-level guard bypass is trivial (though data stays protected *where the API checks*).

**Fix:** make the empty matrix deny (explicitly decide the bootstrap case — e.g. treat "no rows" as Dashboard-only), and have the client treat any `403` as a signal to refresh the stored permission matrix.

### F-06 — Credential attack surface

No rate limit, lockout, MFA, or CAPTCHA on `POST /api/auth/login`; the only throttle is bcrypt cost. Password minimum is 6 characters with no complexity or breach check. The seed uses `SUPERADMIN_PASSWORD` but falls back to `admin123456` when unset, and `lastLogin`/audit do not expose failed attempts.

**Fix:** per-IP and per-account throttling with exponential backoff, lockout after N failures, minimum 12 characters, breached-password check, MFA for super admins, and alerting on repeated `401`s. Remove the seed fallback and fail loudly instead.

### F-07 — Revocation semantics

Logout nulls the refresh hash, so the session cannot be extended, but the current access token remains valid until `exp`. Restriction and role changes are enforced on protected routes but not on unprotected ones. There is no "sign out all devices" control.

**Fix:** keep 5-minute access tokens (they bound the exposure), add a `tokenVersion`/`sessionVersion` column checked in `requireAuth` for immediate revocation, and add an admin "revoke sessions" action. Detecting refresh reuse would need a token-family table; acceptable to defer if rotation stays strict.

### F-08 — CSRF in split deployments

Cookie auth + `SameSite=None` + no CSRF token. `application/json` bodies force a preflight for most mutations, and CORS blocks unlisted origins from reading responses — but a simple cross-site `POST` (e.g. to logout, or any endpoint that ignores the body) is not blocked by CORS.

**Fix:** same-site deployment (subdomains or a proxy) is the cleanest; otherwise add a double-submit CSRF token for state-changing methods. The docs already recommend same-site hosting for third-party-cookie reasons.

### F-09 — Audit attribution spoofing

`x-user-email` / `x-user-name` / `x-user-role` are accepted whenever the request has no valid token; `x-forwarded-for` is read directly. `actorContextMiddleware` explicitly "does not reject", which is correct for attribution — but it must not be trusted for identity on unauthenticated writes.

**Fix:** when `req.user` is absent, record a fixed anonymous actor and the connection IP; only trust `x-forwarded-for` behind a configured proxy list.

### F-10 — Browser/build hardening

No Helmet, no CSP, no HSTS, no `X-Frame-Options`, no `Referrer-Policy`; Next config only sets `Cache-Control` on `sw.js` and disables TypeScript build errors. `ignoreBuildErrors` is a real risk in an auth-sensitive codebase: a type regression in a permission check ships silently.

**Fix:** add Helmet (API) and a CSP with a nonce (Next), enable HSTS in production, remove `ignoreBuildErrors`, and add `npm audit`/Dependabot to CI.

### F-11 — Small inconsistencies

* Auth router mounted twice (`/api/auth`, `/auth`) — doubles the surface to test and rate-limit.
* `POST /api/rbac/login` sets only an access cookie (5-minute session), records no refresh token, and accepts a `email + ".com"` fallback lookup. The UI never calls it.
* `JWT_SECRET` is mandatory at startup but unused for signing.
* Refresh `tokenId` is generated but never stored or compared — only the hash matters.

### F-12 — Super-admin lockout

`updateUser` and `deleteUser` protect the last super admin; `toggleUserStatus` does not. Restricting the sole super admin leaves no account able to open `/settings/rbac` unless another role holds an RBAC-module grant.

**Fix:** apply the same count guard to status changes; document a recovery path (`npm run seed` recreates a deleted seed account; a Restricted one must be re-enabled in the database or by another RBAC-capable role).

---

## 11. Recommendations

### P0 — this week

1. Add `router.use(requireAuth())` to every router that still lacks it — 15 are entirely unprotected, and `account-ledger`, `staff`, and `territories` are partial. Exempt only health, login, refresh, logout.
2. Authenticate/authorize `/api/audit-logs/*` and `/api/roles/*`; remove or guard `DELETE /clear-all`.
3. Block reserved role codes in the HR role path; audit existing `SystemRole` rows for unexpected `SUPERADMIN` codes.
4. Stop trusting `x-user-*` for actor identity on unauthenticated requests.

### P1 — next sprint

5. Introduce `isSuperAdmin` as data; rewrite the four checks against it; delete the email heuristic and the hardcoded address.
6. Add `requirePermission` to every business route, module names taken from `moduleCatalog.ts`.
7. Fail closed on an empty permission matrix; refresh the stored matrix after any `403`.
8. Add login rate limiting + lockout + password policy (≥ 12 chars, breach check); remove the seed password fallback.
9. Add Helmet + CSP + HSTS; remove `ignoreBuildErrors`.

### P2 — hardening

10. `tokenVersion` on `SystemUser` for immediate revocation; admin "revoke all sessions".
11. CSRF tokens or same-site deployment; move to subdomain hosting so `SameSite=Lax` suffices.
12. MFA (TOTP) for super admins; failed-login metrics and alerting.
13. Route-coverage CI check (fail on a new unguarded `router.<method>`), plus an integration test per protected route asserting `401` without a cookie and `403` without the permission.
14. Split dashboard/analytics read models so `/api/dashboard` can be protected without exposing aggregates to anonymous callers.
15. Remove the duplicate `/auth` mount and the unused `JWT_SECRET`/`tokenId` to reduce confusion.

---

## 12. Verification runbook

```bash
# 1. Anonymous probe — should be 401 for every business endpoint
curl -i http://localhost:5000/api/audit-logs
curl -i http://localhost:5000/api/salary
curl -i -X DELETE http://localhost:5000/api/audit-logs/clear-all

# 2. Login and inspect cookies (tokens must not appear in the body)
curl -i -c cookies.txt -X POST http://localhost:5000/api/auth/login \
  -H "Content-Type: application/json" \
  -d '{"email":"superadmin@pharma.com","password":"<password>"}'

# 3. Protected call with the cookie jar
curl -i -b cookies.txt http://localhost:5000/api/rbac/roles

# 4. Refresh rotation: the second use of the same refresh cookie must fail
curl -i -b cookies.txt -c cookies.txt -X POST http://localhost:5000/api/auth/refresh-token
curl -i -b <old-refresh-cookie> -X POST http://localhost:5000/api/auth/refresh-token

# 5. Permission denial: a non-super user calling an admin route must get 403
curl -i -b nonadmin.txt -X POST http://localhost:5000/api/rbac/users
```

In the browser: sign in, open DevTools → Application → Cookies. `accessToken`/`refreshToken` must be `HttpOnly` and invisible to `document.cookie`; `ak_session`/`ak_role`/`ak_rbac` are readable and non-sensitive. `localStorage` must contain `user`/`ak_user` but no token.

Regression suites already in the repo: `npm run test:e2e` (backend), `npm run test:staff` (includes route-authentication checks), `npm run test:orders`, `npm run test:collections`, `npm run test:profit-loss`.

---

## 13. Appendix

### 13.1 Status codes

| Case | Status |
|---|---|
| Unknown email or wrong password | `401` (identical message) |
| Missing access token | `401 Authentication required. Access token missing.` |
| Invalid access token | `401 Invalid access token. Please log in again.` |
| Expired access token | `401 Access token expired. Please refresh your session.` |
| Refresh missing/rotated/logged out | `401` |
| `Restricted` account | `403` |
| Role not allowed by `requireAuth(...)` | `403` |
| Module action denied | `403` |
| Out-of-scope MIO row | `404` |

### 13.2 Environment variables

| Variable | Required | Purpose |
|---|---|---|
| `DATABASE_URL` | Yes | MongoDB connection |
| `JWT_SECRET` | Yes | Startup check only; not used to sign |
| `JWT_ACCESS_SECRET` | Yes | Access token signature |
| `JWT_REFRESH_SECRET` | Yes | Refresh token signature |
| `JWT_ACCESS_EXPIRES_IN` | No | Default `5m` |
| `JWT_REFRESH_EXPIRES_IN` | No | Default `30d`; cookie lifetime follows the token |
| `CORS_ORIGINS` | Production | Comma-separated credentialed origins |
| `SALT_ROUNDS` | No | Default `12` (services currently hardcode 12) |
| `SUPERADMIN_EMAIL` / `SUPERADMIN_PASSWORD` | No | Seed account; **insecure fallback if unset** |
| `CLOUDINARY_*` | For uploads | Server-side signing only |

### 13.3 Key files

| Concern | File |
|---|---|
| Token signing, cookies, hashing | `backend/src/middlewares/token.ts` |
| Auth & permission middleware | `backend/src/middlewares/requireAuth.ts` |
| Audit actor resolution | `backend/src/middlewares/actorContextMiddleware.ts` |
| Login / refresh / logout / profile | `backend/src/controllers/authController.ts`, `backend/src/services/authService.ts` |
| RBAC roles & users | `backend/src/routes/rbacRoutes.ts`, `rbacController.ts`, `rbacService.ts` |
| Module catalog | `backend/src/constants/moduleCatalog.ts` |
| Row-level scope | `backend/src/services/dataScopeService.ts` |
| App wiring & CORS | `backend/src/app.ts`, `backend/src/config/index.ts` |
| Page guard | `frontend/middleware.ts` |
| API client & refresh | `frontend/lib/api.ts` |
| Session flags & super-admin check | `frontend/lib/auth.ts` |
| Permission matrix | `frontend/lib/permissions.ts` |
| Gates & shell | `frontend/components/permission-gate.tsx`, `app-shell.tsx`, `app-sidebar.tsx` |
| RBAC admin UI | `frontend/app/settings/rbac/page.tsx` |

### 13.4 Glossary

* **Access token** — short-lived JWT proving a session; HttpOnly cookie only.
* **Refresh token** — long-lived JWT exchanged for a new pair; hashed in the DB, single-use.
* **SystemRole** — login security role; its `code` drives every server check.
* **Role** — HR job title; cannot log in; dual-written with `SystemRole` (risk F-02).
* **Module** — one of 21 catalogued ERP screens; unit of the permission matrix.
* **Special grant** — the `specialGranted` flag for a module's privileged action.
* **Overview grant** — per-card visibility inside a Dashboard/summary page.
* **MIO scope** — row-level ownership filter for field officers.
