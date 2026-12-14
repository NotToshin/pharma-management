import { Router } from "express";
import {
  approvePurchaseOrder,
  createPurchaseOrder,
  createWholesaler,
  deletePurchaseOrder,
  deleteWholesaler,
  getAllPurchaseOrders,
  getAllWholesalers,
  getInventoryPriceOptions,
  getProcurementMetrics,
  getPurchaseOrderById,
  getWholesalerById,
  getWholesalerOptions,
  receiveStock,
  updateOrderStatus,
  updatePurchaseOrder,
  updateWholesaler,
} from "../controllers/purchaseOrderController";
import { authGuard, requirePermission } from "../middlewares/authGuard";
import { validateBody, validateParams, validateQuery } from "../utils/validate";
import {
  approvePurchaseOrderSchema,
  createPurchaseOrderSchema,
  createWholesalerSchema,
  purchaseOrderIdParamSchema,
  queryPurchaseOrderSchema,
  receiveStockSchema,
  updatePurchaseOrderSchema,
  updatePurchaseOrderStatusSchema,
  updateWholesalerSchema,
  wholesalerIdParamSchema,
} from "../validations/purchaseOrderValidation";

const router = Router();

const MODULE = "Wholesale Purchase Orders";

router.use(authGuard);

// Metrics
router.get("/metrics", requirePermission(MODULE, "read"), getProcurementMetrics);

// Purchase-cost picker for procurement intake; the generic inventory picker
// never exposes cost.
router.get(
  "/inventory-prices",
  requirePermission(MODULE, "read"),
  getInventoryPriceOptions
);

// Wholesalers registry convenience routes under procurement.
router.get(
  "/wholesalers/options",
  requirePermission(
    ["Wholesale Purchase Orders", "Supplier Payments", "Treasury Overview"],
    "read"
  ),
  getWholesalerOptions
);
router.get("/wholesalers", requirePermission(MODULE, "read"), getAllWholesalers);
router.get(
  "/wholesalers/:id",
  requirePermission(MODULE, "read"),
  validateParams(wholesalerIdParamSchema),
  getWholesalerById
);
router.post(
  "/wholesalers",
  requirePermission(MODULE, "create"),
  validateBody(createWholesalerSchema),
  createWholesaler
);
router.put(
  "/wholesalers/:id",
  requirePermission(MODULE, "edit"),
  validateParams(wholesalerIdParamSchema),
  validateBody(updateWholesalerSchema),
  updateWholesaler
);
router.delete(
  "/wholesalers/:id",
  requirePermission(MODULE, "delete"),
  validateParams(wholesalerIdParamSchema),
  deleteWholesaler
);

// Purchase Orders CRUD
router.get(
  "/",
  requirePermission(MODULE, "read"),
  validateQuery(queryPurchaseOrderSchema),
  getAllPurchaseOrders
);
router.get(
  "/:id",
  requirePermission(MODULE, "read"),
  validateParams(purchaseOrderIdParamSchema),
  getPurchaseOrderById
);
router.post(
  "/",
  requirePermission(MODULE, "create"),
  validateBody(createPurchaseOrderSchema),
  createPurchaseOrder
);
router.put(
  "/:id",
  requirePermission(MODULE, "edit"),
  validateParams(purchaseOrderIdParamSchema),
  validateBody(updatePurchaseOrderSchema),
  updatePurchaseOrder
);
router.patch(
  "/:id/status",
  requirePermission(MODULE, "edit"),
  validateParams(purchaseOrderIdParamSchema),
  validateBody(updatePurchaseOrderStatusSchema),
  updateOrderStatus
);
router.patch(
  "/:id/approve",
  requirePermission(MODULE, "specialGranted"),
  validateParams(purchaseOrderIdParamSchema),
  validateBody(approvePurchaseOrderSchema),
  approvePurchaseOrder
);
router.post(
  "/:id/receive",
  requirePermission(MODULE, "edit"),
  validateParams(purchaseOrderIdParamSchema),
  validateBody(receiveStockSchema),
  receiveStock
);
router.patch(
  "/:id/receive",
  requirePermission(MODULE, "edit"),
  validateParams(purchaseOrderIdParamSchema),
  validateBody(receiveStockSchema),
  receiveStock
);
router.delete(
  "/:id",
  requirePermission(MODULE, "delete"),
  validateParams(purchaseOrderIdParamSchema),
  deletePurchaseOrder
);

export default router;
