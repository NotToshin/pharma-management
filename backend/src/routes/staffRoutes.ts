import { Router } from "express";
import {
  createStaff,
  deleteStaff,
  getAllStaff,
  getAdministratorSupervisors,
  getNextEmployeeId,
  getStaffOptions,
  getStaffProvisioningOptions,
  getStaffStats,
  updateStaff,
} from "../controllers/staffController";
import { authGuard, requirePermission } from "../middlewares/authGuard";
import { validateBody, validateParams, validateQuery } from "../utils/validate";
import {
  createStaffSchema,
  getStaffQuerySchema,
  staffIdParamSchema,
  updateStaffSchema,
} from "../validations/staffValidation";

const router = Router();

const MODULE = "Staff Directory & Roles";

router.use(authGuard);

// Minimal picker payload for MIO/supervisor selectors on other screens.
// Any-of the modules whose forms legitimately need a staff picker; an
// empty-matrix role gets 403.
router.get(
  "/options",
  requirePermission(
    [
      "Staff Directory & Roles",
      "Doctors List",
      "Doctor Visit Logs",
      "Pharmacy Clients",
      "Sales Orders",
      "Delivery Cash Collections",
      "Salary",
      "Role Permissions (RBAC)",
    ],
    "read"
  ),
  getStaffOptions
);
// KPI counters for the directory header; no full staff rows are downloaded.
router.get("/stats", requirePermission(MODULE, "read"), getStaffStats);
// RBAC provisioning needs the work email; this is the only staff picker that
// returns it, and it is super-admin-only at the router level.
router.get(
  "/provisioning-options",
  requirePermission("Role Permissions (RBAC)", "read"),
  getStaffProvisioningOptions
);
// Full directory (PII + employment fields) requires the Staff Directory grant.
router.get("/", requirePermission(MODULE, "read"), validateQuery(getStaffQuerySchema), getAllStaff);
router.get(
  "/next-employee-id",
  requirePermission(MODULE, "create"),
  getNextEmployeeId
);
router.get(
  "/supervisors",
  requirePermission(MODULE, "read"),
  getAdministratorSupervisors
);
router.post(
  "/",
  requirePermission(MODULE, "create"),
  validateBody(createStaffSchema),
  createStaff
);
router.put(
  "/:id",
  requirePermission(MODULE, "edit"),
  validateParams(updateStaffSchema),
  validateBody(updateStaffSchema),
  updateStaff
);
router.delete(
  "/:id",
  requirePermission(MODULE, "delete"),
  validateParams(staffIdParamSchema),
  deleteStaff
);

export default router;
