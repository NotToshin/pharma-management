import { Request, Response } from "express";
import { staffService } from "../services/staffService";
import { sendResponse } from "../utils/response";
import { catchAsync } from "../utils/catchAsync";
import { GetStaffQueryInput } from "../validations/staffValidation";

export const getAllStaff = catchAsync(async (req: Request, res: Response) => {
  const query = req.query as unknown as GetStaffQueryInput;
  const result = await staffService.getAllStaff(query);
  sendResponse(res, 200, "Staff list retrieved successfully", result.rows, result.meta);
});

export const getStaffOptions = catchAsync(async (req: Request, res: Response) => {
  const options = await staffService.getStaffOptions({
    role: typeof req.query.role === "string" ? req.query.role : undefined,
    search:
      typeof req.query.search === "string"
        ? req.query.search
        : typeof req.query.searchTerm === "string"
          ? req.query.searchTerm
          : undefined,
    limit: typeof req.query.limit === "string" ? req.query.limit : undefined,
  });

  res.setHeader("Cache-Control", "no-store");
  sendResponse(res, 200, "Staff options retrieved successfully", options);
});

export const getStaffStats = catchAsync(async (_req: Request, res: Response) => {
  const stats = await staffService.getStaffStats();
  res.setHeader("Cache-Control", "no-store");
  sendResponse(res, 200, "Staff statistics retrieved successfully", stats);
});

export const getStaffProvisioningOptions = catchAsync(async (_req: Request, res: Response) => {
  const options = await staffService.getStaffProvisioningOptions();
  res.setHeader("Cache-Control", "no-store");
  sendResponse(res, 200, "Staff provisioning options retrieved successfully", options);
});

export const getNextEmployeeId = catchAsync(async (_req: Request, res: Response) => {
  const empId = await staffService.getNextEmployeeId();
  res.setHeader("Cache-Control", "no-store");
  sendResponse(res, 200, "Next employee ID retrieved successfully", { empId });
});

export const getAdministratorSupervisors = catchAsync(async (_req: Request, res: Response) => {
  const supervisors = await staffService.getAdministratorSupervisors();
  res.setHeader("Cache-Control", "no-store");
  sendResponse(res, 200, "Administrator supervisors retrieved successfully", supervisors);
});

export const createStaff = catchAsync(async (req: Request, res: Response) => {
  const newStaff = await staffService.createStaff(req.body);
  sendResponse(res, 201, "Staff created successfully", newStaff);
});

export const updateStaff = catchAsync(async (req: Request, res: Response) => {
  const { id } = req.params;
  const updatedStaff = await staffService.updateStaff(id, req.body);
  sendResponse(res, 200, "Staff updated successfully", updatedStaff);
});

export const deleteStaff = catchAsync(async (req: Request, res: Response) => {
  const { id } = req.params;
  await staffService.deleteStaff(id);
  sendResponse(res, 200, "Staff deleted successfully");
});
