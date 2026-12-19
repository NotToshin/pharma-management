import { Router } from "express";
import {
  adjustStock,
  createBatch,
  deleteBatch,
  getAllBatches,
  getBatchById,
  getBatchOptions,
  getInventoryStats,
  getMedicineMovements,
  quarantineBatch,
  updateBatch,
} from "../controllers/inventoryController";
import { authGuard, requirePermission } from "../middlewares/authGuard";
import { validateBody, validateParams, validateQuery } from "../utils/validate";
import {
  adjustStockSchema,
  batchIdParamSchema,
  createInventoryBatchSchema,
  getInventoryBatchesQuerySchema,
  medicineMovementsQuerySchema,
  quarantineBatchSchema,
  updateInventoryBatchSchema,
} from "../validations/inventoryValidation";

const router = Router();

const MODULE = "Stock Inventory";

router.use(authGuard);

// Picker payload for order and adjustment forms. Includes the batch purchase
// price so those forms can prefill line rates; no valuation totals are exposed.
// Any-of the modules that legitimately select a stock batch.
router.get(
  "/options",
  requirePermission(
    ["Sales Orders", "Stock Adjustments", "Stock Inventory", "Wholesale Purchase Orders"],
    "read"
  ),
  getBatchOptions
);
// Full stock records require the Stock Inventory grant.
router.get(
  "/",
  requirePermission(MODULE, "read"),
  validateQuery(getInventoryBatchesQuerySchema),
  getAllBatches
);
router.get(
  "/movements",
  requirePermission(MODULE, "read"),
  validateQuery(medicineMovementsQuerySchema),
  getMedicineMovements
);
router.get("/stats", requirePermission(MODULE, "read"), getInventoryStats);
router.get(
  "/:id",
  requirePermission(MODULE, "read"),
  validateParams(batchIdParamSchema),
  getBatchById
);

router.post(
  "/",
  requirePermission(MODULE, "create"),
  validateBody(createInventoryBatchSchema),
  createBatch
);
router.put(
  "/:id",
  requirePermission(MODULE, "edit"),
  validateParams(updateInventoryBatchSchema),
  validateBody(updateInventoryBatchSchema),
  updateBatch
);
router.post(
  "/:id/adjust",
  requirePermission(MODULE, "edit"),
  validateParams(adjustStockSchema),
  validateBody(adjustStockSchema),
  adjustStock
);
router.post(
  "/:id/quarantine",
  requirePermission(MODULE, "specialGranted"),
  validateParams(quarantineBatchSchema),
  validateBody(quarantineBatchSchema),
  quarantineBatch
);
router.delete(
  "/:id",
  requirePermission(MODULE, "delete"),
  validateParams(batchIdParamSchema),
  deleteBatch
);

export default router;
