import { Router } from "express";
import {
  createTerritory,
  deleteTerritory,
  getAllTerritories,
  getTerritoryOptions,
  updateTerritory,
} from "../controllers/territoryController";
import { authGuard, requirePermission } from "../middlewares/authGuard";
import { validateBody, validateParams, validateQuery } from "../utils/validate";
import {
  createTerritorySchema,
  queryTerritorySchema,
  territoryIdParamSchema,
  updateTerritorySchema,
} from "../validations/territoryValidation";

const router = Router();

router.use(authGuard);

// Pickers use this minimal projection; the full list (with usage aggregation)
// stays behind the Territory management grants.
router.get(
  "/options",
  requirePermission(
    [
      "Doctors List",
      "Doctor Visit Logs",
      "Pharmacy Clients",
      "Sales Orders",
      "Wholesale Purchase Orders",
      "Stock Adjustments",
      "Stock Inventory",
      "MIO Zone Allocation",
      "Target Vs Achievement",
      "Territory Sales Breakdown",
      "Role Permissions (RBAC)",
      "Staff Directory & Roles",
      "Salary",
      "Delivery Cash Collections",
      "Payments",
      "Supplier Payments",
      "Treasury Overview",
    ],
    "read"
  ),
  getTerritoryOptions
);
router.get(
  "/",
  requirePermission(["Territory Sales Breakdown", "Target Vs Achievement"], "read"),
  validateQuery(queryTerritorySchema),
  getAllTerritories
);
router.post(
  "/",
  requirePermission(["Target Vs Achievement", "Territory Sales Breakdown"], "create"),
  validateBody(createTerritorySchema),
  createTerritory
);
router.put(
  "/:id",
  requirePermission("Territory Sales Breakdown", "edit"),
  validateParams(territoryIdParamSchema),
  validateBody(updateTerritorySchema),
  updateTerritory
);
router.delete(
  "/:id",
  requirePermission("Territory Sales Breakdown", "delete"),
  validateParams(territoryIdParamSchema),
  deleteTerritory
);

export default router;
