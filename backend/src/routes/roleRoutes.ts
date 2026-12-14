import { Router } from "express";
import { createRole, deleteRole, getAllRoles } from "../controllers/roleController";
import { authGuard, requirePermission } from "../middlewares/authGuard";
import { validateBody, validateParams } from "../utils/validate";
import { createHrRoleSchema, hrRoleIdParamSchema } from "../validations/roleValidation";

const router = Router();

// HR job titles. Listing is part of the Staff Directory surface; creating and
// deleting are staff-directory actions. Reserved security codes are rejected in
// the service (F-02).
router.use(authGuard);

router.get("/", requirePermission("Staff Directory & Roles", "read"), getAllRoles);
router.post(
  "/",
  requirePermission("Staff Directory & Roles", "create"),
  validateBody(createHrRoleSchema),
  createRole
);
router.delete(
  "/:id",
  requirePermission("Staff Directory & Roles", "delete"),
  validateParams(hrRoleIdParamSchema),
  deleteRole
);

export default router;
