import dotenv from "dotenv";
import path from "path";
import { SignOptions } from "jsonwebtoken";

dotenv.config({ path: path.join(process.cwd(), ".env") });

const requireEnv = (key: string): string => {
  const value = process.env[key];

  if (!value) {
    throw new Error(
      `Missing required environment variable: ${key}. Set it in your .env file.`
    );
  }

  return value;
};

const env = process.env.NODE_ENV || "development";

/**
 * Parses TRUST_PROXY into the value Express expects.
 * Default is one trusted hop (the platform proxy in front of the API).
 */
const parseTrustProxy = (value?: string): boolean | number | string => {
  const raw = (value ?? "1").trim();
  if (raw === "false" || raw === "0") return false;
  if (raw === "true") return true;
  if (/^\d+$/.test(raw)) return Number(raw);
  return raw;
};

const parseOrigins = (value?: string): string[] =>
  (value || "")
    .split(",")
    .map((origin) => origin.trim().replace(/\/+$/, ""))
    .filter(Boolean);

/**
 * Browser origins allowed to call the API with credentials. CORS must name each
 * origin explicitly because a credentialed request cannot use a wildcard.
 * Production deployments must set `CORS_ORIGINS` to the deployed frontend URL(s).
 */
const configuredCorsOrigins = parseOrigins(process.env.CORS_ORIGINS);

const corsOrigins =
  configuredCorsOrigins.length > 0
    ? configuredCorsOrigins
    : env === "production"
      ? []
      : ["http://localhost:3000", "http://127.0.0.1:3000"];

const config = {
  env,
  port: Number(process.env.PORT) || 5000,
  database_url: requireEnv("DATABASE_URL"),
  salt_rounds: Number(process.env.SALT_ROUNDS) || 12,
  /**
   * Express `trust proxy`. Vercel/most reverse proxies add exactly one hop, so
   * the client IP must be read through `req.ip` only when this is configured.
   * `false` disables `X-Forwarded-*`; a number is a hop count; any other value
   * (for example "loopback") is passed to Express as a subnet definition.
   */
  trust_proxy: parseTrustProxy(process.env.TRUST_PROXY),
  cors: {
    origins: corsOrigins,
  },
  jwt: {
    access_secret: requireEnv("JWT_ACCESS_SECRET"),
    refresh_secret: requireEnv("JWT_REFRESH_SECRET"),
    access_expires_in: (process.env.JWT_ACCESS_EXPIRES_IN || "5m") as SignOptions["expiresIn"],
    refresh_expires_in: (process.env.JWT_REFRESH_EXPIRES_IN || "30d") as SignOptions["expiresIn"],
  },
  session: {
    /** Renewable browser lifetime. Active sessions have no fixed login deadline. */
    absoluteDays: Math.max(1, Number(process.env.SESSION_ABSOLUTE_DAYS) || 365),
    /** Window in which the immediately previous refresh token is still accepted. */
    refreshGraceSeconds: Math.max(
      0,
      Number(process.env.REFRESH_GRACE_SECONDS ?? 45) || 0
    ),
  },
  // Signed Cloudinary uploads. The secret stays on the server and is only used
  // to sign short-lived upload parameters.
  cloudinary: {
    cloud_name: process.env.CLOUDINARY_CLOUD_NAME?.trim() || "",
    api_key: process.env.CLOUDINARY_API_KEY?.trim() || "",
    api_secret: process.env.CLOUDINARY_API_SECRET?.trim() || "",
  },
};

export default config;
