import { Router } from "express";
import {
  getAllDoctors,
  getDoctorById,
  createDoctor,
  updateDoctor,
  deleteDoctor,
  bulkImportDoctors,
} from "../controllers/doctorController";
import { validateBody, validateParams, validateQuery } from "../utils/validate";
import {
  createDoctorSchema,
  updateDoctorSchema,
  doctorIdParamSchema,
  bulkImportDoctorSchema,
  getDoctorsQuerySchema,
} from "../validations/doctorValidation";
import { requireAuth } from "../middlewares/requireAuth";

const router = Router();

router.get("/", requireAuth(), validateQuery(getDoctorsQuerySchema), getAllDoctors);
router.post("/bulk-import", requireAuth(), validateBody(bulkImportDoctorSchema), bulkImportDoctors);
router.get("/:id", requireAuth(), validateParams(doctorIdParamSchema), getDoctorById);
router.post("/", requireAuth(), validateBody(createDoctorSchema), createDoctor);
router.put("/:id", requireAuth(), validateParams(doctorIdParamSchema), validateBody(updateDoctorSchema), updateDoctor);
router.delete("/:id", requireAuth(), validateParams(doctorIdParamSchema), deleteDoctor);

export default router;
