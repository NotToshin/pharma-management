import { Router } from "express";
import {
  clearAuditLogs,
  createAuditLog,
  getAllAuditLogs,
  getAuditLogById,
  getAuditStats,
  signAuditLog,
  verifyAuditChain,
} from "../controllers/auditLogController";
import { authGuard, requirePermission } from "../middlewares/authGuard";
import { validateBody, validateParams, validateQuery } from "../utils/validate";
import {
  auditLogIdParamSchema,
  createAuditLogSchema,
  queryAuditLogSchema,
  signAuditLogSchema,
} from "../validations/auditLogValidation";

const router = Router();

const MODULE = "Audit Logs (21 CFR Compliant)";

// The statutory trail is never public. Reads need the module grant; destructive
// actions need the matching matrix flag (super admin bypasses module checks).
router.use(authGuard);

router.delete("/clear-all", requirePermission(MODULE, "delete"), clearAuditLogs);
router.delete("/", requirePermission(MODULE, "delete"), clearAuditLogs);
router.get("/stats", requirePermission(MODULE, "read"), getAuditStats);
router.get("/metrics", requirePermission(MODULE, "read"), getAuditStats);
router.get("/verify-chain", requirePermission(MODULE, "read"), verifyAuditChain);
router.get("/verify", requirePermission(MODULE, "read"), verifyAuditChain);
router.get(
  "/",
  requirePermission(MODULE, "read"),
  validateQuery(queryAuditLogSchema),
  getAllAuditLogs
);
router.get(
  "/:id",
  requirePermission(MODULE, "read"),
  validateParams(auditLogIdParamSchema),
  getAuditLogById
);
router.post(
  "/",
  requirePermission(MODULE, "create"),
  validateBody(createAuditLogSchema),
  createAuditLog
);
router.post(
  "/:id/sign",
  requirePermission(MODULE, "specialGranted"),
  validateParams(auditLogIdParamSchema),
  validateBody(signAuditLogSchema),
  signAuditLog
);

export default router;
