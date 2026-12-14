import { Router } from "express";
import {
  bulkImportClients,
  createClient,
  deleteClient,
  getAllClients,
  getClientById,
  getClientOptions,
  getClientStats,
  updateClient,
} from "../controllers/clientController";
import { authGuard, requirePermission } from "../middlewares/authGuard";
import { validateBody, validateParams, validateQuery } from "../utils/validate";
import {
  bulkImportClientSchema,
  clientIdParamSchema,
  createClientSchema,
  getClientsQuerySchema,
  updateClientSchema,
} from "../validations/clientValidation";

const router = Router();

const MODULE = "Pharmacy Clients";

router.use(authGuard);

// Minimal picker payload (name, phone, territory, MIO, status) for order and
// collection forms. No credit limits, balances or licence data.
// Minimal picker payload (MIO scope preserved); any-of the modules whose
// forms legitimately select a pharmacy. Empty-matrix roles receive 403.
router.get(
  "/options",
  requirePermission(
    [
      "Sales Orders",
      "Delivery Cash Collections",
      "Payments",
      "Supplier Payments",
      "Treasury Overview",
    ],
    "read"
  ),
  getClientOptions
);
// KPI aggregates (same MIO scope); no full client rows are downloaded.
router.get("/stats", requirePermission(MODULE, "read"), getClientStats);
// Full client records require the Pharmacy Clients grant; MIO scope applies.
router.get(
  "/",
  requirePermission(MODULE, "read"),
  validateQuery(getClientsQuerySchema),
  getAllClients
);
router.post(
  "/bulk-import",
  requirePermission(MODULE, "create"),
  validateBody(bulkImportClientSchema),
  bulkImportClients
);
router.get(
  "/:id",
  requirePermission(MODULE, "read"),
  validateParams(clientIdParamSchema),
  getClientById
);
router.post(
  "/",
  requirePermission(MODULE, "create"),
  validateBody(createClientSchema),
  createClient
);
router.put(
  "/:id",
  requirePermission(MODULE, "edit"),
  validateParams(clientIdParamSchema),
  validateBody(updateClientSchema),
  updateClient
);
router.delete(
  "/:id",
  requirePermission(MODULE, "delete"),
  validateParams(clientIdParamSchema),
  deleteClient
);

export default router;
