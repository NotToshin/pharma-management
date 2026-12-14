import { Request, Response, NextFunction } from "express";
import { requestContextStorage, ActorContext } from "../utils/requestContext";

/**
 * Fills the ambient audit context with transport facts only.
 *
 * It deliberately does **not** read `x-user-email` / `x-user-name` /
 * `x-user-role`, does not parse the access token, and never sets `req.user`.
 * Identity is attached by `authGuard` after the session and database lookups,
 * so an unauthenticated request cannot forge an audit actor.
 *
 * `req.ip` honours the configured `trust proxy` setting; raw
 * `x-forwarded-for` is never read directly.
 */

const normalizeIp = (value?: string | null): string => {
  if (!value) return "127.0.0.1";
  if (value === "::1" || value === "::ffff:127.0.0.1") return "127.0.0.1";
  return value;
};

export const actorContextMiddleware = (
  req: Request,
  _res: Response,
  next: NextFunction
): void => {
  const actor: ActorContext = {
    ipAddress: normalizeIp(req.ip || req.socket.remoteAddress),
    userAgent: (req.headers["user-agent"] as string) || "unknown",
  };

  // A statutory justification note may be supplied by an authenticated operator;
  // it is a note, not an identity claim.
  const explicitReason =
    (req.headers["x-audit-reason"] as string) ||
    (req.headers["x-reason-for-change"] as string) ||
    req.body?.reasonForChange ||
    req.body?.auditReason;

  if (explicitReason && typeof explicitReason === "string") {
    actor.reasonForChange = explicitReason.trim();
  }

  requestContextStorage.run(actor, () => next());
};
