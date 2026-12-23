import { Request, Response } from "express";
import { paymentService } from "../services/paymentService";
import { accountLedgerService } from "../services/accountLedgerService";
import { sendResponse } from "../utils/response";
import { catchAsync } from "../utils/catchAsync";
import { resolveCreatorScope } from "../services/dataScopeService";

export const getNextVoucherNumber = catchAsync(async (req: Request, res: Response) => {
  const nextCode = await paymentService.getNextVoucherNumber();
  sendResponse(res, 200, "Next voucher number generated", { nextVoucherNo: nextCode });
});

export const getSettlementAccountOptions = catchAsync(
  async (_req: Request, res: Response) => {
    const options = await accountLedgerService.getAccountOptions();
    res.setHeader("Cache-Control", "no-store");
    sendResponse(
      res,
      200,
      "Settlement account options retrieved successfully",
      options
    );
  }
);

export const getVoucherMetrics = catchAsync(async (req: Request, res: Response) => {
  const metrics = await paymentService.getVoucherMetrics(resolveCreatorScope(req.user));
  sendResponse(res, 200, "Voucher metrics retrieved successfully", metrics);
});

export const getAllVouchers = catchAsync(async (req: Request, res: Response) => {
  const result = await paymentService.getAllVouchers(
    req.query,
    resolveCreatorScope(req.user)
  );
  sendResponse(res, 200, "Payment vouchers retrieved successfully", result.vouchers, result.meta);
});

export const getVoucherById = catchAsync(async (req: Request, res: Response) => {
  const { id } = req.params;
  const voucher = await paymentService.getVoucherById(id, resolveCreatorScope(req.user));
  sendResponse(res, 200, "Payment voucher retrieved successfully", voucher);
});

export const createVoucher = catchAsync(async (req: Request, res: Response) => {
  const actorName =
    req.user!.name;

  const newVoucher = await paymentService.createVoucher(
    req.body,
    actorName,
    resolveCreatorScope(req.user)
  );
  sendResponse(res, 201, "Payment voucher created successfully", newVoucher);
});

export const updateVoucher = catchAsync(async (req: Request, res: Response) => {
  const { id } = req.params;
  const actorName =
    req.user!.name;

  const updated = await paymentService.updateVoucher(
    id,
    req.body,
    actorName,
    resolveCreatorScope(req.user)
  );
  sendResponse(res, 200, "Payment voucher updated successfully", updated);
});

export const authorizeVoucher = catchAsync(async (req: Request, res: Response) => {
  const { id } = req.params;
  const { action, chequeNumber, financialAccountId, paymentMethod, rejectionReason, approverName } = req.body;

  const actor =
    req.user!.name;

  const result = await paymentService.authorizeVoucher(
    id,
    action,
    {
      chequeNumber,
      financialAccountId,
      paymentMethod,
      rejectionReason,
      approverName: actor,
    },
    resolveCreatorScope(req.user)
  );

  sendResponse(res, 200, `Payment voucher ${action}d successfully`, result);
});

export const deleteVoucher = catchAsync(async (req: Request, res: Response) => {
  const { id } = req.params;
  const actorName =
    req.user!.name;

  await paymentService.deleteVoucher(id, actorName, resolveCreatorScope(req.user));
  sendResponse(res, 200, "Payment voucher deleted successfully");
});
