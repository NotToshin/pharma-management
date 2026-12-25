import type { Session } from "@prisma/client";
import prisma from "../utils/prisma";
import {
  compareTokenHash,
  getAbsoluteSessionTtlMs,
  getRefreshGraceMs,
  hashToken,
  signRefreshToken,
} from "../middlewares/token";

/**
 * Server-side session lifecycle.
 *
 * One row per device/browser login. The row owns the current refresh-token
 * hash, the previous hash for a short race-safe grace window, and the rolling
 * expiry. Access tokens are stateless and short-lived; this row is what makes
 * logout, revocation, and rotation enforceable.
 */
export type SessionRotationResult =
  | { status: "rotated"; refreshToken: string }
  | { status: "grace" }
  | { status: "missing" }
  | { status: "revoked" }
  | { status: "expired" }
  | { status: "reuse" }
  | { status: "invalid" };

export interface CreateSessionInput {
  userId: string;
  userAgent?: string | null;
  ipAddress?: string | null;
}

const TOUCH_THRESHOLD_MS = 60 * 1000;

export const sessionService = {
  /** Creates a session and the first refresh token that belongs to it. */
  async createSession(input: CreateSessionInput) {
    const expiresAt = new Date(Date.now() + getAbsoluteSessionTtlMs());

    const session = await prisma.session.create({
      data: {
        userId: input.userId,
        // Placeholder replaced atomically by the first rotation below.
        refreshTokenHash: "",
        // Store an explicit null. Prisma's MongoDB filter `revokedAt: null`
        // does not match a missing field, so omitting this made every CAS
        // rotation/revocation match zero documents on a real database.
        revokedAt: null,
        expiresAt,
        userAgent: input.userAgent?.slice(0, 512) || null,
        ipAddress: input.ipAddress?.slice(0, 128) || null,
      },
    });

    const refreshToken = signRefreshToken(
      { userId: input.userId, sessionId: session.id },
      expiresAt
    );

    await prisma.session.update({
      where: { id: session.id },
      data: { refreshTokenHash: hashToken(refreshToken) },
    });

    return { session, refreshToken };
  },

  async findById(sessionId: string): Promise<Session | null> {
    return prisma.session.findUnique({ where: { id: sessionId } });
  },

  /**
   * Rotates the refresh token that belongs to `sessionId`.
   *
   * - current token -> rotate (atomic compare-and-set on the stored hash)
   * - previous token inside the grace window -> accept without rotating, so
   *   parallel requests cannot rotate each other out of the session
   * - anything older -> reuse: revoke the session (token-family revocation)
   */
  async rotate(
    sessionId: string,
    userId: string,
    incomingToken: string
  ): Promise<SessionRotationResult> {
    const session = await prisma.session.findUnique({ where: { id: sessionId } });
    if (!session || session.userId !== userId) return { status: "missing" };
    if (session.revokedAt) return { status: "revoked" };
    if (session.expiresAt.getTime() <= Date.now()) {
      await this.revoke(session.id);
      return { status: "expired" };
    }

    if (compareTokenHash(incomingToken, session.refreshTokenHash)) {
      const rotated = await this.commitRotation(session);
      if (rotated) return { status: "rotated", refreshToken: rotated };
    }

    // Another request may have rotated while this one was in flight.
    const latest = await prisma.session.findUnique({ where: { id: sessionId } });
    if (!latest || latest.revokedAt) return { status: "revoked" };
    if (latest.expiresAt.getTime() <= Date.now()) {
      await this.revoke(latest.id);
      return { status: "expired" };
    }

    if (compareTokenHash(incomingToken, latest.refreshTokenHash)) {
      const rotated = await this.commitRotation(latest);
      if (rotated) return { status: "rotated", refreshToken: rotated };
    }

    const withinGrace =
      latest.previousRefreshTokenHash &&
      latest.previousValidUntil &&
      latest.previousValidUntil.getTime() > Date.now() &&
      compareTokenHash(incomingToken, latest.previousRefreshTokenHash);

    if (withinGrace) {
      await this.touch(latest);
      return { status: "grace" };
    }

    // Reuse of a rotated/revoked token: end the session family.
    await this.revoke(latest.id);
    return { status: "reuse" };
  },

  /** Atomic compare-and-set so two concurrent renewals cannot both win. */
  async commitRotation(session: Session): Promise<string | null> {
    const expiresAt = new Date(Date.now() + getAbsoluteSessionTtlMs());
    const refreshToken = signRefreshToken(
      { userId: session.userId, sessionId: session.id },
      expiresAt
    );
    const now = Date.now();

    const updated = await prisma.session.updateMany({
      where: {
        id: session.id,
        revokedAt: null,
        refreshTokenHash: session.refreshTokenHash,
      },
      data: {
        refreshTokenHash: hashToken(refreshToken),
        expiresAt,
        previousRefreshTokenHash: session.refreshTokenHash,
        previousValidUntil: new Date(now + getRefreshGraceMs()),
        lastUsedAt: new Date(now),
      },
    });

    return updated.count === 1 ? refreshToken : null;
  },

  async touch(session: Session): Promise<void> {
    if (Date.now() - session.lastUsedAt.getTime() < TOUCH_THRESHOLD_MS) return;
    await prisma.session
      .updateMany({
        where: { id: session.id, revokedAt: null },
        data: { lastUsedAt: new Date() },
      })
      .catch(() => null);
  },

  async revoke(sessionId: string): Promise<void> {
    await prisma.session
      .updateMany({
        where: { id: sessionId, revokedAt: null },
        data: { revokedAt: new Date() },
      })
      .catch(() => null);
  },

  /** Revokes every session for a user, optionally keeping the current one. */
  async revokeAll(userId: string, exceptSessionId?: string | null): Promise<number> {
    const result = await prisma.session.updateMany({
      where: {
        userId,
        revokedAt: null,
        ...(exceptSessionId ? { id: { not: exceptSessionId } } : {}),
      },
      data: { revokedAt: new Date() },
    });
    return result.count;
  },

  /** Returns true when a session is usable right now. */
  isActive(session: Session | null | undefined): boolean {
    return Boolean(
      session &&
        !session.revokedAt &&
        session.expiresAt.getTime() > Date.now()
    );
  },
};

export type SessionService = typeof sessionService;
