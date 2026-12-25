/**
 * Centralized API URL resolver and the single fetch wrapper.
 *
 * The browser never sees a JWT. `accessToken` and `refreshToken` are HttpOnly
 * cookies; `apiFetch` only sets `credentials: "include"`. When the access cookie
 * has expired the API renews it inside the same request, so there is no client
 * refresh call and no retry loop here.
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
 */
export function getEndpoint(path: string): string {
  const baseUrl = getApiUrl();
  let cleanPath = path ? path.trim() : "";

  if (cleanPath.startsWith("/api/")) {
    cleanPath = cleanPath.substring(5);
  } else if (cleanPath === "/api") {
    cleanPath = "";
  } else if (cleanPath.startsWith("api/")) {
    cleanPath = cleanPath.substring(4);
  } else if (cleanPath === "api") {
    cleanPath = "";
  }

  cleanPath = cleanPath.replace(/^\/+/, "");

  return cleanPath ? `${baseUrl}/${cleanPath}` : baseUrl;
}

import { clearAuthSession, getStoredUser, setAuthSession, type AuthUser } from "./auth";

/**
 * Double-submit CSRF token for cross-site deployments. Same-site deployments can
 * read it from the cookie; split deployments receive it in the login/`me` body.
 */
const CSRF_COOKIE = "ak_csrf";
const CSRF_HEADER = "x-csrf-token";
const UNSAFE_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

let csrfToken: string | null = null;

export function setCsrfToken(token?: string | null) {
  csrfToken = token?.trim() || null;
}

export function getCsrfToken(): string | null {
  if (csrfToken) return csrfToken;
  if (typeof document === "undefined") return null;

  const match = document.cookie
    .split("; ")
    .find((entry) => entry.startsWith(`${CSRF_COOKIE}=`));
  return match ? decodeURIComponent(match.split("=").slice(1).join("=")) : null;
}

function redirectToLogin() {
  if (typeof window === "undefined") return;
  if (window.location.pathname === "/login") return;

  clearAuthSession();
  const from = window.location.pathname + window.location.search;
  const next = from.startsWith("/login")
    ? "/login?expired=1"
    : `/login?expired=1&from=${encodeURIComponent(from)}`;
  window.location.href = next;
}

/**
 * Fetches the authoritative session from the API. Used by the app shell boot;
 * an expired access cookie is renewed transparently by the backend inside this
 * single request.
 */
export async function ensureSession(): Promise<AuthUser | null> {
  if (typeof window === "undefined") return null;

  const response = await fetch(`${getApiUrl()}/auth/me`, {
    method: "GET", credentials: "include", cache: "no-store",
    headers: { "Content-Type": "application/json" }, signal: AbortSignal.timeout(20000),
  });
  if (response.status === 401 || response.status === 403) {
    clearAuthSession();
    return null;
  }
  if (!response.ok) throw new Error("Session service unavailable");
  const json = await response.json();
  const payload = json?.data ?? json;
  const user = payload?.user as AuthUser | undefined;
  if (!user) throw new Error("Incomplete session response");
  if (payload.csrfToken) setCsrfToken(payload.csrfToken);
  setAuthSession({ user });
  return user;
}

/**
 * Universal fetch wrapper:
 * - `credentials: "include"` so the HttpOnly session cookies travel
 * - no `Authorization` header, no token handling, no client refresh call
 * - `x-csrf-token` on state-changing requests (double-submit)
 * - a genuine 401 clears the cached profile and sends the operator to /login
 */
export async function apiFetch(input: string | URL | Request, init: RequestInit = {}): Promise<Response> {
  const targetUrl =
    typeof input === "string" && !input.startsWith("http") ? getEndpoint(input) : input;
  const urlString = typeof targetUrl === "string" ? targetUrl : targetUrl.toString();
  const isAuthCall =
    urlString.includes("/auth/login") ||
    urlString.includes("/auth/logout") ||
    urlString.includes("/auth/me");

  const method = (init.method || "GET").toUpperCase();

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(init.headers as Record<string, string>),
  };

  if (UNSAFE_METHODS.has(method)) {
    const token = getCsrfToken();
    if (token && !headers[CSRF_HEADER]) {
      headers[CSRF_HEADER] = token;
    }
  }

  const deadline = AbortSignal.timeout(45000);
  const response = await fetch(targetUrl, {
    ...init,
    signal: init.signal ? AbortSignal.any([init.signal, deadline]) : deadline,
    credentials: "include",
    headers,
  });

  if (response.status === 401 && !isAuthCall) {
    redirectToLogin();
  }

  return response;
}

export default API_URL;
