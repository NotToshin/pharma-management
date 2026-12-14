import { Router } from "express";
import {
  getTerritoryAnalytics,
  syncRealisticBaseline,
} from "../controllers/territoryAnalyticsController";
import { authGuard, requirePermission } from "../middlewares/authGuard";

const router = Router();

const MODULE = "Territory Sales Breakdown";

router.use(authGuard);

router.get("/", requirePermission(MODULE, "read"), getTerritoryAnalytics);
router.post(
  "/sync-baseline",
  requirePermission(MODULE, "specialGranted"),
  syncRealisticBaseline
);

export default router;
