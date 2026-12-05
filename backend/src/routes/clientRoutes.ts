import { Router } from "express";
import {
  getAllClients,
  getClientById,
  createClient,
  updateClient,
  deleteClient,
  bulkImportClients,
} from "../controllers/clientController";
import { validateBody, validateParams, validateQuery } from "../utils/validate";
import {
  createClientSchema,
  updateClientSchema,
  clientIdParamSchema,
  bulkImportClientSchema,
  getClientsQuerySchema,
} from "../validations/clientValidation";
import { requireAuth } from "../middlewares/requireAuth";

const router = Router();

router.get("/", requireAuth(), validateQuery(getClientsQuerySchema), getAllClients);
router.post("/bulk-import", requireAuth(), validateBody(bulkImportClientSchema), bulkImportClients);
router.get("/:id", requireAuth(), validateParams(clientIdParamSchema), getClientById);
router.post("/", requireAuth(), validateBody(createClientSchema), createClient);
router.put("/:id", requireAuth(), validateParams(clientIdParamSchema), validateBody(updateClientSchema), updateClient);
router.delete("/:id", requireAuth(), validateParams(clientIdParamSchema), deleteClient);

export default router;
