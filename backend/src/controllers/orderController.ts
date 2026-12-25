import { retryKey } from "../services/mutationReceipt";
import { isSuperAdminCode } from "../constants/security";
import { Request, Response } from "express";
import { orderService } from "../services/orderService";
import { resolveDataScope } from "../services/dataScopeService";
import { sendResponse } from "../utils/response";
import { catchAsync } from "../utils/catchAsync";
import { GetOrdersQueryInput } from "../validations/orderValidation";

export const getAllOrders = catchAsync(async (req: Request, res: Response) => {
  const query = req.query as GetOrdersQueryInput;
  const result = await orderService.getAllOrders(query, resolveDataScope(req.user));
  sendResponse(res, 200, "Orders retrieved successfully", result.rows, result.meta);
});

export const getOrderStats = catchAsync(async (req: Request, res: Response) => {
  const stats = await orderService.getOrderStats(resolveDataScope(req.user));
  sendResponse(res, 200, "Sales order statistics retrieved successfully", stats);
});

export const createOrder = catchAsync(async (req: Request, res: Response) => {
  const result = await orderService.createOrder(req.body, resolveDataScope(req.user), retryKey(req, "orders.create"));
  sendResponse(res, 201, "Order created successfully", result);
});

export const updateOrderStatus = catchAsync(async (req: Request, res: Response) => {
  const { id } = req.params;
  const { status } = req.body;

  const updatedOrder = await orderService.updateOrderStatus(
    id,
    status,
    resolveDataScope(req.user),
    isSuperAdminCode(req.user?.role?.code) || !!req.user?.role?.permissions?.some(p =>
      p.module.toLowerCase() === "delivery cash collections" && p.specialGranted)
  );
  sendResponse(res, 200, "Order status updated successfully", updatedOrder);
});

export const deleteOrder = catchAsync(async (req: Request, res: Response) => {
  const { id } = req.params;
  await orderService.deleteOrder(id, resolveDataScope(req.user));
  sendResponse(res, 200, "Order deleted successfully");
});

export const updateOrderInvoice = catchAsync(async (req: Request, res: Response) => {
  const order = await orderService.updateOrderInvoice(
    req.params.id,
    req.body,
    resolveDataScope(req.user)
  );
  sendResponse(res, 200, "Invoice details updated successfully", order);
});

export const updateOrder = catchAsync(async (req: Request, res: Response) => {
  const order = await orderService.updateOrder(
    req.params.id,
    req.body,
    resolveDataScope(req.user)
  );
  sendResponse(res, 200, "Sales order updated successfully", order);
});
