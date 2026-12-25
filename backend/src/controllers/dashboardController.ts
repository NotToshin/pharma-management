import { Request, Response } from "express";
import { dashboardReport } from "../services/reportQueue";
import { sendResponse } from "../utils/response";
import { catchAsync } from "../utils/catchAsync";

export const getDashboardTelemetry = catchAsync(async (req: Request, res: Response) => {
  const telemetry = await dashboardReport();
  sendResponse(res, 200, "Dashboard telemetry retrieved successfully", telemetry);
});