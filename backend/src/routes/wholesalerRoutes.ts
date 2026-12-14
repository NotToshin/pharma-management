import { Router } from "express";
import {
  createWholesaler,
  deleteWholesaler,
  getAllWholesalers,
  getWholesalerById,
  getWholesalerOptions,
  updateWholesaler,
} from "../controllers/purchaseOrderController";
import { authGuard, requirePermission } from "../middlewares/authGuard";
import { validateBody, validateParams } from "../utils/validate";
import {
  createWholesalerSchema,
  updateWholesalerSchema,
  wholesalerIdParamSchema,
} from "../validations/purchaseOrderValidation";

const router = Router();

const MODULE = "Wholesale Purchase Orders";

router.use(authGuard);

// Minimal supplier picker payload; full supplier records need the module grant.
router.get(
  "/options",
  requirePermission(
    ["Wholesale Purchase Orders", "Supplier Payments", "Treasury Overview"],
    "read"
  ),
  getWholesalerOptions
);
router.get("/", requirePermission(MODULE, "read"), getAllWholesalers);
router.get(
  "/:id",
  requirePermission(MODULE, "read"),
  validateParams(wholesalerIdParamSchema),
  getWholesalerById
);
router.post(
  "/",
  requirePermission(MODULE, "create"),
  validateBody(createWholesalerSchema),
  createWholesaler
);
router.put(
  "/:id",
  requirePermission(MODULE, "edit"),
  validateParams(wholesalerIdParamSchema),
  validateBody(updateWholesalerSchema),
  updateWholesaler
);
router.delete(
  "/:id",
  requirePermission(MODULE, "delete"),
  validateParams(wholesalerIdParamSchema),
  deleteWholesaler
);

export default router;
