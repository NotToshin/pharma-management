import { Router } from "express";
import {
  createOrder,
  deleteOrder,
  getAllOrders,
  getOrderStats,
  updateOrder,
  updateOrderInvoice,
  updateOrderStatus,
} from "../controllers/orderController";
import { authGuard, requirePermission } from "../middlewares/authGuard";
import { validateBody, validateParams, validateQuery } from "../utils/validate";
import {
  createOrderSchema,
  getOrdersQuerySchema,
  orderIdParamSchema,
  updateOrderInvoiceSchema,
  updateOrderSchema,
  updateOrderStatusSchema,
} from "../validations/orderValidation";

const router = Router();

const MODULE = "Sales Orders";

router.use(authGuard);

router.get(
  "/",
  requirePermission(MODULE, "read"),
  validateQuery(getOrdersQuerySchema),
  getAllOrders
);
router.get("/stats", requirePermission(MODULE, "read"), getOrderStats);
router.post(
  "/",
  requirePermission(MODULE, "create"),
  validateBody(createOrderSchema),
  createOrder
);
router.patch(
  "/:id",
  requirePermission(MODULE, "edit"),
  validateParams(updateOrderSchema),
  validateBody(updateOrderSchema),
  updateOrder
);
router.patch(
  "/:id/invoice",
  requirePermission(MODULE, "edit"),
  validateParams(updateOrderInvoiceSchema),
  validateBody(updateOrderInvoiceSchema),
  updateOrderInvoice
);
router.put(
  "/:id",
  requirePermission(MODULE, "edit"),
  validateParams(updateOrderStatusSchema),
  validateBody(updateOrderStatusSchema),
  updateOrderStatus
);
router.delete(
  "/:id",
  requirePermission(MODULE, "delete"),
  validateParams(orderIdParamSchema),
  deleteOrder
);

export default router;
