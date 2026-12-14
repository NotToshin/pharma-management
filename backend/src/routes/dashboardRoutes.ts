import { Router } from "express";
import { getDashboardTelemetry } from "../controllers/dashboardController";
import { authGuard, requirePermission } from "../middlewares/authGuard";

const router = Router();

router.use(authGuard);
router.get("/telemetry", requirePermission("Dashboard", "read"), getDashboardTelemetry);

export default router;
