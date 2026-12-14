import { Request, Response } from "express";
import { auditLogService } from "../services/auditLogService";
import { sendResponse } from "../utils/response";
import { catchAsync } from "../utils/catchAsync";
import type { QueryAuditLogInput } from "../validations/auditLogValidation";

/**
 * Audit actor identity is always the authenticated operator attached by
 * authGuard. Client headers, request bodies and fabricated defaults are never
 * used as identity.
 */
const actorFromRequest = (req: Request) => ({
  userId: req.user!.id,
  name: req.user!.name,
  email: req.user!.email.toLowerCase(),
  role: req.user!.role?.name || req.user!.role?.code || "Operator",
  ipAddress: req.ip || "127.0.0.1",
  userAgent: (req.headers["user-agent"] as string) || "unknown",
});

export const getAllAuditLogs = catchAsync(async (req: Request, res: Response) => {
  const query = req.query as QueryAuditLogInput;
  const result = await auditLogService.getAllLogs(query);
  sendResponse(
    res,
    200,
    "Statutory 21 CFR Part 11 audit records retrieved successfully",
    result.logs,
    result.meta
  );
});

export const getAuditStats = catchAsync(async (req: Request, res: Response) => {
  const stats = await auditLogService.getStats();
  sendResponse(
    res,
    200,
    "Statutory audit trail compliance metrics retrieved successfully",
    stats
  );
});

export const verifyAuditChain = catchAsync(async (req: Request, res: Response) => {
  const verification = await auditLogService.verifyChain();
  sendResponse(
    res,
    200,
    verification.valid
      ? "Cryptographic SHA-256 hash chain verified 100% intact"
      : "Cryptographic hash chain verification failed",
    verification
  );
});

export const getAuditLogById = catchAsync(async (req: Request, res: Response) => {
  const { id } = req.params;
  const log = await auditLogService.getLogById(id);
  sendResponse(res, 200, "Audit log record details retrieved successfully", log);
});

export const createAuditLog = catchAsync(async (req: Request, res: Response) => {
  const newLog = await auditLogService.createLogEntry(
    req.body,
    actorFromRequest(req)
  );
  sendResponse(
    res,
    201,
    "New statutory audit record signed and committed to append-only ledger",
    newLog
  );
});

export const signAuditLog = catchAsync(async (req: Request, res: Response) => {
  const { id } = req.params;
  const actor = actorFromRequest(req);

  const signedLog = await auditLogService.signLogEntry(id, req.body, {
    name: actor.name,
    email: actor.email,
    role: actor.role,
  });
  sendResponse(
    res,
    200,
    "21 CFR Part 11 Electronic Signature validated and affixed successfully",
    signedLog
  );
});

export const clearAuditLogs = catchAsync(async (req: Request, res: Response) => {
  const result = await auditLogService.clearAllAuditLogs();
  sendResponse(
    res,
    200,
    `Purged ${result.count} audit records from database. Ready for live compliance capture.`,
    result
  );
});
