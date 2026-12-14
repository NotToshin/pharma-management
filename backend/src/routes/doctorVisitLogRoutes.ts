import { Router } from "express";
import {
  createVisitLog,
  deleteVisitLog,
  getAllVisitLogs,
  getVisitLogById,
  getVisitLogStats,
  updateVisitLog,
} from "../controllers/doctorVisitLogController";
import { authGuard, requirePermission } from "../middlewares/authGuard";
import { validateBody, validateParams, validateQuery } from "../utils/validate";
import {
  createVisitLogSchema,
  getVisitLogsQuerySchema,
  updateVisitLogSchema,
  visitLogIdParamSchema,
} from "../validations/doctorVisitLogValidation";

const router = Router();

const MODULE = "Doctor Visit Logs";

router.use(authGuard);

router.get("/stats", requirePermission(MODULE, "read"), getVisitLogStats);
router.get(
  "/",
  requirePermission(MODULE, "read"),
  validateQuery(getVisitLogsQuerySchema),
  getAllVisitLogs
);
router.get(
  "/:id",
  requirePermission(MODULE, "read"),
  validateParams(visitLogIdParamSchema),
  getVisitLogById
);
router.post(
  "/",
  requirePermission(MODULE, "create"),
  validateBody(createVisitLogSchema),
  createVisitLog
);
router.put(
  "/:id",
  requirePermission(MODULE, "edit"),
  validateParams(visitLogIdParamSchema),
  validateBody(updateVisitLogSchema),
  updateVisitLog
);
router.delete(
  "/:id",
  requirePermission(MODULE, "delete"),
  validateParams(visitLogIdParamSchema),
  deleteVisitLog
);

export default router;
