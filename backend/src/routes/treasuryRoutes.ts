import { Router } from "express";
import { getAllTreasuryDeposits, postTreasuryDeposit } from "../controllers/treasuryController";
import { authGuard, requirePermission } from "../middlewares/authGuard";
import { validateBody } from "../utils/validate";
import { createTreasuryDepositSchema } from "../validations/treasuryValidation";

const router = Router();

// Treasury deposits move cash between drawers and banks, so they follow the
// Bank Accounts Ledger grants.
const MODULE = "Bank Accounts Ledger";

router.use(authGuard);

router.get("/deposits", requirePermission(MODULE, "read"), getAllTreasuryDeposits);
router.get("/", requirePermission(MODULE, "read"), getAllTreasuryDeposits);
router.post(
  "/deposit",
  requirePermission(MODULE, "create"),
  validateBody(createTreasuryDepositSchema),
  postTreasuryDeposit
);

export default router;
