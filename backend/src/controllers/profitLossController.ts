import { Request, Response } from "express";
import { profitLossService } from "../services/profitLossService";
import { sendResponse } from "../utils/response";
import { catchAsync } from "../utils/catchAsync";

export const getProfitLoss = catchAsync(async (req: Request, res: Response) => {
  const result = await profitLossService.getProfitLoss(req.query);
  sendResponse(res, 200, "Profit and loss statement retrieved successfully", result);
});
