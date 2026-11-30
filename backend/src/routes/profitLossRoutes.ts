import { Router } from "express";
import { getProfitLoss } from "../controllers/profitLossController";
import { validateQuery } from "../utils/validate";
import { profitLossQuerySchema } from "../validations/profitLossValidation";
import { requireAuth, requirePermission } from "../middlewares/requireAuth";

const router = Router();
router.use(requireAuth());

router.get(
  "/",
  requirePermission("Profit & Loss", "read"),
  validateQuery(profitLossQuerySchema),
  getProfitLoss
);

export default router;
