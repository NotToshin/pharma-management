import { Request, Response } from "express";
import { authService } from "../services/authService";
import { sendResponse } from "../utils/response";
import { catchAsync } from "../utils/catchAsync";
import {
  CSRF_COOKIE,
  REFRESH_TOKEN_COOKIE,
  clearAuthCookies,
  createCsrfToken,
  getCsrfCookieOptions,
  setAuthCookies,
  shouldUseCrossSiteCookies,
} from "../middlewares/token";

/**
 * Tokens never appear in a JSON body. The browser receives them only as
 * HttpOnly cookies, so client code can neither read nor persist them.
 */
export const login = catchAsync(async (req: Request, res: Response) => {
  const { email, password } = req.body;

  const result = await authService.login(email, password, {
    userAgent: req.headers["user-agent"] as string | undefined,
    ipAddress: req.ip,
  });

  const crossSite = shouldUseCrossSiteCookies(req);
  const csrfToken = createCsrfToken();

  // Cookie lifetime is read from each token's `exp` so it always matches the
  // configured expiry and the session's absolute end.
  setAuthCookies(res, result.accessToken, result.refreshToken, crossSite);
  res.cookie(CSRF_COOKIE, csrfToken, getCsrfCookieOptions(crossSite));

  // `csrfToken` is not a credential: it only proves the caller can read the
  // response body, and is echoed back in `x-csrf-token` for cross-site writes.
  sendResponse(res, 200, "Login successful", {
    user: result.user,
    csrfToken,
  });
});

export const me = catchAsync(async (req: Request, res: Response) => {
  const result = await authService.me(req.user!, req.session ?? null);

  const crossSite = shouldUseCrossSiteCookies(req);
  const csrfToken =
    (req.cookies?.[CSRF_COOKIE] as string | undefined) || createCsrfToken();
  if (!req.cookies?.[CSRF_COOKIE]) {
    res.cookie(CSRF_COOKIE, csrfToken, getCsrfCookieOptions(crossSite));
  }

  sendResponse(res, 200, "Session retrieved successfully", {
    ...result,
    csrfToken,
  });
});

export const updateProfile = catchAsync(async (req: Request, res: Response) => {
  const user = await authService.updateProfile(req.user!.id, req.body);

  sendResponse(res, 200, "Profile updated successfully", { user });
});

/**
 * Logout revokes only the browser's own session. It always answers 200 and
 * clears cookies, even when the refresh cookie is already invalid, so a stale
 * browser can never get stuck in a signed-in state.
 */
export const logout = catchAsync(async (req: Request, res: Response) => {
  const incomingRefreshToken = req.cookies?.[REFRESH_TOKEN_COOKIE];

  await authService.logout(incomingRefreshToken);
  clearAuthCookies(res, shouldUseCrossSiteCookies(req));

  sendResponse(res, 200, "Logout successful");
});

/** Revokes every other device while keeping this browser signed in. */
export const revokeOtherSessions = catchAsync(async (req: Request, res: Response) => {
  const result = await authService.revokeOtherSessions(req.user!.id, req.session!.id);
  sendResponse(res, 200, "Other sessions revoked", result);
});
