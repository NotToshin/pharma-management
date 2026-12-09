# Authentication

There is no public signup. Accounts are `SystemUser` rows created by seed or by a super admin at `POST /api/rbac/users`. `Staff` and HR `Role` cannot log in. Login role is `SystemRole`.

Passwords are bcrypt hashes. The API never returns `passwordHash` or `refreshTokenHash`. Unknown email and wrong password return the same `401`. Do not reveal which one failed.

## Tokens

Signed in `backend/src/middlewares/token.ts`.

| Token | Env | Expiry | Payload |
|---|---|---|---|
| Access | `JWT_ACCESS_SECRET` | `JWT_ACCESS_EXPIRES_IN`, default `5m` | `userId`, `email`, `role` (role **code**) |
| Refresh | `JWT_REFRESH_SECRET` | `JWT_REFRESH_EXPIRES_IN`, default `30d` | `userId`, `tokenId` |

`JWT_SECRET` is required at startup and is not used to sign tokens.

The refresh token is stored as a SHA-256 hash on `SystemUser.refreshTokenHash`. Login and refresh replace that hash, so only the latest refresh token matches. Logout sets it to `null`. `lastLogin` is formatted in `Asia/Dhaka`. Login writes audit action `Operator Authenticated`. Logout writes `Operator Session Terminated`.

Express sets the session cookies on the API host and nowhere else:

| Cookie | Lifetime | Contents |
|---|---|---|
| `accessToken` | `JWT_ACCESS_EXPIRES_IN`, default 5 minutes | Access JWT |
| `refreshToken` | `JWT_REFRESH_EXPIRES_IN`, default 30 days | Refresh JWT |

Both use `httpOnly: true`, `secure: true`, `path: "/"`, and a request-derived `sameSite`: `"none"` when the browser `Origin` host differs from the API host, `"lax"` when they share a host. `shouldUseCrossSiteCookies` in `backend/src/middlewares/token.ts` makes that decision from `req.headers.origin` and `req.hostname`. Split deployments (for example a frontend on one `*.vercel.app` host and the API on another, which the public suffix list treats as different sites) need `"none"`, or the browser silently drops the cookies from every API call. Do not decide this from `NODE_ENV`; a deployment does not always report exactly `"production"`, which silently yields `"lax"` cookies. `maxAge` is read from the signed token's `exp` claim, so changing either `JWT_*_EXPIRES_IN` value changes the cookie lifetime automatically. Chrome, Edge, and Firefox treat `http://localhost` as a secure context, so local development works without HTTPS; other browsers require HTTPS for `Secure` cookies. Login, refresh, and `POST /api/rbac/login` never include a token in their JSON body. Browser scripts must never receive, store, or send a JWT themselves.

A split frontend/API deployment still depends on the browser allowing third-party cookies: Safari, Firefox with strict tracking protection, and Chrome Incognito block them even with `SameSite=None`. If those browsers must work, serve the API from the same site as the app (subdomains of one registrable domain, or a same-origin proxy) instead of a separate `*.vercel.app` host.

CORS uses an explicit allow-list (`config.cors.origins`, from the comma-separated `CORS_ORIGINS` env value) with `credentials: true`; a wildcard origin is never used. Local development defaults to `http://localhost:3000` and `http://127.0.0.1:3000`. Production must set `CORS_ORIGINS` to the deployed frontend origin. Requests without an `Origin` header (server-to-server, curl) are allowed.

The session is sliding. Every refresh rotates the refresh token and re-sets every session cookie, so an operator who returns at least once every 30 days stays signed in without logging in again. An access token is short-lived by design: `apiFetch` silently exchanges the refresh cookie when a request returns `401`.

`setAuthSession` in `frontend/lib/auth.ts` stores only non-sensitive data so the Next.js app can render and route without touching a token:

| Store | Name | Life | Contents |
|---|---|---|---|
| Cookie | `ak_session` | 30 days | `"true"`. Not a JWT. Middleware treats this as logged in |
| Cookie | `ak_role`, `ak_rbac` | 30 days | Role text, and `"true"` if super admin or the user has an RBAC grant |
| `localStorage` | `user`, `ak_user` | Until logout | User JSON, including `avatar` and `permissions` |

`setAuthSession` accepts `{ user }` only. On sign-in and on shell boot, `purgeLegacyClientTokens` also expires any legacy `accessToken` / `refreshToken` / `token` / `ak_token` cookie left by the old client and removes legacy `localStorage` token keys. That cleanup never reads a JWT and the browser ignores it for the HttpOnly cookies. `accessToken` and `refreshToken` belong to the API; browser code cannot read, write, or delete them (`document.cookie` cannot modify an HttpOnly cookie).

The Account Overview dialog is the operator profile update. A successful image upload is persisted immediately with authenticated `PATCH /api/auth/profile` as `{ avatar }`; **Save Changes** persists the display name as `{ name }`. `avatar` must be a `https://res.cloudinary.com/.../image/upload/...` URL produced by a backend-signed Cloudinary upload. Login and refresh include `avatar`. Each returned user is merged into the stored session user and broadcast with the `ak-user-updated` window event so the header and sidebar update immediately. An avatar change is also copied to `Staff.avatar` for staff rows with the same email; Staff Directory dossier uploads write `Staff.avatar` directly.

## Login, refresh, logout

The login page calls `POST /api/auth/login` with `fetch`, not `apiFetch`. Auth routes are also mounted at `/auth`.

| Route | Result |
|---|---|
| `POST /api/auth/login` | Sets both HttpOnly cookies. Returns `{ user }` with `permissions` and `avatar`. No token in JSON |
| `PATCH /api/auth/profile` | `requireAuth()`. Accepts `{ name? }` and/or `{ avatar? }` for the caller's own profile, updates only the supplied fields, and returns the refreshed user payload |
| `POST /api/auth/refresh-token` | Reads `req.cookies.refreshToken` only. Rotates both cookies when the hash matches. A request body is ignored |
| `POST /api/auth/logout` | Uses the refresh **cookie** only. Invalid cookie still returns `200` and clears every auth cookie with matching options |
| `POST /api/rbac/login` | Sets an access cookie only. No refresh token. Returns `{ user }`. The UI does not call this |

`POST /api/uploads/signature` is also protected by `requireAuth()`; it returns a short-lived Cloudinary upload signature and never returns the API secret.

`apiFetch` (`frontend/lib/api.ts`) sends `credentials: "include"` on every request and never builds an `Authorization` header. On `401` it calls `POST /api/auth/refresh-token` (concurrent callers share one request) and retries the original request. It still sends `x-user-email`, `x-user-name`, and `x-user-role` for audit context. On refresh failure it clears the client flags and redirects to `/login?expired=1`.

The app shell shows “Authenticating secure session...” only while that check is in progress. A cached session user opens the page directly. Without one, the shell silently refreshes through the HttpOnly cookie to restore the profile. Anything else clears the leftover flags and uses a full navigation to `/login`, so a stale `ak_session` cannot send the browser back to the same waiting screen.

Login and refresh user payloads include `avatar`, `territoryId`, `territoryRef`, and the master territory name. The avatar is a Cloudinary secure URL uploaded from the browser after a backend signature, through the shared `ImageUploader`; the profile update endpoint stores it on `SystemUser.avatar`. Operator provisioning requires a master territory ID; editing credentials without an assignment change preserves it. Territory is an assignment, not an authorization grant or an automatic data-scope restriction. See [BACKEND_ARCHITECTURE.md](./BACKEND_ARCHITECTURE.md#territory-assignments).

Refresh reads the single HttpOnly refresh cookie. A missing or rotated cookie is `401`. `status === "Restricted"` cannot log in or refresh (`403`). A null `refreshTokenHash` is `401`.

Because refresh rotates the token, two tabs can race. On a `401` from the refresh endpoint, `apiFetch` waits 250 ms and retries once; by then the browser holds the cookie the other tab received, so the shared session survives. A genuine rotation (another login) still signs the older session out, and the next failed refresh sends the operator to `/login?expired=1`.

## Where checks live

| Check | File | What it does |
|---|---|---|
| Page session | `frontend/middleware.ts` | Allows the page only when `ak_session=true`. It cannot read `localStorage` and does not read token cookies (they are HttpOnly and may belong to another host). Otherwise `/login`. `/login?expired=1` stays on the login page and clears the flags plus the retired `token` / `ak_token` aliases. An authenticated visit to `/` renders the landing resolver; an authenticated visit to `/login` redirects to `/` |
| RBAC page | same file | `/settings/rbac` also needs super-admin role text or `ak_rbac=true`, else `/dashboard?unauthorized=rbac`. Session stays active |
| Page UI | `frontend/components/app-shell.tsx` | Redirects a catalogued page the role cannot view to the first allowed module; only a role with no catalogued access sees the 403 card. Unknown paths are allowed |
| Buttons | `frontend/components/permission-gate.tsx` | `userCan` in `frontend/lib/permissions.ts`. `view` maps to `read`. Cards use `overview:<key>`. A Dashboard card grant never grants the page: the Dashboard row must also have `read=true` |
| Landing | `frontend/app/page.tsx`, `frontend/lib/permissions.ts` | `firstAccessibleRoute` returns the first sidebar-ordered route the role can view; `/dashboard` is first, so only roles without Dashboard access skip it. `resolveLandingRoute` keeps a requested `from` page when it is allowed, otherwise falls back to that route |
| Audit actor | `backend/src/middlewares/actorContextMiddleware.ts` | Every API request. Reads the access cookie only. Does **not** reject a missing or invalid token. May attribute the audit from `x-user-email` |
| API auth | `backend/src/middlewares/requireAuth.ts` | `req.cookies.accessToken` only; there is no `Authorization` header fallback. Loads the role from the database, not from `x-user-role` |
| Module action | same file | `requirePermission(moduleName, "read" \| "create" \| "edit" \| "delete" \| "specialGranted")`. A module-name array accepts that action on any listed module; single-module checks are unchanged |

`POST /api/auth/login` returns the user's permission matrix; the login page stores it and navigates with `resolveLandingRoute(user, from)`. The app shell does not render the 403 card for a catalogued page when another module is available: it redirects to `firstAccessibleRoute` instead. Only an account with no catalogued module remains on the 403 screen. `/dashboard` is no longer a hardcoded post-login destination.

`/api/rbac/roles` and `/api/rbac/users` call `requireAuth("SUPER_ADMIN")`. Territory master creation calls `requireAuth()` and accepts create permission on `Territory Sales Breakdown` or `Target Vs Achievement`. Territory update and delete authenticate and require the matching action on `Territory Sales Breakdown`. All order mutations call `requireAuth()` and check the matching `Sales Orders` create/edit/delete permission. Collection list/detail/metrics routes require the `Delivery Cash Collections` read grant; invoice editing requires the edit grant; `POST /api/collections/settle` requires `specialGranted`. Automatic invoice entries created during sales booking use the Sales Orders create authorization. `GET /api/profit-loss` requires the `Profit & Loss` read grant. Most other business routes do not authenticate. Do not copy that gap.

Super admin on the client (`isUserSuperAdmin`): email contains `superadmin`, or the email is `toshin@akpharma.com`, or the role text normalizes to `SUPERADMIN` / `SUPERADMINISTRATOR`. Those users pass `userCan`. A non-super-admin with an empty `permissions` array also passes. Once any permission rows exist, a missing module is denied.

`requireAuth("SUPER_ADMIN")` matches `SUPERADMIN` and `SUPER_ADMIN`. It also allows a user who can read, create, or edit a module whose name contains `role permission` or `rbac`.

## Row-level data scope (MIO)

The four field-sales read APIs authenticate, then scope rows to the caller in `backend/src/services/dataScopeService.ts`:

| Caller | Sees |
|---|---|
| `SUPERADMIN` / `SUPER_ADMIN`, `ADMIN` / `ADMINISTRATOR` (role code or name) | Every row |
| MIO (`MIO_FIELD`, `MIO`, or a role name containing "Medical Information") | Only rows owned by `SystemUser.name` |
| Every other role | Every row (unchanged; territory is still not an authorization grant) |

Ownership columns: `Order.assignedMio`, `Client.assignedMio`, `TerritoryTarget.mioName`, and `Doctor.assignedMio`. `Doctor.assignedMio` is explicit; the legacy `territoryAndMio` label (`"<territory> / MIO: <name>"`) still matches until `npm run doctors:backfill-mio` fills the column. Name matching trims, collapses whitespace, and ignores case.

Scoping applies to list counts and rows, `GET /orders/stats`, doctor/client detail reads, target options, and every mutation. An out-of-scope record returns `404`, not `403`, so its existence is not disclosed. MIO creates and edits are force-assigned to the caller's name even if the payload names another officer; bulk imports skip rows owned by another MIO. `GET /api/doctors`, `GET /api/clients`, `GET /api/orders`, `GET /api/orders/stats`, and `/api/targets*` now call `requireAuth()`.

The MIO role needs module grants to open the screens and create its rows. `POST /api/rbac/users` does not seed them; run `npm run permissions:mio-scope` in `backend` after creating or renaming the role. It grants `read` on `Doctors List`, `Pharmacy Clients`, `Sales Orders`, and `Target Vs Achievement`, plus `create` on `Pharmacy Clients` and `Sales Orders`; `edit`/`delete` remain whatever the administrator configured in RBAC. Super administrators bypass module checks. A role's cached `permissions` refresh on the next login or token refresh.

The browser mirrors the server rule: the four forms use `usePermission()` + `isMioUser()` to preselect the signed-in operator and disable the MIO selector. Client-side locking is UX only; the API enforces ownership.

## Status codes

| Case | Status |
|---|---|
| Unknown email or wrong password | 401, same message |
| Missing or invalid access token | 401 `Invalid access token. Please log in again.` |
| Expired access token | 401 `Access token expired. Please refresh your session.` |
| Refresh missing, rotated, or logged out | 401 |
| `Restricted` account | 403 |
| Role not in `requireAuth(...)` | 403 |
| `requirePermission` action denied | 403 |

Throw these with `AppError` from the service. Do not send a custom error JSON from the controller.

## Secure endpoint pattern

```typescript
router.post(
  "/",
  requireAuth(),
  requirePermission("Doctors List", "create"),
  validateBody(createDoctorSchema),
  createDoctor
);
```

`feature` in `<PermissionGate feature="Doctors List" action="create">` must match `backend/src/constants/moduleCatalog.ts`. Call the API with `apiFetch`.
