/// <reference path="../types/express.d.ts" />
import { Request, Response, NextFunction } from "express";
import type { Session } from "@prisma/client";
import { AppError } from "../errors";
import {
  ACCESS_TOKEN_COOKIE,
  CSRF_COOKIE,
  REFRESH_TOKEN_COOKIE,
  clearAuthCookies,
  createCsrfToken,
  getAccessTokenCookieOptions,
  getCsrfCookieOptions,
  getRefreshTokenCookieOptions,
  shouldUseCrossSiteCookies,
  signAccessToken,
  verifyAccessToken,
  verifyRefreshToken,
  type RefreshTokenPayload,
} from "./token";
import { SUPER_ADMIN_ROLE_CODE, isSuperAdminCode } from "../constants/security";
import { sessionService } from "../services/sessionService";
import { isAdministratorUser } from "../services/dataScopeService";
import prisma from "../utils/prisma";
import { requestContextStorage } from "../utils/requestContext";

/**
 * Single authentication guard for the API.
 *
 * Resolution order for every request:
 *   1. Valid access cookie            -> continue.
 *   2. Expired access + refresh cookie -> transparently rotate the refresh
 *      token, set fresh cookies, continue the original request. The browser
 *      never calls a refresh endpoint.
 *   3. Missing access + refresh cookie -> same renewal path (for example when a
 *      cookie was dropped or the access cookie already expired and was cleared).
 *   4. Anything else                   -> 401.
 *
 * A tampered or wrongly signed access token is rejected immediately; we never
 * "downgrade" an invalid signature into a refresh attempt.
 *
 * Authorization always comes from the database. The access token's `role` claim
 * is audit context only.
 */

const userInclude = {
  territoryRef: true,
  role: {
    include: {
      permissions: true,
    },
  },
} as const;

/**
 * Loads the session and its user (territory, role, permissions) in one query.
 * The session row remains the source of truth for revocation and absolute
 * expiry; authorization still comes from the database on every request.
 */
const loadSessionWithUser = async (sessionId: string) => {
  const session = await prisma.session.findUnique({
    where: { id: sessionId },
    include: { user: { include: userInclude } },
  });

  if (!session) {
    return { session: null, user: null };
  }

  const { user, ...sessionRow } = session;
  if (!user) {
    throw new AppError("Authenticated user account was not found.", 401);
  }

  return { session: sessionRow as Session, user };
};

type LoadedUser = NonNullable<Awaited<ReturnType<typeof loadSessionWithUser>>["user"]>;

interface AuthenticatedRequestState {
  session: Session;
  user: LoadedUser;
  accessToken: string;
  refreshToken?: string;
}

/** Transparently renews the session from the HttpOnly refresh cookie. */
const renewSession = async (
  req: Request,
  res: Response,
  refreshToken: string
): Promise<AuthenticatedRequestState> => {
  let payload: RefreshTokenPayload;

  try {
    payload = verifyRefreshToken(refreshToken);
  } catch (error: any) {
    if (error?.name === "TokenExpiredError") {
      throw new AppError("Session expired. Please log in again.", 401);
    }
    throw new AppError("Invalid session. Please log in again.", 401);
  }

  const rotation = await sessionService.rotate(
    payload.sessionId,
    payload.userId,
    refreshToken
  );

  if (rotation.status === "expired") {
    throw new AppError("Session expired. Please log in again.", 401);
  }
  if (rotation.status === "reuse" || rotation.status === "revoked") {
    throw new AppError("Session was revoked. Please log in again.", 401);
  }
  if (rotation.status !== "rotated" && rotation.status !== "grace") {
    throw new AppError("Session could not be renewed. Please log in again.", 401);
  }

  const { session, user } = await loadSessionWithUser(payload.sessionId);
  if (!session || !user || !sessionService.isActive(session)) {
    throw new AppError("Session expired. Please log in again.", 401);
  }

  if (user.status === "Restricted") {
    throw new AppError("Account is restricted. Contact system administration.", 403);
  }

  const accessToken = signAccessToken(
    {
      userId: user.id,
      email: user.email,
      role: user.role.code,
      sessionId: session.id,
    },
    session.expiresAt
  );

  const crossSite = shouldUseCrossSiteCookies(req);
  res.cookie(
    ACCESS_TOKEN_COOKIE,
    accessToken,
    getAccessTokenCookieOptions(accessToken, crossSite)
  );

  // On a grace acceptance another request already rotated the refresh token.
  // Leave that cookie untouched so parallel requests cannot rotate each other
  // out of the session; the winning response owns the new refresh cookie.
  if (rotation.status === "rotated") {
    res.cookie(
      REFRESH_TOKEN_COOKIE,
      rotation.refreshToken,
      getRefreshTokenCookieOptions(rotation.refreshToken, crossSite)
    );
  }

  if (rotation.status === "rotated" || !req.cookies?.[CSRF_COOKIE]) {
    const csrfToken = req.cookies?.[CSRF_COOKIE] || createCsrfToken();
    res.cookie(CSRF_COOKIE, csrfToken, getCsrfCookieOptions(crossSite));
  }

  return {
    session,
    user,
    accessToken,
    refreshToken: rotation.status === "rotated" ? rotation.refreshToken : undefined,
  };
};

export const authGuard = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const accessToken = req.cookies?.[ACCESS_TOKEN_COOKIE];
    const refreshToken = req.cookies?.[REFRESH_TOKEN_COOKIE];

    let state: AuthenticatedRequestState | null = null;

    if (typeof accessToken === "string" && accessToken.length > 0) {
      try {
        const decoded = verifyAccessToken(accessToken);
        const { session, user } = await loadSessionWithUser(decoded.sessionId);

        if (!session || !user || !sessionService.isActive(session)) {
          if (session) await sessionService.revoke(session.id);
          clearAuthCookies(res, shouldUseCrossSiteCookies(req));
          throw new AppError("Session expired. Please log in again.", 401);
        }
        if (session.userId !== decoded.userId) {
          throw new AppError("Invalid access token. Please log in again.", 401);
        }

        if (user.status === "Restricted") {
          throw new AppError("Account is restricted. Contact system administration.", 403);
        }

        state = { session, user, accessToken };
      } catch (error: any) {
        if (error instanceof AppError) {
          throw error;
        }
        if (error?.name !== "TokenExpiredError") {
          // Storage outages must not be mistaken for invalid credentials.
          if (!["JsonWebTokenError", "NotBeforeError"].includes(error?.name)) throw error;
          throw new AppError("Invalid access token. Please log in again.", 401);
        }
        // Expired access token: fall through to transparent renewal.
      }
    }

    if (!state) {
      if (typeof refreshToken !== "string" || refreshToken.length === 0) {
        throw new AppError(
          "Authentication required. Please log in to continue.",
          401
        );
      }
      state = await renewSession(req, res, refreshToken);
    }

    req.user = state.user;
    req.session = state.session;

    const currentStore = requestContextStorage.getStore();
    const actor = {
      userId: state.user.id,
      name: state.user.name,
      email: state.user.email.toLowerCase(),
      role: state.user.role?.name || state.user.role?.code || "Authenticated User",
      ipAddress: req.ip || req.socket.remoteAddress || "127.0.0.1",
      userAgent: (req.headers["user-agent"] as string) || "unknown",
    };

    if (currentStore) {
      currentStore.userId = actor.userId;
      currentStore.name = actor.name;
      currentStore.email = actor.email;
      currentStore.role = actor.role;
      return next();
    }

    return requestContextStorage.run(actor, () => next());
  } catch (error) {
    return next(error);
  }
};

/**
 * Backwards-compatible name. New code should call `authGuard`.
 * Role arguments are intentionally unsupported: super admin is exactly one
 * role code, checked by `requireSuperAdmin`.
 */
export const requireAuth = () => authGuard;

/** True only for the canonical super-admin role code from the database. */
export const requireSuperAdmin = (
  req: Request,
  _res: Response,
  next: NextFunction
): void => {
  try {
    if (!req.user) {
      throw new AppError("Authentication required.", 401);
    }
    if (!isSuperAdminCode(req.user.role?.code)) {
      throw new AppError("Forbidden: Super Administrator access is required.", 403);
    }
    next();
  } catch (error) {
    next(error);
  }
};

/**
 * Administrator-only guard: super administrators and ADMIN/ADMINISTRATOR
 * security roles. Used for actions the business reserves for administrators,
 * independent of a module's special-action grant.
 */
export const requireAdministrator = (
  req: Request,
  _res: Response,
  next: NextFunction
): void => {
  try {
    if (!req.user) {
      throw new AppError("Authentication required.", 401);
    }
    if (!isAdministratorUser(req.user)) {
      throw new AppError("Forbidden: Administrator access is required.", 403);
    }
    next();
  } catch (error) {
    next(error);
  }
};

/**
 * Granular permission middleware. Applied after `authGuard`.
 * Super admin bypasses module checks; everyone else needs the exact module row
 * and action flag from `moduleCatalog.ts` (or the `RolePermission` table).
 */
export const requirePermission = (
  moduleName: string | readonly string[],
  action: "read" | "create" | "edit" | "delete" | "specialGranted"
) => {
  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    try {
      if (!req.user) {
        throw new AppError("Authentication required.", 401);
      }

      if (isSuperAdminCode(req.user.role?.code)) {
        return next();
      }

      const permissions = req.user.role?.permissions || [];
      const modules = typeof moduleName === "string" ? [moduleName] : moduleName;
      const allowed = permissions.some(
        (permission: any) =>
          modules.some(
            (name) => permission.module.toLowerCase() === name.toLowerCase()
          ) && Boolean(permission[action])
      );

      if (!allowed) {
        throw new AppError(
          `Forbidden: You do not have permission to ${action} ${modules.join(" or ")}.`,
          403
        );
      }

      return next();
    } catch (error) {
      return next(error);
    }
  };
};

export { SUPER_ADMIN_ROLE_CODE };
export default authGuard;
