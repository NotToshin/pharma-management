import { Router } from "express";
import {
  createRole,
  deleteUser,
  getRoles,
  getUsers,
  provisionUser,
  revokeUserSessions,
  toggleUserStatus,
  updateRolePermissions,
  updateUser,
} from "../controllers/rbacController";
import { validateBody, validateParams, validateQuery } from "../utils/validate";
import {
  provisionUserSchema,
  createRoleSchema,
  updateRolePermissionsSchema,
  updateUserSchema,
  userIdParamSchema,
  getUsersQuerySchema,
} from "../validations/rbacValidation";
import { authGuard, requireSuperAdmin } from "../middlewares/authGuard";

const router = Router();

// The whole matrix is a super-admin surface. `requireSuperAdmin` checks the
// canonical SystemRole code from the database — never an email, role name, or
// module grant. There is no public login alias on this router any more.
router.use(authGuard, requireSuperAdmin);

router.get("/roles", getRoles);
router.post("/roles", validateBody(createRoleSchema), createRole);
router.put(
  "/roles/:id/permissions",
  validateParams(updateRolePermissionsSchema),
  validateBody(updateRolePermissionsSchema),
  updateRolePermissions
);

router.get("/users", validateQuery(getUsersQuerySchema), getUsers);
router.post("/users", validateBody(provisionUserSchema), provisionUser);
router.put(
  "/users/:id",
  validateParams(userIdParamSchema),
  validateBody(updateUserSchema),
  updateUser
);
router.delete("/users/:id", validateParams(userIdParamSchema), deleteUser);
router.put(
  "/users/:id/status",
  validateParams(userIdParamSchema),
  toggleUserStatus
);
router.post(
  "/users/:id/revoke-sessions",
  validateParams(userIdParamSchema),
  revokeUserSessions
);

export default router;
