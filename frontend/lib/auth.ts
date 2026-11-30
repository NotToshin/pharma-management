/**
 * AK Pharma Authentication & Session Utilities
 * Provides cookie-based and local storage token management
 * compatible with Next.js Client Components, Server Components, and Edge Middleware.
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
  accessToken?: string
  refreshToken?: string
  user?: AuthUser
}

const COOKIE_ACCESS_TOKEN = "accessToken"
const COOKIE_TOKEN_ALIAS = "token"
const COOKIE_REFRESH_TOKEN = "refreshToken"

const STORAGE_TOKEN = "token"
const STORAGE_AK_TOKEN = "ak_token"
const STORAGE_USER = "user"
const STORAGE_AK_USER = "ak_user"

// Fallbacks only. Real cookie lifetimes come from the JWT `exp` claims so the
// browser never drops a token the server still accepts.
const DEFAULT_ACCESS_MAX_AGE = 5 * 60 // 5 minutes
const DEFAULT_REFRESH_MAX_AGE = 30 * 24 * 60 * 60 // 30 days

/**
 * Sets a browser cookie with standard security attributes
 */
export function setCookie(
  name: string,
  value: string,
  maxAgeSeconds: number = DEFAULT_REFRESH_MAX_AGE
) {
  if (typeof document === "undefined") return

  const isSecure =
    typeof window !== "undefined" && window.location.protocol === "https:"
  const secureFlag = isSecure ? "; Secure" : ""
  document.cookie = `${name}=${encodeURIComponent(value)}; path=/; max-age=${maxAgeSeconds}; SameSite=Lax${secureFlag}`
}

/**
 * Gets a cookie value by name from document.cookie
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
 * Deletes a cookie by name
 */
export function deleteCookie(name: string) {
  if (typeof document === "undefined") return
  document.cookie = `${name}=; path=/; max-age=0; expires=Thu, 01 Jan 1970 00:00:00 GMT; SameSite=Lax`
}

/**
 * Checks if a JWT token is expired (without heavy external libraries)
 */
export function isTokenExpired(token: string): boolean {
  if (!token) return true
  try {
    const parts = token.split(".")
    if (parts.length !== 3) return true

    const base64 = parts[1].replace(/-/g, "+").replace(/_/g, "/")
    const jsonPayload = decodeURIComponent(
      atob(base64)
        .split("")
        .map((c) => "%" + ("00" + c.charCodeAt(0).toString(16)).slice(-2))
        .join("")
    )
    const decoded = JSON.parse(jsonPayload)

    if (!decoded.exp) return false
    // Buffer by 5 seconds
    return decoded.exp * 1000 <= Date.now() + 5000
  } catch {
    return true
  }
}

/**
 * Decodes user payload from JWT token
 */
export function decodeTokenPayload(token: string): any | null {
  if (!token) return null
  try {
    const parts = token.split(".")
    if (parts.length !== 3) return null
    const base64 = parts[1].replace(/-/g, "+").replace(/_/g, "/")
    const jsonPayload = decodeURIComponent(
      atob(base64)
        .split("")
        .map((c) => "%" + ("00" + c.charCodeAt(0).toString(16)).slice(-2))
        .join("")
    )
    return JSON.parse(jsonPayload)
  } catch {
    return null
  }
}

/**
 * Cookie lifetime for a token, taken from its `exp` claim so the browser keeps
 * the token for exactly as long as the API accepts it.
 */
function getTokenRemainingSeconds(
  token: string | undefined,
  fallbackSeconds: number
): number {
  if (!token) return fallbackSeconds

  const payload = decodeTokenPayload(token)
  if (!payload || typeof payload.exp !== "number") return fallbackSeconds

  return Math.max(Math.floor(payload.exp - Date.now() / 1000), 0)
}

/**
 * Sets auth session profile, accessToken, and refreshToken in localStorage and cookies.
 */
export function setAuthSession({
  user,
  accessToken,
  refreshToken,
}: AuthSessionData) {
  if (typeof window !== "undefined") {
    const accessMaxAge = getTokenRemainingSeconds(
      accessToken,
      DEFAULT_ACCESS_MAX_AGE
    )
    const refreshMaxAge = getTokenRemainingSeconds(
      refreshToken,
      DEFAULT_REFRESH_MAX_AGE
    )
    // The session flag follows the refresh token, so edge middleware keeps the
    // operator signed in for the whole refresh window (30 days by default).
    const maxAge = refreshToken ? refreshMaxAge : DEFAULT_REFRESH_MAX_AGE

    // Non-sensitive session flag for Next.js edge middleware awareness
    setCookie("ak_session", "true", maxAge)

    if (accessToken) {
      setCookie(COOKIE_ACCESS_TOKEN, accessToken, accessMaxAge)
      setCookie(COOKIE_TOKEN_ALIAS, accessToken, accessMaxAge)
      localStorage.setItem(STORAGE_TOKEN, accessToken)
      localStorage.setItem(STORAGE_AK_TOKEN, accessToken)
    }

    if (refreshToken) {
      setCookie(COOKIE_REFRESH_TOKEN, refreshToken, refreshMaxAge)
      localStorage.setItem("refreshToken", refreshToken)
      localStorage.setItem("ak_refreshToken", refreshToken)
    }

    if (user) {
      const userRole = user.role || user.roleName || (user as any).roleCode || ""
      setCookie("ak_role", userRole, maxAge)
      const hasRbac = Boolean(
        isUserSuperAdmin(user) ||
        user.permissions?.some(
          (p: any) =>
            (p.module || "").toLowerCase().includes("role permission") ||
            (p.module || "").toLowerCase().includes("rbac")
        )
      )
      setCookie("ak_rbac", hasRbac ? "true" : "false", maxAge)
      const userJson = JSON.stringify(user)
      localStorage.setItem(STORAGE_USER, userJson)
      localStorage.setItem(STORAGE_AK_USER, userJson)
      window.dispatchEvent(new Event("ak-permissions-updated"))
    }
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
 * Retrieves the current access token, preferring one that has not expired.
 * An expired cookie must not hide a newer token stored after a silent refresh.
 */
export function getAccessToken(): string | null {
  const candidates: string[] = []
  const cookieToken =
    getCookie(COOKIE_ACCESS_TOKEN) || getCookie(COOKIE_TOKEN_ALIAS)
  if (cookieToken) candidates.push(cookieToken)

  if (typeof window !== "undefined") {
    const stored =
      localStorage.getItem(STORAGE_TOKEN) ||
      localStorage.getItem(STORAGE_AK_TOKEN)
    if (stored) candidates.push(stored)
  }

  return candidates.find((token) => !isTokenExpired(token)) || candidates[0] || null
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
 * Checks whether user currently has an active session
 */
export function isAuthenticated(): boolean {
  if (typeof document !== "undefined") {
    const hasSessionCookie = Boolean(getCookie("ak_session") || getCookie("accessToken") || getCookie("token"))
    if (hasSessionCookie) return true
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
 * Retrieves the current refresh token from cookies or localStorage
 */
export function getStoredRefreshToken(): string | null {
  const candidates: string[] = []

  if (typeof window !== "undefined") {
    const stored =
      localStorage.getItem("refreshToken") ||
      localStorage.getItem("ak_refreshToken")
    if (stored) candidates.push(stored)
  }

  const cookieToken = getCookie(COOKIE_REFRESH_TOKEN)
  if (cookieToken) candidates.push(cookieToken)

  return candidates.find((token) => !isTokenExpired(token)) || null
}

/**
 * Clears session data from localStorage and non-sensitive frontend cookies
 */
export function clearAuthSession() {
  // Clear frontend session flag
  deleteCookie("ak_session")
  deleteCookie("ak_role")
  deleteCookie("ak_rbac")
  deleteCookie(COOKIE_ACCESS_TOKEN)
  deleteCookie(COOKIE_TOKEN_ALIAS)
  deleteCookie(COOKIE_REFRESH_TOKEN)

  // Clear localStorage
  if (typeof window !== "undefined") {
    localStorage.removeItem(STORAGE_TOKEN)
    localStorage.removeItem(STORAGE_AK_TOKEN)
    localStorage.removeItem(STORAGE_USER)
    localStorage.removeItem(STORAGE_AK_USER)
    localStorage.removeItem("refreshToken")
    localStorage.removeItem("ak_refreshToken")
  }
}

/**
 * Fully logs out user, notifies backend if available, and redirects to /login
 */
export async function logout(apiUrl?: string) {
  try {
    const baseApi = apiUrl ? apiUrl.replace(/\/$/, "") : getApiUrl()

    const token = getAccessToken()
    const user = getStoredUser()
    const headers: Record<string, string> = { "Content-Type": "application/json" }
    if (token) headers["Authorization"] = `Bearer ${token}`
    if (user?.email) headers["x-user-email"] = user.email
    if (user?.name) headers["x-user-name"] = user.name
    const userRole = user?.role || (user as any)?.roleCode || (user as any)?.roleName
    if (userRole) headers["x-user-role"] = userRole

    // Call backend to invalidate refresh token and record audit trail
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
