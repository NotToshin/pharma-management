import { Router } from "express";
import {
  getAllTargets,
  getTargetOptions,
  createTarget,
  updateTarget,
  deleteTarget,
} from "../controllers/territoryTargetController";
import { validateBody, validateParams, validateQuery } from "../utils/validate";
import {
  createTerritoryTargetSchema,
  updateTerritoryTargetSchema,
  territoryTargetIdParamSchema,
  queryTerritoryTargetSchema,
} from "../validations/territoryTargetValidation";
import { requireAuth } from "../middlewares/requireAuth";

const router = Router();

router.get("/", requireAuth(), validateQuery(queryTerritoryTargetSchema), getAllTargets);
router.get("/options", requireAuth(), getTargetOptions);
router.post("/", requireAuth(), validateBody(createTerritoryTargetSchema), createTarget);
router.put(
  "/:id",
  requireAuth(),
  validateParams(territoryTargetIdParamSchema),
  validateBody(updateTerritoryTargetSchema),
  updateTarget
);
router.delete("/:id", requireAuth(), validateParams(territoryTargetIdParamSchema), deleteTarget);

export default router;
