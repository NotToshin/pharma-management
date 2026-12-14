import { Router } from "express";
import {
  deleteSalary,
  generatePayrollForMonth,
  getSalariesByMonth,
  updateSalary,
  upsertSalary,
} from "../controllers/salaryController";
import { authGuard, requirePermission } from "../middlewares/authGuard";
import { validateBody, validateParams, validateQuery } from "../utils/validate";
import {
  generatePayrollSchema,
  getSalariesQuerySchema,
  salaryIdParamSchema,
  updateSalarySchema,
  upsertSalarySchema,
} from "../validations/salaryValidation";

const router = Router();

const MODULE = "Salary";

router.use(authGuard);

router.get(
  "/",
  requirePermission(MODULE, "read"),
  validateQuery(getSalariesQuerySchema),
  getSalariesByMonth
);
router.post(
  "/",
  requirePermission(MODULE, "create"),
  validateBody(upsertSalarySchema),
  upsertSalary
);
router.post(
  "/generate",
  requirePermission(MODULE, "create"),
  validateBody(generatePayrollSchema),
  generatePayrollForMonth
);
router.put(
  "/:id",
  requirePermission(MODULE, "edit"),
  validateParams(updateSalarySchema),
  validateBody(updateSalarySchema),
  updateSalary
);
router.delete(
  "/:id",
  requirePermission(MODULE, "delete"),
  validateParams(salaryIdParamSchema),
  deleteSalary
);

export default router;
