import { Router } from "express";
import {
  bulkImportDoctors,
  createDoctor,
  deleteDoctor,
  getAllDoctors,
  getDoctorById,
  getDoctorOptions,
  updateDoctor,
} from "../controllers/doctorController";
import { authGuard, requirePermission } from "../middlewares/authGuard";
import { validateBody, validateParams, validateQuery } from "../utils/validate";
import {
  bulkImportDoctorSchema,
  createDoctorSchema,
  doctorIdParamSchema,
  getDoctorsQuerySchema,
  updateDoctorSchema,
} from "../validations/doctorValidation";

const router = Router();

const MODULE = "Doctors List";

router.use(authGuard);

router.get(
  "/options",
  requirePermission(["Doctors List", "Doctor Visit Logs"], "read"),
  getDoctorOptions
);
router.get(
  "/",
  requirePermission(MODULE, "read"),
  validateQuery(getDoctorsQuerySchema),
  getAllDoctors
);
router.post(
  "/bulk-import",
  requirePermission(MODULE, "create"),
  validateBody(bulkImportDoctorSchema),
  bulkImportDoctors
);
router.get(
  "/:id",
  requirePermission(MODULE, "read"),
  validateParams(doctorIdParamSchema),
  getDoctorById
);
router.post(
  "/",
  requirePermission(MODULE, "create"),
  validateBody(createDoctorSchema),
  createDoctor
);
router.put(
  "/:id",
  requirePermission(MODULE, "edit"),
  validateParams(doctorIdParamSchema),
  validateBody(updateDoctorSchema),
  updateDoctor
);
router.delete(
  "/:id",
  requirePermission(MODULE, "delete"),
  validateParams(doctorIdParamSchema),
  deleteDoctor
);

export default router;
