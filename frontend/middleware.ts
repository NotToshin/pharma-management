import { NextResponse } from "next/server"
import type { NextRequest } from "next/server"

/**
 * The API keeps `accessToken` and `refreshToken` in HttpOnly cookies, so this
 * middleware never reads them. It only checks the non-sensitive `ak_session`
 * flag written after a successful login. The API still authenticates every
 * request; a forged flag can open a page but not a single protected endpoint.
 *
 * `token` and `ak_token` are the retired client-managed aliases. They are the
 * only cookie names deleted here: `accessToken` / `refreshToken` belong to the
 * API and must not be cleared by the frontend host.
 */
const LEGACY_CLIENT_COOKIES = ["token", "ak_token"]

export function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl

  // 1. Bypass static files, internal Next.js assets, and Next API routes
  if (
    pathname.startsWith("/_next") ||
    pathname.startsWith("/api") ||
    pathname.includes(".")
  ) {
    return NextResponse.next()
  }

  // 2. Session awareness comes from the non-sensitive flag only
  const hasValidSession = request.cookies.get("ak_session")?.value === "true"
  const isLoginPage = pathname === "/login"
  const isRootPage = pathname === "/"

  // 3. Root landing page handling. It resolves the first permitted module on
  // the client, where the cached permission matrix is available.
  if (isRootPage) {
    if (hasValidSession) {
      return NextResponse.next()
    }
    return NextResponse.redirect(new URL("/login", request.url))
  }

  // 4. Authenticated user visiting /login -> send to the landing resolver, not
  // straight to /dashboard (a role may not have Dashboard access).
  // expired=1 is an explicit sign-in request from the app shell. Honor it and
  // drop the client-side session flags so they cannot bounce the browser back.
  if (isLoginPage) {
    if (request.nextUrl.searchParams.get("expired") === "1") {
      const response = NextResponse.next()
      for (const name of ["ak_session", "ak_role", "ak_rbac", ...LEGACY_CLIENT_COOKIES]) {
        response.cookies.delete(name)
      }
      return response
    }
    if (hasValidSession) {
      return NextResponse.redirect(new URL("/", request.url))
    }
    return NextResponse.next()
  }

  // 5. Unauthenticated user trying to access protected routes -> redirect to /login
  if (!hasValidSession) {
    const loginUrl = new URL("/login", request.url)
    if (pathname && pathname !== "/dashboard") {
      loginUrl.searchParams.set("from", pathname)
    }
    return NextResponse.redirect(loginUrl)
  }

  // 6. RBAC Route Protection: /settings/rbac is restricted to accounts with Super Admin or RBAC permission
  if (pathname.startsWith("/settings/rbac")) {
    const roleCookie = request.cookies.get("ak_role")?.value
    const rbacFlag = request.cookies.get("ak_rbac")?.value
    const normalizedRole = (roleCookie || "").replace(/[\s_]+/g, "").toUpperCase()

    // If role is detected and neither SUPERADMIN nor RBAC permitted, redirect to dashboard (keep session active, no logout)
    const isSuperAdminRole =
      normalizedRole.includes("SUPERADMIN") ||
      normalizedRole.includes("SUPERADMINISTRATOR")

    const hasClearance = isSuperAdminRole || rbacFlag === "true"

    if (normalizedRole && !hasClearance) {
      const redirectUrl = new URL("/dashboard", request.url)
      redirectUrl.searchParams.set("unauthorized", "rbac")
      return NextResponse.redirect(redirectUrl)
    }
  }

  return NextResponse.next()
}

export const config = {
  matcher: [
    "/((?!api|_next/static|_next/image|favicon.ico|manifest.webmanifest|sw.js|offline.html|icons/).*)",
  ],
}
