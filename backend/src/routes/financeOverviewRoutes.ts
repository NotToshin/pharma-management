import { Router } from "express";
import { getFinancialOverview } from "../controllers/financeOverviewController";
import { authGuard, requirePermission } from "../middlewares/authGuard";
import { validateQuery } from "../utils/validate";
import { queryFinanceOverviewSchema } from "../validations/financeOverviewValidation";

const router = Router();

router.use(authGuard);

router.get(
  "/",
  requirePermission("Treasury Overview", "read"),
  validateQuery(queryFinanceOverviewSchema),
  getFinancialOverview
);
router.get(
  "/metrics",
  requirePermission("Treasury Overview", "read"),
  validateQuery(queryFinanceOverviewSchema),
  getFinancialOverview
);

export default router;
