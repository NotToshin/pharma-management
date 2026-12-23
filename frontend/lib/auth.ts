/**
 * AK Pharma Authentication & Session Utilities
 *
 * The API owns the session: `accessToken` and `refreshToken` live only in
 * HttpOnly cookies, so this module never reads, writes, or decodes a JWT.
 * The browser keeps only the non-sensitive profile returned by
 * `GET /api/auth/me` (name, email, avatar, role code, permission matrix) so the
 * shell can render without a round-trip on every navigation.
 *
 * Privilege is never decided here: `isSuperAdmin` and every permission flag come
 * from the API response and are only used to hide UI that the API would reject.
 */
import { getApiUrl } from "./api"

export interface AuthUser {
  id: string
  name: string
  email: string
  role: string
  roleName?: string
  isSuperAdmin?: boolean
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

const STORAGE_USER = "user"
const STORAGE_AK_USER = "ak_user"

/**
 * Names left behind by the retired client-managed session. They are deleted,
 * never read or written. `accessToken` / `refreshToken` are HttpOnly and belong
 * to the API; these writes cannot touch them.
 */
const LEGACY_CLIENT_COOKIES = [
  "ak_session",
  "ak_role",
  "ak_rbac",
  "accessToken",
  "refreshToken",
  "token",
  "ak_token",
]
const LEGACY_TOKEN_STORAGE_KEYS = [
  "token",
  "ak_token",
  "refreshToken",
  "ak_refreshToken",
  "csrfToken",
]

function deleteCookie(name: string) {
  if (typeof document === "undefined") return
  document.cookie = `${name}=; path=/; max-age=0; expires=Thu, 01 Jan 1970 00:00:00 GMT; SameSite=Lax`
}

/**
 * One-way cleanup of the previous session flags and JS-managed tokens.
 * It only expires and removes; it never reads a token value.
 */
export function purgeLegacyClientTokens() {
  if (typeof window === "undefined") return

  for (const name of LEGACY_CLIENT_COOKIES) {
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
 * Stores the server-provided profile. No cookies, no flags: the API session
 * cookies are HttpOnly and the Next middleware is no longer a gate.
 */
export function setAuthSession({ user }: AuthSessionData) {
  if (typeof window === "undefined") return

  purgeLegacyClientTokens()

  if (user) {
    const userJson = JSON.stringify(user)
    localStorage.setItem(STORAGE_USER, userJson)
    localStorage.setItem(STORAGE_AK_USER, userJson)
    window.dispatchEvent(new Event("ak-permissions-updated"))
  }
}

/**
 * True only when the API said this operator is a super administrator.
 * There is deliberately no email, name, or role-text fallback.
 */
export function isUserSuperAdmin(user?: AuthUser | null): boolean {
  if (!user) return false
  return user.isSuperAdmin === true || user.role === "SUPER_ADMIN"
}

/**
 * Checks whether the signed-in operator is a field MIO. The API restricts these
 * accounts to rows they own, so their forms must keep the MIO field on their own
 * name instead of offering other officers.
 */
export function isMioUser(user?: AuthUser | null): boolean {
  if (!user) return false
  const role = `${user.role || ""} ${user.roleName || ""}`
    .replace(/[^a-z0-9]+/gi, "")
    .toUpperCase()
  return role.includes("MIO") || role.includes("MEDICALINFORMATION")
}

/**
 * True for the administrator security roles that approve and settle shared
 * finance records. Mirrors the API's ADMIN / ADMINISTRATOR role rule.
 */
export function isAdministratorUser(user?: AuthUser | null): boolean {
  if (!user) return false
  if (isUserSuperAdmin(user)) return true
  const keys = [user.role, user.roleName].map((value) =>
    (value || "").toUpperCase().replace(/[^A-Z0-9]/g, "")
  )
  return keys.some((key) => key === "ADMIN" || key === "ADMINISTRATOR")
}

/** Retrieves the currently stored user profile. */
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
 * Optimistic hint only. The API remains the authority; a stale cached profile is
 * corrected by the next `/api/auth/me` or by any 401.
 */
export function isAuthenticated(): boolean {
  return Boolean(getStoredUser())
}

/**
 * Merges a server-returned profile change into the stored session user without
 * touching tokens, then notifies mounted shells/sidebars.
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
 * Clears the cached profile. The HttpOnly session cookies are revoked by the
 * API on logout; JavaScript cannot and does not touch them.
 */
export function clearAuthSession() {
  purgeLegacyClientTokens()

  if (typeof window !== "undefined") {
    localStorage.removeItem(STORAGE_USER)
    localStorage.removeItem(STORAGE_AK_USER)
    window.dispatchEvent(new Event("ak-permissions-updated"))
  }
}

/**
 * Fully logs out: revokes the server session, clears the cache, redirects.
 */
export async function logout(apiUrl?: string) {
  try {
    const baseApi = apiUrl ? apiUrl.replace(/\/$/, "") : getApiUrl()

    // The browser attaches both HttpOnly cookies; no token header is needed.
    await fetch(`${baseApi}/auth/logout`, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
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
