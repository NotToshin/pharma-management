import { Router } from "express";
import {
  getAllStaff,
  getNextEmployeeId,
  getAdministratorSupervisors,
  createStaff,
  updateStaff,
  deleteStaff,
} from "../controllers/staffController";
import { requireAuth, requirePermission } from "../middlewares/requireAuth";
import { validateBody, validateParams, validateQuery } from "../utils/validate";
import {
  createStaffSchema,
  updateStaffSchema,
  staffIdParamSchema,
  getStaffQuerySchema,
} from "../validations/staffValidation";

const router = Router();

router.get("/", validateQuery(getStaffQuerySchema), getAllStaff);
router.get("/next-employee-id", requireAuth(), requirePermission("Staff Directory & Roles", "create"), getNextEmployeeId);
router.get(
  "/supervisors",
  requireAuth(),
  requirePermission("Staff Directory & Roles", "read"),
  getAdministratorSupervisors
);
router.post("/", requireAuth(), requirePermission("Staff Directory & Roles", "create"), validateBody(createStaffSchema), createStaff);
router.put("/:id", requireAuth(), requirePermission("Staff Directory & Roles", "edit"), validateParams(updateStaffSchema), validateBody(updateStaffSchema), updateStaff);
router.delete("/:id", validateParams(staffIdParamSchema), deleteStaff);

export default router;
