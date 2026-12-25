import jwt, { SignOptions } from "jsonwebtoken";
import crypto from "crypto";
import { CookieOptions, Request, Response } from "express";
import config from "../config";

/**
 * Session cookies are the only place a token is ever stored. They are HttpOnly,
 * so no browser script can read, forge, overwrite, or delete them.
 */
export const ACCESS_TOKEN_COOKIE = "accessToken";
export const REFRESH_TOKEN_COOKIE = "refreshToken";
/**
 * Legacy cookies set by earlier clients. They are never written again; login,
 * refresh, logout and the frontend delete leftover copies so an old JWT cannot
 * linger in `document.cookie`.
 */
export const LEGACY_ACCESS_TOKEN_COOKIE = "token";
export const LEGACY_CLIENT_TOKEN_COOKIE = "ak_token";
/**
 * Double-submit CSRF token for cross-site deployments. Readable by the app so
 * `apiFetch` can echo it in `x-csrf-token`; it is never a credential by itself.
 */
export const CSRF_COOKIE = "ak_csrf";
export const CSRF_HEADER = "x-csrf-token";

const JWT_ACCESS_SECRET = config.jwt.access_secret;
const JWT_REFRESH_SECRET = config.jwt.refresh_secret;

const ACCESS_TOKEN_EXPIRY = config.jwt.access_expires_in;
const REFRESH_TOKEN_EXPIRY = config.jwt.refresh_expires_in;

export const JWT_ISSUER = "ak-pharma-api";
export const JWT_AUDIENCE = "ak-pharma-web";

export interface AccessTokenPayload {
  /** User id. Mirrors `sub` so older code that read `userId` keeps working. */
  sub: string;
  userId: string;
  email: string;
  /** Canonical role code, for audit context only. Authorization re-reads the DB. */
  role: string;
  sessionId: string;
  iat?: number;
  exp?: number;
  iss?: string;
  aud?: string;
}

export interface RefreshTokenPayload {
  sub: string;
  userId: string;
  sessionId: string;
  tokenId: string;
  iat?: number;
  exp?: number;
  iss?: string;
  aud?: string;
}

export interface AccessTokenInput {
  userId: string;
  email: string;
  role: string;
  sessionId: string;
}

export interface RefreshTokenInput {
  userId: string;
  sessionId: string;
}

const DEFAULT_ACCESS_TTL_MS = 5 * 60 * 1000; // 5 minutes
const DEFAULT_REFRESH_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

/** Converts a jsonwebtoken `expiresIn` value ("5m", "30d", 900, ...) to milliseconds. */
export const durationToMs = (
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

/** Access-token lifetime in ms (JWT_ACCESS_EXPIRES_IN, default 5m). */
export const getAccessTokenTtlMs = (): number =>
  durationToMs(ACCESS_TOKEN_EXPIRY, DEFAULT_ACCESS_TTL_MS);

/** Refresh-token lifetime in ms (JWT_REFRESH_EXPIRES_IN, default 30d). */
export const getRefreshTokenTtlMs = (): number =>
  durationToMs(REFRESH_TOKEN_EXPIRY, DEFAULT_REFRESH_TTL_MS);

/** Rolling session lifetime in ms (SESSION_ABSOLUTE_DAYS, default 365 days). */
export const getAbsoluteSessionTtlMs = (): number =>
  Math.max(1, config.session.absoluteDays) * 24 * 60 * 60 * 1000;

/** Short window in ms during which the previous refresh token is still accepted. */
export const getRefreshGraceMs = (): number =>
  Math.max(0, config.session.refreshGraceSeconds) * 1000;

/** Seconds until `instant`, never negative and never zero (jsonwebtoken needs > 0). */
const secondsUntil = (instant: Date): number =>
  Math.max(1, Math.floor((instant.getTime() - Date.now()) / 1000));

/**
 * Signs a short-lived access token. The TTL is capped by the session's absolute
 * expiry so an access token can never outlive its session.
 */
export const signAccessToken = (
  input: AccessTokenInput,
  sessionExpiresAt: Date
): string => {
  const capMs = Math.max(1, sessionExpiresAt.getTime() - Date.now());
  const ttlSeconds = Math.max(
    1,
    Math.min(Math.floor(getAccessTokenTtlMs() / 1000), Math.floor(capMs / 1000))
  );

  return jwt.sign(
    {
      sub: input.userId,
      userId: input.userId,
      email: input.email,
      role: input.role,
      sessionId: input.sessionId,
    },
    JWT_ACCESS_SECRET,
    {
      expiresIn: ttlSeconds,
      issuer: JWT_ISSUER,
      audience: JWT_AUDIENCE,
    } as SignOptions
  );
};

/**
 * Signs a refresh token that always expires with the session (never later).
 */
export const signRefreshToken = (
  input: RefreshTokenInput,
  sessionExpiresAt: Date
): string => {
  const expiresIn = secondsUntil(sessionExpiresAt);

  return jwt.sign(
    {
      sub: input.userId,
      userId: input.userId,
      sessionId: input.sessionId,
      tokenId: crypto.randomUUID(),
    },
    JWT_REFRESH_SECRET,
    {
      expiresIn,
      issuer: JWT_ISSUER,
      audience: JWT_AUDIENCE,
    } as SignOptions
  );
};

export const verifyAccessToken = (token: string): AccessTokenPayload => {
  const decoded = jwt.verify(token, JWT_ACCESS_SECRET, {
    issuer: JWT_ISSUER,
    audience: JWT_AUDIENCE,
  }) as AccessTokenPayload;

  if (!decoded?.sub || !decoded?.sessionId) {
    throw new jwt.JsonWebTokenError("Access token is missing required claims.");
  }

  decoded.userId = decoded.userId || decoded.sub;
  return decoded;
};

export const verifyRefreshToken = (token: string): RefreshTokenPayload => {
  const decoded = jwt.verify(token, JWT_REFRESH_SECRET, {
    issuer: JWT_ISSUER,
    audience: JWT_AUDIENCE,
  }) as RefreshTokenPayload;

  if (!decoded?.sub || !decoded?.sessionId) {
    throw new jwt.JsonWebTokenError("Refresh token is missing required claims.");
  }

  decoded.userId = decoded.userId || decoded.sub;
  return decoded;
};

export const hashToken = (token: string): string =>
  crypto.createHash("sha256").update(token).digest("hex");

export const compareTokenHash = (token: string, storedHash: string): boolean => {
  const tokenHash = hashToken(token);
  const storedBuf = Buffer.from(storedHash, "hex");
  const hashBuf = Buffer.from(tokenHash, "hex");

  if (storedBuf.length !== hashBuf.length) {
    return false;
  }

  return crypto.timingSafeEqual(storedBuf, hashBuf);
};

/**
 * Keeps the cookie alive for exactly as long as the token it carries.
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
 * True when the browser origin and the API host are different hosts. That
 * includes split deployments such as a frontend on one `*.vercel.app` host and
 * the API on another, which the public suffix list treats as different sites.
 * Browsers only attach a cookie to those cross-site API calls when it is
 * `SameSite=None`, so the attribute is decided from the request itself.
 *
 * `NODE_ENV` is deliberately not used: a deployment does not always report
 * exactly `"production"`, which would silently produce `SameSite=Lax` cookies
 * that the browser then refuses to send cross-site.
 */
export const shouldUseCrossSiteCookies = (req: Request): boolean => {
  const origin = req.headers.origin;

  // No Origin means a non-browser caller (curl, server-to-server) or a
  // same-origin navigation; there is no cross-site cookie to accommodate.
  if (typeof origin !== "string" || origin.length === 0) {
    return false;
  }

  let originHost: string;
  try {
    originHost = new URL(origin).hostname.toLowerCase();
  } catch {
    return false;
  }

  const requestHost = (req.hostname || "").toLowerCase();
  if (!requestHost) {
    // Unknown API host: prefer the attribute that works in every topology.
    return true;
  }

  return originHost !== requestHost;
};

/**
 * Shared attributes for every auth cookie.
 *
 * - `httpOnly` keeps the JWT away from `document.cookie` and local storage.
 * - `secure` sends the cookie over HTTPS only (Chrome and Firefox also accept
 *   it from `http://localhost`, which keeps local development working).
 * - `sameSite` is `none` for cross-site requests and `lax` when the frontend
 *   shares the API host.
 * - `path: "/"` lets every API route receive the cookie.
 */
const getAuthCookieBaseOptions = (crossSite: boolean): CookieOptions => ({
  httpOnly: true,
  secure: true,
  sameSite: crossSite ? "none" : "lax",
  path: "/",
});

export const getAccessTokenCookieOptions = (
  accessToken?: string,
  crossSite = false
): CookieOptions => ({
  ...getAuthCookieBaseOptions(crossSite),
  maxAge: getTokenRemainingMs(accessToken, getAccessTokenTtlMs()),
});

export const getRefreshTokenCookieOptions = (
  refreshToken?: string,
  crossSite = false
): CookieOptions => ({
  ...getAuthCookieBaseOptions(crossSite),
  maxAge: getTokenRemainingMs(refreshToken, getRefreshTokenTtlMs()),
});

/** Clearing must reuse the same attributes or the browser keeps the cookie. */
export const getClearCookieOptions = (crossSite = false): CookieOptions =>
  getAuthCookieBaseOptions(crossSite);

/** The CSRF token is intentionally readable by the app (double-submit pattern). */
export const getCsrfCookieOptions = (crossSite: boolean): CookieOptions => ({
  httpOnly: false,
  secure: true,
  sameSite: crossSite ? "none" : "lax",
  path: "/",
  maxAge: getAbsoluteSessionTtlMs(),
});

export const createCsrfToken = (): string =>
  crypto.randomBytes(32).toString("hex");

/** Constant-time comparison for the double-submit CSRF token. */
export const checkCsrfToken = (headerToken: string, cookieToken: string): boolean => {
  if (!headerToken || !cookieToken) return false;
  const header = Buffer.from(headerToken);
  const cookie = Buffer.from(cookieToken);
  if (header.length !== cookie.length) return false;
  return crypto.timingSafeEqual(header, cookie);
};

/** Sets both rotated session cookies on a login or transparent renewal. */
export const setAuthCookies = (
  res: Response,
  accessToken: string,
  refreshToken: string,
  crossSite = false
): void => {
  res.cookie(
    ACCESS_TOKEN_COOKIE,
    accessToken,
    getAccessTokenCookieOptions(accessToken, crossSite)
  );
  res.cookie(
    REFRESH_TOKEN_COOKIE,
    refreshToken,
    getRefreshTokenCookieOptions(refreshToken, crossSite)
  );
};

/**
 * Expires the session cookies plus the retired client-managed aliases. The CSRF
 * cookie is removed with them so a signed-out browser keeps no usable token.
 */
export const clearAuthCookies = (res: Response, crossSite = false): void => {
  const options = getClearCookieOptions(crossSite);
  for (const name of [
    ACCESS_TOKEN_COOKIE,
    REFRESH_TOKEN_COOKIE,
    LEGACY_ACCESS_TOKEN_COOKIE,
    LEGACY_CLIENT_TOKEN_COOKIE,
    CSRF_COOKIE,
  ]) {
    res.clearCookie(name, options);
  }
};
