import { Request, Response } from "express";
import { inventoryService } from "../services/inventoryService";
import { sendResponse } from "../utils/response";
import { catchAsync } from "../utils/catchAsync";

/** Actor identity always comes from the authenticated session, never headers. */
function resolveActorContext(req: Request) {
  const user = req.user!;
  return {
    name: user.name,
    email: user.email.toLowerCase(),
    role: user.role?.name || user.role?.code || "Operator",
  };
}

export const getBatchOptions = catchAsync(async (req: Request, res: Response) => {
  const options = await inventoryService.getBatchOptions({
    search: typeof req.query.search === "string" ? req.query.search : undefined,
    searchTerm:
      typeof req.query.searchTerm === "string" ? req.query.searchTerm : undefined,
    limit: typeof req.query.limit === "string" ? req.query.limit : undefined,
  });

  res.setHeader("Cache-Control", "no-store");
  sendResponse(res, 200, "Inventory options retrieved successfully", options);
});

export const getAllBatches = catchAsync(async (req: Request, res: Response) => {
  const result = await inventoryService.getAllBatches(
    req.query as {
      search?: string;
      searchTerm?: string;
      category?: string;
      fefoStatus?: string;
      storageCondition?: string;
      sort?: string;
      sortBy?: string;
      sortOrder?: string;
      page?: number | string;
      limit?: number | string;
    }
  );
  sendResponse(
    res,
    200,
    "Inventory batches retrieved successfully",
    result.rows,
    result.meta
  );
});

export const getMedicineMovements = catchAsync(async (req: Request, res: Response) => {
  const { brandName, genericName, skuCode } = req.query as {
    brandName: string;
    genericName?: string;
    skuCode?: string;
  };
  const movements = await inventoryService.getMedicineMovements({ brandName, genericName, skuCode });
  sendResponse(res, 200, "Medicine in and out details retrieved successfully", movements);
});

export const getInventoryStats = catchAsync(async (req: Request, res: Response) => {
  const stats = await inventoryService.getInventoryStats();
  sendResponse(res, 200, "Inventory summary metrics computed successfully", stats);
});

export const getBatchById = catchAsync(async (req: Request, res: Response) => {
  const { id } = req.params;
  const batch = await inventoryService.getBatchById(id);
  sendResponse(res, 200, "Inventory batch details retrieved successfully", batch);
});

export const createBatch = catchAsync(async (req: Request, res: Response) => {
  const actor = resolveActorContext(req);
  const newBatch = await inventoryService.createBatch(req.body, actor);
  sendResponse(res, 201, "Inventory batch received and registered successfully", newBatch);
});

export const updateBatch = catchAsync(async (req: Request, res: Response) => {
  const { id } = req.params;
  const actor = resolveActorContext(req);
  const updated = await inventoryService.updateBatch(id, req.body, actor);
  sendResponse(res, 200, "Inventory batch details updated successfully", updated);
});

export const adjustStock = catchAsync(async (req: Request, res: Response) => {
  const { id } = req.params;
  const { type, quantity, reason, authorizedBy } = req.body;
  const actor = resolveActorContext(req);

  const updated = await inventoryService.adjustStock(
    id,
    type,
    Number(quantity),
    reason,
    authorizedBy,
    actor
  );
  sendResponse(res, 200, `Stock adjustment (${type}) applied successfully`, updated);
});

export const quarantineBatch = catchAsync(async (req: Request, res: Response) => {
  const { id } = req.params;
  const { action, reason, targetBin, authorizedBy } = req.body;
  const actor = resolveActorContext(req);

  const updated = await inventoryService.quarantineBatch(
    id,
    action,
    reason,
    targetBin,
    authorizedBy,
    actor
  );

  const message =
    action === "QUARANTINE"
      ? "Batch quarantined and removed from active pick orders successfully"
      : "Batch released from quarantine and restored to active pick bay";

  sendResponse(res, 200, message, updated);
});

export const deleteBatch = catchAsync(async (req: Request, res: Response) => {
  const { id } = req.params;
  const actor = resolveActorContext(req);
  const deletedBatch = await inventoryService.deleteBatch(id, actor);
  sendResponse(res, 200, "Inventory batch removed permanently from ledger", deletedBatch);
});