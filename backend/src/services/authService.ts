import bcrypt from "bcryptjs";
import { AppError } from "../errors";
import { signAccessToken, verifyRefreshToken } from "../middlewares/token";
import { SUPER_ADMIN_ROLE_CODE } from "../constants/security";
import prisma from "../utils/prisma";
import { auditLogService } from "./auditLogService";
import { sessionService } from "./sessionService";

type AuthUserRecord = {
  id: string;
  name: string;
  email: string;
  avatar: string | null;
  territoryId: string | null;
  territory: string;
  status: string;
  territoryRef?: { id: string; name: string; division: string | null; status: string } | null;
  role: {
    code: string;
    name: string;
    permissions?: any[];
  };
};

/**
 * Single serializer for every auth/session response so the stored operator
 * profile (including the Cloudinary avatar URL) stays consistent after login,
 * session renewal, and profile updates. `isSuperAdmin` is derived here once,
 * from the canonical role code, and never recomputed from an email or name.
 */
function serializeAuthUser(user: AuthUserRecord) {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role.code,
    roleName: user.role.name,
    isSuperAdmin: user.role.code === SUPER_ADMIN_ROLE_CODE,
    territoryId: user.territoryId,
    territoryRef: user.territoryRef,
    territory: user.territoryRef?.name ?? user.territory,
    status: user.status,
    avatar: user.avatar ?? "",
    permissions: user.role.permissions ?? [],
  };
}

const authUserInclude = {
  territoryRef: true,
  role: {
    include: {
      permissions: true,
    },
  },
} as const;

const bangkokTimestamp = () =>
  new Date()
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

export interface LoginContext {
  userAgent?: string | null;
  ipAddress?: string | null;
}

export const authService = {
  async login(email: string, password: string, context: LoginContext = {}) {
    const cleanEmail = email.trim().toLowerCase();

    const user = await prisma.systemUser.findUnique({
      where: { email: cleanEmail },
      include: authUserInclude,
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

    // A session per device. Logging in elsewhere never revokes this one.
    const { session, refreshToken } = await sessionService.createSession({
      userId: user.id,
      userAgent: context.userAgent,
      ipAddress: context.ipAddress,
    });

    const accessToken = signAccessToken(
      {
        userId: user.id,
        email: user.email,
        role: user.role.code,
        sessionId: session.id,
      },
      session.expiresAt
    );

    const nowStr = bangkokTimestamp();

    await prisma.systemUser.update({
      where: { id: user.id },
      data: { lastLogin: nowStr },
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
      newPayload: {
        userId: user.id,
        email: user.email,
        role: user.role.code,
        sessionId: session.id,
        lastLogin: nowStr,
      },
      reasonForChange: "Session authorization and cryptographic token issuance.",
    });

    return {
      accessToken,
      refreshToken,
      session,
      user: serializeAuthUser(user),
    };
  },

  /** Payload for the app-shell boot; the API decides what the operator can do. */
  async me(
    user: AuthUserRecord,
    session: { id: string; expiresAt: Date } | null
  ) {
    return {
      user: serializeAuthUser(user),
      session: session
        ? { id: session.id, expiresAt: session.expiresAt.toISOString() }
        : null,
    };
  },

  async updateProfile(userId: string, data: { name?: string; avatar?: string }) {
    const existing = await prisma.systemUser.findUnique({
      where: { id: userId },
      include: authUserInclude,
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
      include: authUserInclude,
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
   * Revokes one session. Used by logout; unknown or already-expired tokens are
   * ignored because logout must always succeed and clear cookies.
   */
  async logout(refreshToken?: string) {
    const sessionIds = new Set<string>();

    if (refreshToken) {
      try {
        sessionIds.add(verifyRefreshToken(refreshToken).sessionId);
      } catch {
        // Invalid or already expired: nothing to revoke.
      }
    }

    for (const sessionId of sessionIds) {
      await sessionService.revoke(sessionId);
    }

    if (sessionIds.size > 0) {
      const session = await sessionService.findById([...sessionIds][0]);
      if (session) {
        const user = await prisma.systemUser.findUnique({
          where: { id: session.userId },
          include: { role: true },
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
            changeSummary: `Operator '${user.name}' signed out and revoked the active refresh session.`,
            reasonForChange: "Explicit user session revocation.",
          });
        }
      }
    }

    return { message: "Logout successful" };
  },

  /** Revokes every other session for the caller; the current one keeps working. */
  async revokeOtherSessions(userId: string, currentSessionId: string) {
    const revoked = await sessionService.revokeAll(userId, currentSessionId);

    await auditLogService.recordAuditEvent({
      actorId: userId,
      module: "RBAC Security",
      actionType: "Operator Sessions Revoked",
      severity: "Security Warning",
      entityTarget: `User ${userId}`,
      entityType: "SystemUser",
      entityId: userId,
      changeSummary: `Revoked ${revoked} other active session(s).`,
      reasonForChange: "Self-service session revocation.",
    });

    return { revoked };
  },

  /** Admin action: revokes every session for another operator. */
  async revokeUserSessions(userId: string, actorId?: string) {
    const user = await prisma.systemUser.findUnique({
      where: { id: userId },
      include: { role: true },
    });
    if (!user) {
      throw new AppError("Operator user not found", 404);
    }

    const revoked = await sessionService.revokeAll(userId);

    await auditLogService.recordAuditEvent({
      actorId,
      actorName: user.name,
      actorEmail: user.email,
      actorRole: user.role?.name || user.role?.code,
      module: "RBAC Security",
      actionType: "Operator Sessions Revoked",
      severity: "Security Warning",
      entityTarget: `${user.name} (${user.email})`,
      entityType: "SystemUser",
      entityId: user.id,
      changeSummary: `Administrator revoked ${revoked} active session(s).`,
      reasonForChange: "Administrative access revocation.",
    });

    return { revoked };
  },
};
