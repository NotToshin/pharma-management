import { Request, Response } from "express";
import { catchAsync } from "../utils/catchAsync";
import { sendResponse } from "../utils/response";
import { territoryTargetService } from "../services/territoryTargetService";
import { resolveDataScope } from "../services/dataScopeService";
import { QueryTerritoryTargetInput } from "../validations/territoryTargetValidation";

export const getAllTargets = catchAsync(async (req: Request, res: Response) => {
  const query = (req.query ?? {}) as QueryTerritoryTargetInput;
  const { targets, chart, summary, meta } = await territoryTargetService.getAllTargets(
    query,
    resolveDataScope(req.user)
  );
  sendResponse(
    res,
    200,
    "Territory targets retrieved successfully",
    { targets, chart, summary },
    meta
  );
});

export const getTargetOptions = catchAsync(async (req: Request, res: Response) => {
  const options = await territoryTargetService.getTargetOptions(
    resolveDataScope(req.user)
  );
  sendResponse(res, 200, "Territory target options retrieved successfully", options);
});

export const createTarget = catchAsync(async (req: Request, res: Response) => {
  const newTarget = await territoryTargetService.createTarget(
    req.body,
    resolveDataScope(req.user)
  );
  sendResponse(res, 201, "Territory target created successfully", newTarget);
});

export const updateTarget = catchAsync(async (req: Request, res: Response) => {
  const { id } = req.params;
  const updatedTarget = await territoryTargetService.updateTarget(
    id,
    req.body,
    resolveDataScope(req.user)
  );
  sendResponse(res, 200, "Territory target updated successfully", updatedTarget);
});

export const deleteTarget = catchAsync(async (req: Request, res: Response) => {
  const { id } = req.params;
  const result = await territoryTargetService.deleteTarget(
    id,
    resolveDataScope(req.user)
  );
  sendResponse(res, 200, "Territory target deleted successfully", result);
});
