import { Request, Response, NextFunction } from "express";
import { AppError } from "../errors";
import {
  LOGIN_LOCKOUT_MS,
  LOGIN_MAX_ATTEMPTS,
  LOGIN_WINDOW_MS,
} from "../constants/security";
import prisma from "../utils/prisma";

/**
 * Login throttle.
 *
 * Primary store: the `LoginAttempt` collection, so every API instance shares
 * the same failure counters (the API is deployed to Vercel/serverless, where an
 * in-process Map would multiply the allowed attempts by the number of workers).
 * Updates are atomic compare-and-set on `failures`; the unique `key` collapses
 * first-write races into a retry.
 *
 * Local fallback: if the running Prisma Client predates the `LoginAttempt`
 * model (for example a dev server that was not restarted after `prisma generate`),
 * an in-process Map keeps local login working and logs a warning. In
 * production this fallback is disabled: login fails closed with 503 rather
 * than silently weakening brute-force protection.
 */
const MAX_TRACKED = LOGIN_MAX_ATTEMPTS;
const RETENTION_MS = LOGIN_WINDOW_MS + LOGIN_LOCKOUT_MS;

interface LoginAttemptDelegate {
  findUnique: (args: any) => Promise<any>;
  create: (args: any) => Promise<any>;
  updateMany: (args: any) => Promise<{ count: number }>;
  deleteMany: (args: any) => Promise<{ count: number }>;
}

const delegate = (prisma as unknown as { loginAttempt?: LoginAttemptDelegate })
  .loginAttempt;

interface MemoryRecord {
  failures: number;
  windowStartedAt: number;
  lockedUntil: number | null;
  expiresAt: number;
}

const memory = new Map<string, MemoryRecord>();
let warnedAboutFallback = false;

const isProduction = () =>
  (process.env.NODE_ENV || "").trim().toLowerCase() === "production";

/**
 * Returns null only when the in-process fallback is permitted (local/dev).
 * Production must never authenticate without the shared LoginAttempt store.
 */
const resolveStore = (): LoginAttemptDelegate | null => {
  if (delegate) return delegate;
  if (isProduction()) {
    throw new AppError(
      "Login throttling is temporarily unavailable. Please try again shortly.",
      503
    );
  }
  if (!warnedAboutFallback) {
    warnedAboutFallback = true;
    console.warn(
      "LoginAttempt model not present in the running Prisma Client; using the in-process login throttle for local development. Run `npx prisma generate` and restart the API."
    );
  }
  return null;
};

const memoryStore = {
  getLock(key: string): number | null {
    const row = memory.get(key);
    if (!row) return null;
    const now = Date.now();
    if (row.expiresAt <= now) {
      memory.delete(key);
      return null;
    }
    return row.lockedUntil && row.lockedUntil > now
      ? Math.max(1, Math.ceil((row.lockedUntil - now) / 1000))
      : null;
  },
  clear(key: string) {
    memory.delete(key);
  },
  recordFailure(key: string) {
    const now = Date.now();
    const row = memory.get(key);
    if (!row || now - row.windowStartedAt > LOGIN_WINDOW_MS) {
      memory.set(key, {
        failures: 1,
        windowStartedAt: now,
        lockedUntil: null,
        expiresAt: now + RETENTION_MS,
      });
      return;
    }
    if (row.lockedUntil && row.lockedUntil > now) return;
    const failures = row.failures + 1;
    if (failures >= MAX_TRACKED) {
      memory.set(key, {
        ...row,
        failures: 0,
        lockedUntil: now + LOGIN_LOCKOUT_MS,
        expiresAt: now + LOGIN_LOCKOUT_MS,
      });
    } else {
      memory.set(key, { ...row, failures, expiresAt: now + RETENTION_MS });
    }
  },
};

const dbStore = {
  async getLock(key: string): Promise<number | null> {
    const store = resolveStore();
    if (!store) return memoryStore.getLock(key);
    const row = await store.findUnique({ where: { key } });
    if (!row) return null;

    if (row.expiresAt.getTime() <= Date.now()) {
      await store.deleteMany({ where: { id: row.id } }).catch(() => null);
      return null;
    }
    return row.lockedUntil && row.lockedUntil.getTime() > Date.now()
      ? Math.max(1, Math.ceil((row.lockedUntil.getTime() - Date.now()) / 1000))
      : null;
  },

  async clear(key: string): Promise<void> {
    const store = resolveStore();
    if (!store) return memoryStore.clear(key);
    await store.deleteMany({ where: { key } }).catch(() => null);
  },

  async recordFailure(key: string): Promise<void> {
    const store = resolveStore();
    if (!store) return memoryStore.recordFailure(key);

    const now = Date.now();
    const expiresAt = new Date(now + RETENTION_MS);

    for (let attempt = 0; attempt < 5; attempt += 1) {
      const row = await store.findUnique({ where: { key } });

      if (!row) {
        try {
          await store.create({
            data: { key, failures: 1, windowStartedAt: new Date(now), expiresAt },
          });
          return;
        } catch {
          continue;
        }
      }

      const windowExpired = now - row.windowStartedAt.getTime() > LOGIN_WINDOW_MS;
      if (windowExpired) {
        const reset = await store.updateMany({
          where: { id: row.id, failures: row.failures },
          data: {
            failures: 1,
            windowStartedAt: new Date(now),
            lockedUntil: null,
            expiresAt,
          },
        });
        if (reset.count === 1) return;
        continue;
      }

      if (row.lockedUntil && row.lockedUntil.getTime() > now) return;

      const failures = row.failures + 1;
      const locked = failures >= MAX_TRACKED;
      const updated = await store.updateMany({
        where: { id: row.id, failures: row.failures },
        data: {
          failures: locked ? 0 : failures,
          lockedUntil: locked ? new Date(now + LOGIN_LOCKOUT_MS) : null,
          expiresAt: locked ? new Date(now + LOGIN_LOCKOUT_MS) : expiresAt,
        },
      });
      if (updated.count === 1) return;
    }

    throw new AppError(
      "Sign-in is temporarily unavailable. Please try again in a moment.",
      503
    );
  },

  async resetAll(): Promise<void> {
    memory.clear();
    const store = resolveStore();
    if (store) await store.deleteMany({}).catch(() => null);
  },
};

export const loginThrottle = dbStore;

export const resetLoginRateLimit = async (): Promise<void> => {
  await dbStore.resetAll();
};

const recordKey = (req: Request): string => {
  const email = String((req.body as any)?.email ?? "").trim().toLowerCase();
  return `${req.ip || req.socket.remoteAddress || "unknown"}|${email}`;
};

/**
 * Rate-limit middleware for `POST /api/auth/login`.
 * Records the outcome from the response status: 2xx clears, 401 counts.
 */
export const loginRateLimit = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const key = recordKey(req);
    const retryAfterSeconds = await dbStore.getLock(key);

    if (retryAfterSeconds) {
      res.setHeader("Retry-After", String(retryAfterSeconds));
      throw new AppError(
        `Too many failed sign-in attempts. Try again in ${Math.ceil(
          retryAfterSeconds / 60
        )} minute(s).`,
        429
      );
    }

    res.on("finish", () => {
      const outcome =
        res.statusCode >= 200 && res.statusCode < 300
          ? dbStore.clear(key)
          : res.statusCode === 401
            ? dbStore.recordFailure(key)
            : Promise.resolve();

      outcome.catch((error) => {
        console.error("Login throttle update failed:", error);
      });
    });

    next();
  } catch (error) {
    next(error);
  }
};
