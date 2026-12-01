import { Request, Response } from "express";
import { authService } from "../services/authService";
import { sendResponse } from "../utils/response";
import { catchAsync } from "../utils/catchAsync";
import {
  REFRESH_TOKEN_COOKIE,
  clearAuthCookies,
  setAuthCookies,
  shouldUseCrossSiteCookies,
} from "../middlewares/token";

/**
 * Tokens never appear in a JSON body. The browser receives them only as
 * HttpOnly cookies, so client code can neither read nor persist them.
 */
export const login = catchAsync(async (req: Request, res: Response) => {
  const { email, password } = req.body;

  const result = await authService.login(email, password);

  // The cookie lifetime is read from each token's `exp` so it always matches
  // the configured JWT expiry.
  setAuthCookies(
    res,
    result.accessToken,
    result.refreshToken,
    shouldUseCrossSiteCookies(req)
  );

  sendResponse(res, 200, "Login successful", { user: result.user });
});

export const updateProfile = catchAsync(async (req: Request, res: Response) => {
  const user = await authService.updateProfile(req.user!.id, req.body);

  sendResponse(res, 200, "Profile updated successfully", { user });
});

export const refreshToken = catchAsync(async (req: Request, res: Response) => {
  // The refresh token is read from the HttpOnly cookie only. The browser sends
  // it automatically; no script can supply or inspect it.
  const incomingRefreshToken = req.cookies?.[REFRESH_TOKEN_COOKIE];

  const result = await authService.refreshToken(incomingRefreshToken);

  // Sliding session: rotate both cookies on every refresh.
  setAuthCookies(
    res,
    result.accessToken,
    result.refreshToken,
    shouldUseCrossSiteCookies(req)
  );

  sendResponse(res, 200, "Token refreshed successfully", { user: result.user });
});

export const logout = catchAsync(async (req: Request, res: Response) => {
  const incomingRefreshToken = req.cookies?.[REFRESH_TOKEN_COOKIE];

  await authService.logout(incomingRefreshToken);

  // Clear with the same attributes used to set the cookies.
  clearAuthCookies(res, shouldUseCrossSiteCookies(req));

  sendResponse(res, 200, "Logout successful");
});
