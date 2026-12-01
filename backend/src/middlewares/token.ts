import jwt, { SignOptions } from "jsonwebtoken";
import crypto from "crypto";
import { CookieOptions, Response } from "express";
import config from "../config";

/**
 * Session cookies are the only place a token is ever stored. They are HttpOnly,
 * so no browser script can read, forge, overwrite, or delete them.
 */
export const ACCESS_TOKEN_COOKIE = "accessToken";
export const REFRESH_TOKEN_COOKIE = "refreshToken";
/**
 * Legacy cookie set by the previous client-side session code. It is never
 * written again; logout and refresh responses expire it, and the frontend
 * deletes any leftover copy so an old JWT cannot linger in `document.cookie`.
 */
export const LEGACY_ACCESS_TOKEN_COOKIE = "token";

const JWT_ACCESS_SECRET = config.jwt.access_secret;
const JWT_REFRESH_SECRET = config.jwt.refresh_secret;

const ACCESS_TOKEN_EXPIRY = config.jwt.access_expires_in;
const REFRESH_TOKEN_EXPIRY = config.jwt.refresh_expires_in;

export interface AccessTokenPayload {
  userId: string;
  email: string;
  role: string;
}

export interface RefreshTokenPayload {
  userId: string;
  tokenId: string;
}

export const generateAccessToken = (payload: AccessTokenPayload): string => {
  return jwt.sign(payload, JWT_ACCESS_SECRET, { expiresIn: ACCESS_TOKEN_EXPIRY });
};

export const generateRefreshToken = (payload: RefreshTokenPayload): string => {
  return jwt.sign(payload, JWT_REFRESH_SECRET, { expiresIn: REFRESH_TOKEN_EXPIRY });
};

export const verifyAccessToken = (token: string): AccessTokenPayload => {
  return jwt.verify(token, JWT_ACCESS_SECRET) as AccessTokenPayload;
};

export const verifyRefreshToken = (token: string): RefreshTokenPayload => {
  return jwt.verify(token, JWT_REFRESH_SECRET) as RefreshTokenPayload;
};

export const hashToken = (token: string): string => {
  return crypto.createHash("sha256").update(token).digest("hex");
};

export const compareTokenHash = (token: string, storedHash: string): boolean => {
  const tokenHash = hashToken(token);
  const storedBuf = Buffer.from(storedHash, "hex");
  const hashBuf = Buffer.from(tokenHash, "hex");

  if (storedBuf.length !== hashBuf.length) {
    return false;
  }

  return crypto.timingSafeEqual(storedBuf, hashBuf);
};

const isProduction = config.env === "production";

const DEFAULT_ACCESS_TTL_MS = 5 * 60 * 1000; // 5 minutes
const DEFAULT_REFRESH_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

/** Converts a jsonwebtoken `expiresIn` value ("5m", "30d", 900, ...) to milliseconds. */
const durationToMs = (
  value: SignOptions["expiresIn"] | undefined,
  fallbackMs: number
): number => {
  if (typeof value === "number") {
    return value > 0 ? value * 1000 : fallbackMs;
  }
  if (typeof value !== "string") {
    return fallbackMs;
  }

  const match = /^\s*(\d+(?:\.\d+)?)\s*(ms|s|m|h|d|w|y)?\s*$/i.exec(value);
  if (!match) {
    return fallbackMs;
  }

  const unitMs: Record<string, number> = {
    ms: 1,
    s: 1000,
    m: 60 * 1000,
    h: 60 * 60 * 1000,
    d: 24 * 60 * 60 * 1000,
    w: 7 * 24 * 60 * 60 * 1000,
    y: 365 * 24 * 60 * 60 * 1000,
  };
  const amount = Number(match[1]);
  const ms = amount * unitMs[(match[2] || "s").toLowerCase()];

  return Number.isFinite(ms) && ms > 0 ? ms : fallbackMs;
};

/**
 * Keeps the cookie alive for exactly as long as the token it carries. Using the
 * token's own `exp` means a `JWT_REFRESH_EXPIRES_IN=30d` refresh token can never
 * be discarded early by a shorter hardcoded cookie lifetime.
 */
const getTokenRemainingMs = (token: string | undefined, fallbackMs: number): number => {
  if (!token) {
    return fallbackMs;
  }

  const decoded = jwt.decode(token);
  if (!decoded || typeof decoded === "string" || typeof decoded.exp !== "number") {
    return fallbackMs;
  }

  return Math.max(decoded.exp * 1000 - Date.now(), 1000);
};

/**
 * Shared attributes for every auth cookie.
 *
 * - `httpOnly` keeps the JWT away from `document.cookie` and local storage.
 * - `secure` sends the cookie over HTTPS only (Chrome and Firefox also accept
 *   it from `http://localhost`, which keeps local development working).
 * - `sameSite` is `none` in production because the Next.js frontend and the API
 *   live on different sites; local development is same-site over `lax`.
 * - `path: "/"` lets every API route receive the cookie.
 */
const getAuthCookieBaseOptions = (): CookieOptions => ({
  httpOnly: true,
  secure: true,
  sameSite: isProduction ? "none" : "lax",
  path: "/",
});

export const getAccessTokenCookieOptions = (accessToken?: string): CookieOptions => ({
  ...getAuthCookieBaseOptions(),
  maxAge: getTokenRemainingMs(
    accessToken,
    durationToMs(config.jwt.access_expires_in, DEFAULT_ACCESS_TTL_MS)
  ),
});

export const getRefreshTokenCookieOptions = (refreshToken?: string): CookieOptions => ({
  ...getAuthCookieBaseOptions(),
  maxAge: getTokenRemainingMs(
    refreshToken,
    durationToMs(config.jwt.refresh_expires_in, DEFAULT_REFRESH_TTL_MS)
  ),
});

/** Clearing must reuse the same attributes or the browser keeps the cookie. */
export const getClearCookieOptions = (): CookieOptions => getAuthCookieBaseOptions();

/** Sets both rotated session cookies on a login or refresh response. */
export const setAuthCookies = (
  res: Response,
  accessToken: string,
  refreshToken: string
): void => {
  res.cookie(ACCESS_TOKEN_COOKIE, accessToken, getAccessTokenCookieOptions(accessToken));
  res.cookie(REFRESH_TOKEN_COOKIE, refreshToken, getRefreshTokenCookieOptions(refreshToken));
};

/** Expires the session cookies plus the retired client-managed `token` alias. */
export const clearAuthCookies = (res: Response): void => {
  const options = getClearCookieOptions();
  for (const name of [ACCESS_TOKEN_COOKIE, REFRESH_TOKEN_COOKIE, LEGACY_ACCESS_TOKEN_COOKIE]) {
    res.clearCookie(name, options);
  }
};

