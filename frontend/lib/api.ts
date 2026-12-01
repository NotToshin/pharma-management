/**
 * Centralized API URL Resolver and Endpoint Helper
 * 
 * Configures the backend API URL dynamically from environment variables.
 * Guarantees that `/api` is always present at the end of the base URL,
 * stripping trailing slashes and preventing missing or duplicate `/api` path segments.
 */

/**
 * Normalizes and returns the backend API base URL from process.env.NEXT_PUBLIC_API_URL.
 * Safely falls back to "http://localhost:5000/api" when unset to prevent build-time evaluation crashes.
 */
export function getApiUrl(): string {
  const envUrl = process.env.NEXT_PUBLIC_API_URL?.trim() || "http://localhost:5000/api";

  // Strip trailing slashes
  let cleanUrl = envUrl.replace(/\/+$/, "");

  // Ensure /api is at the end of base URL
  if (!cleanUrl.endsWith("/api")) {
    cleanUrl = `${cleanUrl}/api`;
  }

  return cleanUrl;
}

/**
 * Exported constant for direct usage: `${API_URL}/orders`
 */
export const API_URL = getApiUrl();

/**
 * Safely constructs a complete API endpoint URL.
 * Prevents missing or duplicate `/api` prefixes and extra slashes.
 * 
 * Usage examples:
 * - getEndpoint("/orders") -> "http://localhost:5000/api/orders"
 * - getEndpoint("orders") -> "http://localhost:5000/api/orders"
 * - getEndpoint("/api/orders") -> "http://localhost:5000/api/orders"
 */
export function getEndpoint(path: string): string {
  const baseUrl = getApiUrl();
  let cleanPath = path ? path.trim() : "";

  // Strip leading "/api/" or exact "/api" to prevent /api/api duplication
  if (cleanPath.startsWith("/api/")) {
    cleanPath = cleanPath.substring(5);
  } else if (cleanPath === "/api") {
    cleanPath = "";
  } else if (cleanPath.startsWith("api/")) {
    cleanPath = cleanPath.substring(4);
  } else if (cleanPath === "api") {
    cleanPath = "";
  }

  // Strip all leading slashes
  cleanPath = cleanPath.replace(/^\/+/, "");

  return cleanPath ? `${baseUrl}/${cleanPath}` : baseUrl;
}

import { clearAuthSession, getStoredUser, setAuthSession } from "./auth";

let refreshInFlight: Promise<boolean> | null = null;
// Incremented after every successful rotation. A request that 401s because a
// parallel refresh already happened can simply retry with the new cookies
// instead of rotating the refresh token a second time.
let sessionVersion = 0;

function redirectToLogin() {
  if (typeof window === "undefined") return;
  if (window.location.pathname === "/login") return;

  // The API owns accessToken/refreshToken cookies; JavaScript only clears the
  // cached flags and profile before the full navigation to the login page.
  clearAuthSession();
  const from = window.location.pathname + window.location.search;
  const next = from.startsWith("/login") ? "/login?expired=1" : `/login?expired=1&from=${encodeURIComponent(from)}`;
  window.location.href = next;
}

/**
 * Exchanges the HttpOnly refresh cookie for a fresh session. The request body
 * is empty: the browser sends the cookie automatically and no script can read
 * or replace its value.
 */
function postRefreshToken(): Promise<Response> {
  return fetch(`${getApiUrl()}/auth/refresh-token`, {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
  });
}

async function requestSessionRefresh(): Promise<boolean> {
  let refreshRes = await postRefreshToken().catch(() => null);
  if (!refreshRes) return false;

  if (refreshRes.status === 401) {
    // Refresh tokens are single-use. A parallel tab may have just rotated the
    // cookie; give the browser a moment to hold the new value, then retry once.
    await new Promise((resolve) => setTimeout(resolve, 250));
    refreshRes = await postRefreshToken().catch(() => null);
    if (!refreshRes) return false;
  }

  if (!refreshRes.ok) {
    if (refreshRes.status === 401 || refreshRes.status === 403) {
      redirectToLogin();
    }
    return false;
  }

  const refreshJson = await refreshRes.json().catch(() => null);
  const payload = refreshJson?.data || refreshJson;
  const updatedUser = payload?.user;

  setAuthSession({ user: updatedUser || getStoredUser() || undefined });
  sessionVersion += 1;
  return true;
}

/**
 * One shared refresh for every caller. Opening a page that fires several
 * requests at once must not rotate the refresh token more than once.
 */
export function refreshSession(): Promise<boolean> {
  if (typeof window === "undefined") {
    return Promise.resolve(false);
  }

  if (!refreshInFlight) {
    refreshInFlight = requestSessionRefresh().finally(() => {
      refreshInFlight = null;
    });
  }

  return refreshInFlight;
}

/**
 * Universal fetch interceptor for the cookie session:
 * - `credentials: include` on every request so the HttpOnly cookies travel
 * - automatic silent refresh on 401 and one retry of the failed request
 * - single-flight rotation shared by concurrent 401s
 * - redirect to /login?expired=1 only when the session cannot be restored
 */
export async function apiFetch(input: string | URL | Request, init: RequestInit = {}): Promise<Response> {
  const targetUrl = typeof input === "string" && !input.startsWith("http") ? getEndpoint(input) : input;
  const urlString = typeof targetUrl === "string" ? targetUrl : targetUrl.toString();
  const isAuthCall = urlString.includes("/auth/refresh-token") || urlString.includes("/auth/login");

  const storedUser = typeof window !== "undefined" ? getStoredUser() : null;

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(init.headers as Record<string, string>),
  };

  // Audit attribution only. Authorization comes exclusively from the HttpOnly
  // cookie, so no token header is ever built here.
  if (storedUser) {
    if (storedUser.email && !headers["x-user-email"]) {
      headers["x-user-email"] = storedUser.email;
    }
    if (storedUser.name && !headers["x-user-name"]) {
      headers["x-user-name"] = storedUser.name;
    }
    const userRole = storedUser.role || (storedUser as any).roleCode || (storedUser as any).roleName;
    if (userRole && !headers["x-user-role"]) {
      headers["x-user-role"] = userRole;
    }
  }

  const requestInit: RequestInit = {
    ...init,
    credentials: "include",
    headers,
  };

  const versionBeforeRequest = sessionVersion;
  const response = await fetch(targetUrl, requestInit);

  if (response.status !== 401 || isAuthCall) {
    return response;
  }

  // A parallel refresh may already have rotated the cookies while this request
  // was in flight; in that case one retry is enough.
  if (sessionVersion === versionBeforeRequest) {
    const refreshed = await refreshSession();
    if (!refreshed) {
      return response;
    }
  }

  return fetch(targetUrl, requestInit);
}

export default API_URL;
