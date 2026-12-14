import { Router } from "express";
import { generateUploadSignature } from "../controllers/uploadController";
import { authGuard } from "../middlewares/authGuard";
import { validateBody } from "../utils/validate";
import { createUploadSignatureSchema } from "../validations/uploadValidation";

const router = Router();

// Any signed-in operator may request a signature for a form they can open; the
// form that stores the URL still enforces its own module permission.
router.use(authGuard);

router.post(
  "/signature",
  validateBody(createUploadSignatureSchema),
  generateUploadSignature
);

export default router;
