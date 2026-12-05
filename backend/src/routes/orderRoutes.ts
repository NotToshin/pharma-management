import { Router } from "express";
import {
  getAllOrders,
  getOrderStats,
  createOrder,
  updateOrderStatus,
  deleteOrder,
  updateOrderInvoice,
  updateOrder,
} from "../controllers/orderController";
import { validateBody, validateParams, validateQuery } from "../utils/validate";
import {
  createOrderSchema,
  updateOrderStatusSchema,
  orderIdParamSchema,
  updateOrderInvoiceSchema,
  getOrdersQuerySchema,
  updateOrderSchema,
} from "../validations/orderValidation";
import { requireAuth, requirePermission } from "../middlewares/requireAuth";

const router = Router();

router.get("/", requireAuth(), validateQuery(getOrdersQuerySchema), getAllOrders);
router.get("/stats", requireAuth(), getOrderStats);
router.post("/", requireAuth(), requirePermission("Sales Orders", "create"), validateBody(createOrderSchema), createOrder);
router.patch("/:id", requireAuth(), requirePermission("Sales Orders", "edit"), validateParams(updateOrderSchema), validateBody(updateOrderSchema), updateOrder);
router.patch("/:id/invoice", requireAuth(), requirePermission("Sales Orders", "edit"), validateParams(updateOrderInvoiceSchema), validateBody(updateOrderInvoiceSchema), updateOrderInvoice);
router.put("/:id", requireAuth(), requirePermission("Sales Orders", "edit"), validateParams(updateOrderStatusSchema), validateBody(updateOrderStatusSchema), updateOrderStatus);
router.delete("/:id", requireAuth(), requirePermission("Sales Orders", "delete"), validateParams(orderIdParamSchema), deleteOrder);

export default router;
