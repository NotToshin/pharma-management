import { Request, Response, NextFunction } from "express";
import { AppError } from "../errors";
import {
  CSRF_COOKIE,
  CSRF_HEADER,
  checkCsrfToken,
  shouldUseCrossSiteCookies,
} from "./token";

/**
 * Double-submit CSRF protection for split-origin deployments.
 *
 * Same-site deployments (the recommended topology) keep `SameSite=Lax` cookies,
 * which already block cross-site unsafe requests. When the browser origin and
 * the API host differ, the auth cookies must be `SameSite=None`, so every
 * state-changing request must also echo the CSRF token that was returned in the
 * login/`me` body against the readable `ak_csrf` cookie.
 *
 * Login and logout are exempt: login has no token yet and logout is idempotent.
 */
const EXEMPT_SUFFIXES = ["/auth/login", "/auth/logout"];
const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

export const csrfProtection = (
  req: Request,
  _res: Response,
  next: NextFunction
): void => {
  if (SAFE_METHODS.has(req.method)) return next();
  if (EXEMPT_SUFFIXES.some((suffix) => req.path.endsWith(suffix))) return next();
  if (!shouldUseCrossSiteCookies(req)) return next();

  const cookieToken = req.cookies?.[CSRF_COOKIE];
  const headerToken = req.headers[CSRF_HEADER];

  if (
    typeof cookieToken !== "string" ||
    typeof headerToken !== "string" ||
    !checkCsrfToken(headerToken, cookieToken)
  ) {
    return next(
      new AppError(
        "CSRF verification failed. Reload the page and try again.",
        403
      )
    );
  }

  return next();
};
