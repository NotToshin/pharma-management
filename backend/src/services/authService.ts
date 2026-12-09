import bcrypt from "bcryptjs";
import crypto from "crypto";
import { AppError } from "../errors";
import {
  generateAccessToken,
  generateRefreshToken,
  verifyRefreshToken,
  hashToken,
  compareTokenHash,
  type RefreshTokenPayload,
} from "../middlewares/token";
import prisma from "../utils/prisma";
import { auditLogService } from "./auditLogService";

type AuthUserRecord = {
  id: string;
  name: string;
  email: string;
  avatar: string | null;
  territoryId: string | null;
  territory: string;
  status: string;
  territoryRef: { id: string; name: string; division: string | null; status: string } | null;
  role: {
    code: string;
    name: string;
    permissions?: any[];
  };
};

/**
 * Single serializer for every auth/session response so the stored operator
 * profile (including the Cloudinary avatar URL) stays consistent after login,
 * token refresh, and profile updates.
 */
function serializeAuthUser(user: AuthUserRecord) {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role.code,
    roleName: user.role.name,
    territoryId: user.territoryId,
    territoryRef: user.territoryRef,
    territory: user.territoryRef?.name ?? user.territory,
    status: user.status,
    avatar: user.avatar ?? "",
    permissions: user.role.permissions ?? [],
  };
}

export const authService = {
  async login(email: string, password: string) {
    const cleanEmail = email.trim().toLowerCase();

    const user = await prisma.systemUser.findUnique({
      where: {
        email: cleanEmail,
      },
      include: {
        territoryRef: true,
        role: {
          include: {
            permissions: true,
          },
        },
      },
    });

    if (!user) {
      throw new AppError("Invalid credentials. Please verify your email and password.", 401);
    }

    if (user.status === "Restricted") {
      throw new AppError("This account is restricted. Contact system administration.", 403);
    }

    const isMatch = await bcrypt.compare(password, user.passwordHash);
    if (!isMatch) {
      throw new AppError("Invalid credentials. Please verify your email and password.", 401);
    }

    // Generate Access & Refresh tokens
    const accessToken = generateAccessToken({
      userId: user.id,
      email: user.email,
      role: user.role.code,
    });

    const refreshToken = generateRefreshToken({
      userId: user.id,
      tokenId: crypto.randomUUID(),
    });

    // Hash the refresh token and store in DB
    const refreshTokenHash = hashToken(refreshToken);

    const nowStr = new Date()
      .toLocaleString("en-GB", {
        timeZone: "Asia/Dhaka",
        day: "2-digit",
        month: "short",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        hour12: true,
      })
      .replace(/am|pm/i, (m) => m.toUpperCase());

    await prisma.systemUser.update({
      where: { id: user.id },
      data: {
        refreshTokenHash,
        lastLogin: nowStr,
      },
    });

    await auditLogService.recordAuditEvent({
      actorId: user.id,
      actorName: user.name,
      actorEmail: user.email,
      actorRole: user.role.name || user.role.code,
      module: "RBAC Security",
      actionType: "Operator Authenticated",
      severity: "Routine",
      entityTarget: `${user.name} (${user.email})`,
      entityType: "SystemUser",
      entityId: user.id,
      changeSummary: `Operator '${user.name}' (${user.role.name || user.role.code}) signed in to system successfully.`,
      newPayload: { userId: user.id, email: user.email, role: user.role.code, lastLogin: nowStr },
      reasonForChange: "Session authorization and cryptographic token issuance.",
    });

    return {
      accessToken,
      refreshToken,
      user: serializeAuthUser(user),
    };
  },

  async updateProfile(userId: string, data: { name?: string; avatar?: string }) {
    const existing = await prisma.systemUser.findUnique({
      where: { id: userId },
      include: {
        territoryRef: true,
        role: {
          include: {
            permissions: true,
          },
        },
      },
    });

    if (!existing) {
      throw new AppError("Authenticated user account was not found.", 404);
    }

    const updateData: { name?: string; avatar?: string } = {};
    if (data.name !== undefined) {
      updateData.name = data.name.trim();
    }
    if (data.avatar !== undefined) {
      updateData.avatar = data.avatar;
    }

    if (Object.keys(updateData).length === 0) {
      throw new AppError("No profile changes supplied.", 400);
    }

    const nameChanged =
      updateData.name !== undefined && updateData.name !== existing.name;
    const avatarChanged =
      updateData.avatar !== undefined && updateData.avatar !== existing.avatar;

    if (!nameChanged && !avatarChanged) {
      return serializeAuthUser(existing);
    }

    const updated = await prisma.systemUser.update({
      where: { id: userId },
      data: updateData,
      include: {
        territoryRef: true,
        role: {
          include: {
            permissions: true,
          },
        },
      },
    });

    if (avatarChanged && updated.avatar) {
      // Keep the HR directory in sync when the same person updates their login
      // avatar. Staff and SystemUser remain separate records; this only copies
      // the image for matching staff emails.
      await prisma.staff
        .updateMany({
          where: { email: { equals: updated.email, mode: "insensitive" } },
          data: { avatar: updated.avatar },
        })
        .catch((error) => {
          console.warn("Could not sync the profile picture to the staff directory:", error);
        });
    }

    const changedFields = [
      nameChanged ? "name" : null,
      avatarChanged ? "profile picture" : null,
    ].filter(Boolean);

    await auditLogService.recordAuditEvent({
      actorId: updated.id,
      actorName: updated.name,
      actorEmail: updated.email,
      actorRole: updated.role.name || updated.role.code,
      module: "RBAC Security",
      actionType: "Operator Profile Updated",
      severity: "Routine",
      entityTarget: `${updated.name} (${updated.email})`,
      entityType: "SystemUser",
      entityId: updated.id,
      changeSummary: `Operator '${updated.name}' updated their ${changedFields.join(" and ")}.`,
      priorPayload: { name: existing.name, avatar: existing.avatar },
      newPayload: { name: updated.name, avatar: updated.avatar },
      reasonForChange: "Self-service profile maintenance.",
    });

    return serializeAuthUser(updated);
  },

  /**
   * Rotates the session from the HttpOnly refresh cookie. The controller passes
   * only `req.cookies.refreshToken`; no request body can supply a token.
   */
  async refreshToken(incomingRefreshToken?: string) {
    if (typeof incomingRefreshToken !== "string" || incomingRefreshToken.length === 0) {
      throw new AppError("Refresh token is required.", 401);
    }

    let decoded: RefreshTokenPayload;
    try {
      decoded = verifyRefreshToken(incomingRefreshToken);
    } catch {
      throw new AppError("Invalid or expired refresh token. Please log in again.", 401);
    }

    const user = await prisma.systemUser.findUnique({
      where: { id: decoded.userId },
      include: {
        territoryRef: true,
        role: {
          include: {
            permissions: true,
          },
        },
      },
    });

    if (!user) {
      throw new AppError("Invalid or expired refresh token. Please log in again.", 401);
    }

    if (user.status === "Restricted") {
      throw new AppError("User account is restricted.", 403);
    }

    if (!user.refreshTokenHash) {
      throw new AppError("Session expired or logged out. Please log in again.", 401);
    }

    // Refresh tokens are single-use. A parallel tab that already rotated the
    // cookie retries with the new cookie instead of destroying the session.
    if (!compareTokenHash(incomingRefreshToken, user.refreshTokenHash)) {
      throw new AppError("Invalid or expired refresh token. Please log in again.", 401);
    }

    // Refresh token rotation: issue new access token AND new refresh token
    const newAccessToken = generateAccessToken({
      userId: user.id,
      email: user.email,
      role: user.role.code,
    });

    const newRefreshToken = generateRefreshToken({
      userId: user.id,
      tokenId: crypto.randomUUID(),
    });

    const newRefreshTokenHash = hashToken(newRefreshToken);

    await prisma.systemUser.update({
      where: { id: user.id },
      data: {
        refreshTokenHash: newRefreshTokenHash,
      },
    });

    return {
      accessToken: newAccessToken,
      refreshToken: newRefreshToken,
      user: serializeAuthUser(user),
    };
  },

  // Alias for backward compatibility
  async rotateRefreshToken(incomingRefreshToken?: string) {
    return this.refreshToken(incomingRefreshToken);
  },

  async logout(incomingRefreshToken?: string) {
    if (incomingRefreshToken) {
      try {
        const decoded = verifyRefreshToken(incomingRefreshToken);
        const user = await prisma.systemUser.findUnique({
          where: { id: decoded.userId },
          include: { role: true },
        });

        await prisma.systemUser.update({
          where: { id: decoded.userId },
          data: { refreshTokenHash: null },
        });

        if (user) {
          await auditLogService.recordAuditEvent({
            actorId: user.id,
            actorName: user.name,
            actorEmail: user.email,
            actorRole: user.role?.name || user.role?.code,
            module: "RBAC Security",
            actionType: "Operator Session Terminated",
            severity: "Routine",
            entityTarget: `${user.name} (${user.email})`,
            entityType: "SystemUser",
            entityId: user.id,
            changeSummary: `Operator '${user.name}' signed out and revoked active refresh credentials.`,
            reasonForChange: "Explicit user session revocation.",
          });
        }
      } catch {
        // Token was invalid or already expired; nothing further needed in DB
      }
    }
    return { message: "Logout successful" };
  },
};
