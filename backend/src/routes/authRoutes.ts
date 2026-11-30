import { Router } from "express";
import { login, refreshToken, logout, updateProfile } from "../controllers/authController";
import { validateBody } from "../utils/validate";
import { loginSchema, updateProfileSchema } from "../validations/authValidation";
import { requireAuth } from "../middlewares/requireAuth";

const router = Router();

router.post("/login", validateBody(loginSchema), login);
router.patch("/profile", requireAuth(), validateBody(updateProfileSchema), updateProfile);
router.post("/refresh-token", refreshToken);
router.post("/logout", logout);

export default router;
