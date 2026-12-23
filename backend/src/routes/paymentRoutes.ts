import { Router } from "express";
import {
  authorizeVoucher,
  createVoucher,
  deleteVoucher,
  getAllVouchers,
  getNextVoucherNumber,
  getSettlementAccountOptions,
  getVoucherById,
  getVoucherMetrics,
  updateVoucher,
} from "../controllers/paymentController";
import {
  authGuard,
  requireAdministrator,
  requirePermission,
} from "../middlewares/authGuard";
import { validate, validateBody, validateParams, validateQuery } from "../utils/validate";
import {
  authorizeVoucherSchema,
  createVoucherSchema,
  queryVoucherSchema,
  updateVoucherSchema,
  voucherIdParamSchema,
} from "../validations/paymentValidation";

const router = Router();

const MODULE = "Payments";

router.use(authGuard);

router.get("/metrics", requirePermission(MODULE, "read"), getVoucherMetrics);
router.get("/next-number", requirePermission(MODULE, "create"), getNextVoucherNumber);
router.get(
  "/settlement-accounts",
  requirePermission(MODULE, "read"),
  requireAdministrator,
  getSettlementAccountOptions
);
router.get(
  "/",
  requirePermission(MODULE, "read"),
  validateQuery(queryVoucherSchema),
  getAllVouchers
);
router.get(
  "/:id",
  requirePermission(MODULE, "read"),
  validateParams(voucherIdParamSchema),
  getVoucherById
);
router.post(
  "/",
  requirePermission(MODULE, "create"),
  validateBody(createVoucherSchema),
  createVoucher
);
router.put(
  "/:id",
  requirePermission(MODULE, "edit"),
  validate(updateVoucherSchema),
  updateVoucher
);
router.post(
  "/:id/authorize",
  requirePermission(MODULE, "read"),
  requireAdministrator,
  validate(authorizeVoucherSchema),
  authorizeVoucher
);
router.delete(
  "/:id",
  requirePermission(MODULE, "delete"),
  validateParams(voucherIdParamSchema),
  deleteVoucher
);

export default router;
