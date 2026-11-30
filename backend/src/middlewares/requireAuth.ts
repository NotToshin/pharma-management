/// <reference path="../types/express.d.ts" />
import { Request, Response, NextFunction } from "express";
import { AppError } from "../errors";
import { verifyAccessToken } from "./token";
import prisma from "../utils/prisma";

import { requestContextStorage } from "../utils/requestContext";

/**
 * Authentication & Authorization Middleware
 *
 * Usage:
 * - requireAuth()                          -> Any authenticated user
 * - requireAuth("SUPERADMIN")              -> Only SUPERADMIN
 * - requireAuth("SUPER_ADMIN", "RSM_EXEC") -> Any listed role
 */
export const requireAuth = (...allowedRoles: string[]) => {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      // Prefer the Authorization header. A stale access-token cookie must not
      // override a freshly refreshed bearer token.
      const headerToken = req.headers.authorization?.startsWith("Bearer ")
        ? req.headers.authorization.split(" ")[1]
        : null;
      const cookieToken = req.cookies?.accessToken;
      const tokens = [...new Set([headerToken, cookieToken].filter((token): token is string => Boolean(token)))];

      if (tokens.length === 0) {
        throw new AppError("Authentication required. Access token missing.", 401);
      }

      let decoded: { userId: string; email: string; role: string } | null = null;
      let lastVerifyError: any = null;
      for (const token of tokens) {
        try {
          decoded = verifyAccessToken(token);
          break;
        } catch (err: any) {
          lastVerifyError = err;
        }
      }

      if (!decoded) {
        if (lastVerifyError?.name === "TokenExpiredError") {
          throw new AppError("Access token expired. Please refresh your session.", 401);
        }
        throw new AppError("Invalid access token. Please log in again.", 401);
      }

      // Query the user's actual role and permissions from the database
      const user = await prisma.systemUser.findUnique({
        where: { id: decoded.userId },
        include: {
          role: {
            include: {
              permissions: true,
            },
          },
        },
      });

      if (!user) {
        throw new AppError("Authenticated user account was not found.", 401);
      }

      if (user.status === "Restricted") {
        throw new AppError("Account is restricted. Contact system administration.", 403);
      }

      // If specific roles are specified, enforce authorization based on DB role
      if (allowedRoles.length > 0) {
        const userRoleCode = (user.role?.code || "").toUpperCase();
        const userRoleName = (user.role?.name || "").toUpperCase();
        const normalizedDbCode = userRoleCode.replace(/[\s_]+/g, "");
        const normalizedDbName = userRoleName.replace(/[\s_]+/g, "");

        const hasAllowedRole = allowedRoles.some((role) => {
          const upperRole = role.trim().toUpperCase();
          const normalizedAllowed = upperRole.replace(/[\s_]+/g, "");
          return (
            upperRole === userRoleCode ||
            upperRole === userRoleName ||
            normalizedAllowed === normalizedDbCode ||
            normalizedAllowed === normalizedDbName ||
            (normalizedDbCode.includes("SUPERADMIN") && normalizedAllowed.includes("SUPERADMIN")) ||
            (normalizedDbName.includes("SUPERADMIN") && normalizedAllowed.includes("SUPERADMIN"))
          );
        });

        // Check if user has explicit permission for the module if they don't have the role
        let hasModulePermission = false;
        if (!hasAllowedRole && allowedRoles.some((r) => r.toUpperCase().includes("SUPERADMIN") || r.toUpperCase().includes("SUPER_ADMIN"))) {
          const permissions = user.role?.permissions || [];
          const rbacPerm = permissions.find((p: any) => {
            const mod = (p.module || "").toLowerCase();
            return mod.includes("role permission") || mod.includes("rbac");
          });
          if (rbacPerm && (rbacPerm.read || rbacPerm.create || rbacPerm.edit)) {
            hasModulePermission = true;
          }
        }

        if (!hasAllowedRole && !hasModulePermission) {
          throw new AppError("Forbidden: Insufficient permissions for this resource.", 403);
        }
      }

      // Attach authenticated user to request object
      req.user = user;

      // Update ambient async context
      const currentStore = requestContextStorage.getStore();
      if (currentStore) {
        currentStore.userId = user.id;
        currentStore.name = user.name;
        currentStore.email = user.email.toLowerCase();
        currentStore.role = user.role?.name || user.role?.code || currentStore.role;
        return next();
      } else {
        const actor = {
          userId: user.id,
          name: user.name,
          email: user.email.toLowerCase(),
          role: user.role?.name || user.role?.code || "Authenticated User",
          ipAddress: (req.headers["x-forwarded-for"] as string)?.split(",")[0]?.trim() || req.socket.remoteAddress || "127.0.0.1",
          userAgent: (req.headers["user-agent"] as string) || "Mozilla/5.0",
        };
        return requestContextStorage.run(actor, () => next());
      }
    } catch (error) {
      return next(error);
    }
  };
};

/**
 * Granular Permission Middleware
 * Enforces module-level action permission (e.g. read, create, edit, delete)
 */
export const requirePermission = (
  moduleName: string | readonly string[],
  action: "read" | "create" | "edit" | "delete" | "specialGranted"
) => {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      if (!req.user) {
        throw new AppError("Authentication required.", 401);
      }

      // SUPER_ADMIN bypasses granular module checks
      const userRoleCode = (req.user.role?.code || "").toUpperCase();
      if (userRoleCode === "SUPER_ADMIN" || userRoleCode === "SUPERADMIN") {
        return next();
      }

      const permissions = req.user.role?.permissions || [];
      const modules = typeof moduleName === "string" ? [moduleName] : moduleName;
      const allowed = permissions.some(
        (p: any) => modules.some(name => p.module.toLowerCase() === name.toLowerCase()) && p[action]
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

export default requireAuth;
