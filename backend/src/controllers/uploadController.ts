import { Request, Response } from "express";
import { cloudinaryService } from "../services/cloudinaryService";
import { sendResponse } from "../utils/response";
import { catchAsync } from "../utils/catchAsync";

export const generateUploadSignature = catchAsync(
  async (req: Request, res: Response) => {
    const signature = cloudinaryService.generateUploadSignature(
      req.body.resource
    );

    // Signatures and timestamps are short-lived and must not be cached.
    res.setHeader("Cache-Control", "no-store");
    sendResponse(res, 200, "Upload signature generated", signature);
  }
);
