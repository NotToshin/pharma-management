import { Router } from "express";
import {
  login,
  logout,
  me,
  revokeOtherSessions,
  updateProfile,
} from "../controllers/authController";
import { authGuard } from "../middlewares/authGuard";
import { loginRateLimit } from "../middlewares/loginRateLimit";
import { validateBody } from "../utils/validate";
import { loginSchema, updateProfileSchema } from "../validations/authValidation";

const router = Router();

// Public by design: login, logout, and nothing else. Logout still works with an
// expired access cookie because it only revokes the refresh session.
router.post("/login", loginRateLimit, validateBody(loginSchema), login);
router.post("/logout", logout);

// Everything below requires a session. An expired access cookie is renewed
// transparently inside authGuard; there is no client-facing refresh endpoint.
router.use(authGuard);

router.get("/me", me);
router.patch("/profile", validateBody(updateProfileSchema), updateProfile);
router.post("/sessions/revoke-all", revokeOtherSessions);

export default router;
