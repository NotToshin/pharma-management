import { Router } from "express";
import {
  createTarget,
  deleteTarget,
  getAllTargets,
  getTargetOptions,
  updateTarget,
} from "../controllers/territoryTargetController";
import { authGuard, requirePermission } from "../middlewares/authGuard";
import { validateBody, validateParams, validateQuery } from "../utils/validate";
import {
  createTerritoryTargetSchema,
  queryTerritoryTargetSchema,
  territoryTargetIdParamSchema,
  updateTerritoryTargetSchema,
} from "../validations/territoryTargetValidation";

const router = Router();

const MODULE = "Target Vs Achievement";

router.use(authGuard);

router.get(
  "/",
  requirePermission(MODULE, "read"),
  validateQuery(queryTerritoryTargetSchema),
  getAllTargets
);
router.get("/options", requirePermission(MODULE, "read"), getTargetOptions);
router.post(
  "/",
  requirePermission(MODULE, "create"),
  validateBody(createTerritoryTargetSchema),
  createTarget
);
router.put(
  "/:id",
  requirePermission(MODULE, "edit"),
  validateParams(territoryTargetIdParamSchema),
  validateBody(updateTerritoryTargetSchema),
  updateTarget
);
router.delete(
  "/:id",
  requirePermission(MODULE, "delete"),
  validateParams(territoryTargetIdParamSchema),
  deleteTarget
);

export default router;
