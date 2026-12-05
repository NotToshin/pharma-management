import { Request, Response } from "express";
import { collectionService } from "../services/collectionService";
import { sendResponse } from "../utils/response";
import { catchAsync } from "../utils/catchAsync";

export const getCollectionMetrics = catchAsync(async (req: Request, res: Response) => {
  const metrics = await collectionService.getCollectionMetrics();
  sendResponse(res, 200, "Collection metrics retrieved successfully", metrics);
});

export const getAllCollections = catchAsync(async (req: Request, res: Response) => {
  const result = await collectionService.getAllCollections(req.query);
  sendResponse(res, 200, "Delivery collections retrieved successfully", result.collections, result.meta);
});

export const getCollectionById = catchAsync(async (req: Request, res: Response) => {
  const { id } = req.params;
  const collection = await collectionService.getCollectionById(id);
  sendResponse(res, 200, "Collection receipt retrieved successfully", collection);
});

export const getCollectionInvoice = catchAsync(async (req: Request, res: Response) => {
  const { id } = req.params;
  const invoice = await collectionService.getCollectionInvoice(id);
  res.setHeader("Cache-Control", "no-store");
  sendResponse(res, 200, "Collection invoice retrieved successfully", invoice);
});

export const updateCollection = catchAsync(async (req: Request, res: Response) => {
  const actorName =
    (req as any).user?.name ||
    (req.headers["x-user-name"] as string) ||
    "Finance Controller";

  const updated = await collectionService.updateInvoiceCollection(
    req.params.id,
    req.body,
    actorName
  );
  sendResponse(res, 200, "Invoice collection updated successfully", updated);
});

export const settleCollections = catchAsync(async (req: Request, res: Response) => {
  const actorName =
    (req as any).user?.name ||
    (req.headers["x-user-name"] as string) ||
    "Finance Controller";

  const result = await collectionService.settleAndClearCollections(req.body, actorName);
  sendResponse(res, 200, "Collections cleared and deposited to ledger successfully", result);
});
