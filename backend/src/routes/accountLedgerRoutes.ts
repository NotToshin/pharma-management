import { Router } from "express";
import {
  createAccount,
  createTransaction,
  deleteAccount,
  deleteTransaction,
  getAccountDetails,
  getAccountOptions,
  getAccounts,
  getLedgerMetrics,
  getTransactions,
  reconcileTransaction,
  updateAccount,
  updateTransaction,
} from "../controllers/accountLedgerController";
import { authGuard, requirePermission } from "../middlewares/authGuard";
import { validateBody, validateParams, validateQuery } from "../utils/validate";
import {
  accountIdParamSchema,
  createAccountSchema,
  createTransactionSchema,
  queryTransactionSchema,
  reconcileTransactionSchema,
  transactionIdParamSchema,
  updateAccountSchema,
  updateTransactionSchema,
} from "../validations/accountLedgerValidation";

const router = Router();

const MODULE = "Bank Accounts Ledger";

router.use(authGuard);

// Minimal account picker payload for collections/salary/supplier forms.
// The Payments settle flow uses its administrator-only account picker.
router.get(
  "/accounts/options",
  requirePermission(
    [
      "Bank Accounts Ledger",
      "Delivery Cash Collections",
      "Salary",
      "Wholesale Purchase Orders",
      "Supplier Payments",
      "Treasury Overview",
      "Profit & Loss",
    ],
    "read"
  ),
  getAccountOptions
);
// Full account records (balances, numbers) need the Bank Accounts Ledger grant.
router.get("/accounts", requirePermission(MODULE, "read"), getAccounts);
router.get("/metrics", requirePermission(MODULE, "read"), getLedgerMetrics);
router.get(
  "/accounts/:id",
  requirePermission(MODULE, "read"),
  validateParams(accountIdParamSchema),
  getAccountDetails
);
router.post(
  "/accounts",
  requirePermission(MODULE, "create"),
  validateBody(createAccountSchema),
  createAccount
);
router.put(
  "/accounts/:id",
  requirePermission(MODULE, "edit"),
  validateParams(updateAccountSchema),
  validateBody(updateAccountSchema),
  updateAccount
);
router.delete(
  "/accounts/:id",
  requirePermission(MODULE, "delete"),
  validateParams(accountIdParamSchema),
  deleteAccount
);

// Journal Transactions & Transfers
router.get(
  "/transactions",
  requirePermission(MODULE, "read"),
  validateQuery(queryTransactionSchema),
  getTransactions
);
router.post(
  "/transactions",
  requirePermission(MODULE, "create"),
  validateBody(createTransactionSchema),
  createTransaction
);
router.put(
  "/transactions/:id",
  requirePermission(MODULE, "edit"),
  validateParams(transactionIdParamSchema),
  validateBody(updateTransactionSchema),
  updateTransaction
);
router.patch(
  "/transactions/:id/reconcile",
  requirePermission(MODULE, "edit"),
  validateParams(transactionIdParamSchema),
  validateBody(reconcileTransactionSchema),
  reconcileTransaction
);
router.delete(
  "/transactions/:id",
  requirePermission(MODULE, "delete"),
  validateParams(transactionIdParamSchema),
  deleteTransaction
);

export default router;
