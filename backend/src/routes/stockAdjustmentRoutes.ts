import { Router } from "express";
import {
  createAdjustment,
  deleteAdjustment,
  getAllAdjustments,
  getAdjustmentById,
  getAdjustmentMetrics,
  updateAdjustment,
  updateAdjustmentStatus,
} from "../controllers/stockAdjustmentController";
import { authGuard, requirePermission } from "../middlewares/authGuard";
import { validateBody, validateParams, validateQuery } from "../utils/validate";
import {
  createStockAdjustmentSchema,
  queryStockAdjustmentSchema,
  stockAdjustmentIdParamSchema,
  updateStockAdjustmentSchema,
  updateStockAdjustmentStatusSchema,
} from "../validations/stockAdjustmentValidation";

const router = Router();

const MODULE = "Stock Adjustments";

router.use(authGuard);

router.get("/metrics", requirePermission(MODULE, "read"), getAdjustmentMetrics);
router.get(
  "/",
  requirePermission(MODULE, "read"),
  validateQuery(queryStockAdjustmentSchema),
  getAllAdjustments
);
router.get(
  "/:id",
  requirePermission(MODULE, "read"),
  validateParams(stockAdjustmentIdParamSchema),
  getAdjustmentById
);
router.post(
  "/",
  requirePermission(MODULE, "create"),
  validateBody(createStockAdjustmentSchema),
  createAdjustment
);
// The matrix exposes read/create/delete for this module; editing a pending
// adjustment is therefore guarded by the create grant it was raised with.
router.put(
  "/:id",
  requirePermission(MODULE, "create"),
  validateParams(updateStockAdjustmentSchema),
  validateBody(updateStockAdjustmentSchema),
  updateAdjustment
);
// Approving or rejecting a write-off is the module's special action.
router.patch(
  "/:id/status",
  requirePermission(MODULE, "specialGranted"),
  validateParams(updateStockAdjustmentStatusSchema),
  validateBody(updateStockAdjustmentStatusSchema),
  updateAdjustmentStatus
);
router.delete(
  "/:id",
  requirePermission(MODULE, "delete"),
  validateParams(stockAdjustmentIdParamSchema),
  deleteAdjustment
);

export default router;
