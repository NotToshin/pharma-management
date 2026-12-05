/**
 * AK Pharma Authentication & Session Utilities
 *
 * The API owns the session: `accessToken` and `refreshToken` live only in
 * HttpOnly cookies, so this module never reads, writes, or decodes a JWT.
 * It keeps the non-sensitive Next.js session flags and the cached user profile
 * that the client shell renders.
 */
import { getApiUrl } from "./api"

export interface AuthUser {
  id: string
  name: string
  email: string
  role: string
  roleName?: string
  territoryId?: string | null
  territoryRef?: { id: string; name: string; division?: string | null; status: string } | null
  territory?: string
  status?: string
  avatar?: string
  permissions?: any[]
}

export interface AuthSessionData {
  user?: AuthUser
}

const COOKIE_SESSION = "ak_session"
const COOKIE_ROLE = "ak_role"
const COOKIE_RBAC = "ak_rbac"

const STORAGE_USER = "user"
const STORAGE_AK_USER = "ak_user"

// Session flags follow the refresh-token window. The real token expiry lives in
// the HttpOnly cookies, so this is only a client-side hint for the Next.js
// middleware and the boot screen.
const DEFAULT_SESSION_MAX_AGE = 30 * 24 * 60 * 60 // 30 days

/**
 * Names used by the retired client-side token session. They are deleted, never
 * read or written, so a browser that signed in before the HttpOnly migration
 * cannot keep an exposed JWT in `document.cookie` or local storage.
 */
const LEGACY_TOKEN_COOKIES = ["accessToken", "refreshToken", "token", "ak_token"]
const LEGACY_TOKEN_STORAGE_KEYS = ["token", "ak_token", "refreshToken", "ak_refreshToken"]

/**
 * Sets a non-sensitive browser cookie (session flag, role text).
 */
export function setCookie(
  name: string,
  value: string,
  maxAgeSeconds: number = DEFAULT_SESSION_MAX_AGE
) {
  if (typeof document === "undefined") return

  const isSecure =
    typeof window !== "undefined" && window.location.protocol === "https:"
  const secureFlag = isSecure ? "; Secure" : ""
  document.cookie = `${name}=${encodeURIComponent(value)}; path=/; max-age=${maxAgeSeconds}; SameSite=Lax${secureFlag}`
}

/**
 * Gets a non-sensitive cookie value by name from document.cookie
 */
export function getCookie(name: string): string | null {
  if (typeof document === "undefined") return null

  const cookies = document.cookie ? document.cookie.split("; ") : []
  for (const cookie of cookies) {
    const [cookieName, ...cookieValParts] = cookie.split("=")
    if (cookieName.trim() === name) {
      return decodeURIComponent(cookieValParts.join("="))
    }
  }
  return null
}

/**
 * Deletes a non-sensitive cookie by name. HttpOnly session cookies cannot be
 * touched here, which is exactly the protection we want.
 */
function deleteCookie(name: string) {
  if (typeof document === "undefined") return
  document.cookie = `${name}=; path=/; max-age=0; expires=Thu, 01 Jan 1970 00:00:00 GMT; SameSite=Lax`
}

/**
 * One-way cleanup of the previous JS-managed token session. It only expires and
 * removes; it never reads a token value. HttpOnly session cookies ignore these
 * writes, so the current session is unaffected.
 */
export function purgeLegacyClientTokens() {
  if (typeof window === "undefined") return

  for (const name of LEGACY_TOKEN_COOKIES) {
    deleteCookie(name)
  }
  for (const key of LEGACY_TOKEN_STORAGE_KEYS) {
    try {
      localStorage.removeItem(key)
    } catch {
      // Storage can be unavailable in private mode; nothing else to clean.
    }
  }
}

/**
 * Stores the session user profile and the non-sensitive flags the Next.js
 * middleware reads. Tokens are intentionally not part of this payload.
 */
export function setAuthSession({ user }: AuthSessionData) {
  if (typeof window === "undefined") return

  // Drop any JWT left behind by an older build before the new session starts.
  purgeLegacyClientTokens()

  // Non-sensitive session flag for Next.js edge middleware awareness
  setCookie(COOKIE_SESSION, "true", DEFAULT_SESSION_MAX_AGE)

  if (user) {
    const userRole = user.role || user.roleName || (user as any).roleCode || ""
    setCookie(COOKIE_ROLE, userRole, DEFAULT_SESSION_MAX_AGE)
    const hasRbac = Boolean(
      isUserSuperAdmin(user) ||
      user.permissions?.some(
        (p: any) =>
          (p.module || "").toLowerCase().includes("role permission") ||
          (p.module || "").toLowerCase().includes("rbac")
      )
    )
    setCookie(COOKIE_RBAC, hasRbac ? "true" : "false", DEFAULT_SESSION_MAX_AGE)
    const userJson = JSON.stringify(user)
    localStorage.setItem(STORAGE_USER, userJson)
    localStorage.setItem(STORAGE_AK_USER, userJson)
    window.dispatchEvent(new Event("ak-permissions-updated"))
  }
}

/**
 * Checks if a user has Super Administrator privileges
 */
export function isUserSuperAdmin(user?: AuthUser | null): boolean {
  if (!user) return false
  if (
    user.email &&
    (user.email.toLowerCase().includes("superadmin") ||
      user.email.toLowerCase() === "toshin@akpharma.com")
  ) {
    return true
  }
  const role = `${user.role || ""} ${user.roleName || ""} ${(user as any).roleCode || ""}`
    .trim()
    .replace(/[\s_]+/g, "")
    .toUpperCase()
  return (
    role.includes("SUPERADMIN") ||
    role.includes("SUPERADMINISTRATOR")
  )
}

/**
 * Checks whether the signed-in operator is a field MIO. The API restricts these
 * accounts to rows they own, so their forms must keep the MIO field on their own
 * name instead of offering other officers.
 */
export function isMioUser(user?: AuthUser | null): boolean {
  if (!user) return false
  const role = `${user.role || ""} ${user.roleName || ""} ${(user as any).roleCode || ""}`
    .replace(/[^a-z0-9]+/gi, "")
    .toUpperCase()
  return (
    role.includes("MIO") ||
    role.includes("MEDICALINFORMATION")
  )
}

/**
 * Retrieves the currently stored user profile
 */
export function getStoredUser(): AuthUser | null {
  if (typeof window === "undefined") return null

  try {
    const raw =
      localStorage.getItem(STORAGE_USER) ||
      localStorage.getItem(STORAGE_AK_USER)
    if (!raw) return null
    return JSON.parse(raw)
  } catch {
    return null
  }
}

/**
 * Checks whether the browser still holds a session flag or a cached user. The
 * API remains the authority: a stale flag is corrected by the first 401.
 */
export function isAuthenticated(): boolean {
  if (typeof document !== "undefined" && getCookie(COOKIE_SESSION) === "true") {
    return true
  }
  return Boolean(getStoredUser())
}

/**
 * Merges a server-returned profile change into the stored session user without
 * touching tokens, then notifies mounted shells/sidebars so the updated name or
 * avatar renders immediately across the application.
 */
export function updateStoredUser(patch: Partial<AuthUser>): AuthUser | null {
  if (typeof window === "undefined") return null

  const current = getStoredUser()
  if (!current) return null

  const updated: AuthUser = { ...current, ...patch }
  const userJson = JSON.stringify(updated)
  localStorage.setItem(STORAGE_USER, userJson)
  localStorage.setItem(STORAGE_AK_USER, userJson)
  window.dispatchEvent(new Event("ak-user-updated"))
  return updated
}

/**
 * Clears the client-side session flags and cached profile. The HttpOnly session
 * cookies are cleared by the API (logout) or simply expire; JavaScript cannot
 * and does not touch them.
 */
export function clearAuthSession() {
  deleteCookie(COOKIE_SESSION)
  deleteCookie(COOKIE_ROLE)
  deleteCookie(COOKIE_RBAC)

  if (typeof window !== "undefined") {
    localStorage.removeItem(STORAGE_USER)
    localStorage.removeItem(STORAGE_AK_USER)
    purgeLegacyClientTokens()
  }
}

/**
 * Fully logs out user, notifies backend if available, and redirects to /login
 */
export async function logout(apiUrl?: string) {
  try {
    const baseApi = apiUrl ? apiUrl.replace(/\/$/, "") : getApiUrl()

    const user = getStoredUser()
    const headers: Record<string, string> = { "Content-Type": "application/json" }
    if (user?.email) headers["x-user-email"] = user.email
    if (user?.name) headers["x-user-name"] = user.name
    const userRole = user?.role || (user as any)?.roleCode || (user as any)?.roleName
    if (userRole) headers["x-user-role"] = userRole

    // Call backend to invalidate the refresh token and record the audit trail.
    // The browser attaches the HttpOnly cookies; no token header is needed.
    await fetch(`${baseApi}/auth/logout`, {
      method: "POST",
      credentials: "include",
      headers,
    }).catch(() => null)
  } catch {
    // Non-blocking
  } finally {
    clearAuthSession()
    if (typeof window !== "undefined") {
      window.location.href = "/login"
    }
  }
}
