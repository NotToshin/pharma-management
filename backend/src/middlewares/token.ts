import jwt, { SignOptions } from "jsonwebtoken";
import crypto from "crypto";
import { CookieOptions } from "express";
import config from "../config";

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

export const getAccessTokenCookieOptions = (accessToken?: string): CookieOptions => ({
  httpOnly: true,
  secure: isProduction,
  sameSite: isProduction ? "none" : "lax",
  maxAge: getTokenRemainingMs(
    accessToken,
    durationToMs(config.jwt.access_expires_in, DEFAULT_ACCESS_TTL_MS)
  ),
  path: "/",
});

export const getRefreshTokenCookieOptions = (refreshToken?: string): CookieOptions => ({
  httpOnly: true,
  secure: isProduction,
  sameSite: isProduction ? "none" : "lax",
  maxAge: getTokenRemainingMs(
    refreshToken,
    durationToMs(config.jwt.refresh_expires_in, DEFAULT_REFRESH_TTL_MS)
  ),
  path: "/",
});

export const getClearCookieOptions = (): CookieOptions => ({
  httpOnly: true,
  secure: isProduction,
  sameSite: isProduction ? "none" : "lax",
  path: "/",
});

