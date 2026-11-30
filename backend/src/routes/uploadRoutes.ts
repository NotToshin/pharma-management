import { Router } from "express";
import { generateUploadSignature } from "../controllers/uploadController";
import { requireAuth } from "../middlewares/requireAuth";
import { validateBody } from "../utils/validate";
import { createUploadSignatureSchema } from "../validations/uploadValidation";

const router = Router();

router.post(
  "/signature",
  requireAuth(),
  validateBody(createUploadSignatureSchema),
  generateUploadSignature
);

export default router;
