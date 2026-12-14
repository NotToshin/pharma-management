import { Router } from "express";
import {
  createSettlement,
  deleteSettlement,
  getOpenBills,
  getSettlements,
  reverseSettlement,
} from "../controllers/settlementController";
import { authGuard, requirePermission } from "../middlewares/authGuard";
import { validateBody, validateParams, validateQuery } from "../utils/validate";
import {
  createSettlementSchema,
  openBillsQuerySchema,
  querySettlementSchema,
  settlementIdParamSchema,
} from "../validations/settlementValidation";

const router = Router();

const MODULE = "Supplier Payments";

router.use(authGuard);

router.get(
  "/open-bills",
  requirePermission(MODULE, "read"),
  validateQuery(openBillsQuerySchema),
  getOpenBills
);
router.get(
  "/",
  requirePermission(MODULE, "read"),
  validateQuery(querySettlementSchema),
  getSettlements
);
router.post(
  "/",
  requirePermission(MODULE, "create"),
  validateBody(createSettlementSchema),
  createSettlement
);
router.post(
  "/:id/reverse",
  requirePermission(MODULE, "specialGranted"),
  validateParams(settlementIdParamSchema),
  reverseSettlement
);
router.delete(
  "/:id",
  requirePermission(MODULE, "delete"),
  validateParams(settlementIdParamSchema),
  deleteSettlement
);

export default router;
