import { Router } from "express";
import { getProfitLoss } from "../controllers/profitLossController";
import { authGuard, requirePermission } from "../middlewares/authGuard";
import { validateQuery } from "../utils/validate";
import { profitLossQuerySchema } from "../validations/profitLossValidation";

const router = Router();

router.use(authGuard);

router.get(
  "/",
  requirePermission("Profit & Loss", "read"),
  validateQuery(profitLossQuerySchema),
  getProfitLoss
);

export default router;
