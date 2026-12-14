import { Router } from "express";
import {
  createAllocation,
  deleteAllocation,
  getAllAllocations,
  getStaffMios,
  updateAllocation,
} from "../controllers/zoneAllocationController";
import { authGuard, requirePermission } from "../middlewares/authGuard";
import { validateBody, validateParams, validateQuery } from "../utils/validate";
import {
  createZoneAllocationSchema,
  getZoneAllocationsQuerySchema,
  updateZoneAllocationSchema,
  zoneAllocationIdParamSchema,
} from "../validations/zoneAllocationValidation";

const router = Router();

const MODULE = "MIO Zone Allocation";

router.use(authGuard);

router.get(
  "/",
  requirePermission(MODULE, "read"),
  validateQuery(getZoneAllocationsQuerySchema),
  getAllAllocations
);
router.get("/staff-mios", requirePermission(MODULE, "read"), getStaffMios);
router.post(
  "/",
  requirePermission(MODULE, "create"),
  validateBody(createZoneAllocationSchema),
  createAllocation
);
router.put(
  "/:id",
  requirePermission(MODULE, "edit"),
  validateParams(updateZoneAllocationSchema),
  validateBody(updateZoneAllocationSchema),
  updateAllocation
);
router.delete(
  "/:id",
  requirePermission(MODULE, "delete"),
  validateParams(zoneAllocationIdParamSchema),
  deleteAllocation
);

export default router;
