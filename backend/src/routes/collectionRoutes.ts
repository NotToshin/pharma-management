import { Router } from "express";
import {
  getAllCollections,
  getCollectionMetrics,
  getCollectionById,
  getCollectionInvoice,
  updateCollection,
  settleCollections,
} from "../controllers/collectionController";
import { validate, validateBody, validateParams, validateQuery } from "../utils/validate";
import {
  settleBulkCollectionSchema,
  collectionIdParamSchema,
  updateCollectionSchema,
  queryCollectionSchema,
} from "../validations/collectionValidation";
import { requireAuth, requirePermission } from "../middlewares/requireAuth";

const router = Router();
router.use(requireAuth());

router.get("/metrics", requirePermission("Delivery Cash Collections", "read"), getCollectionMetrics);
router.get("/", requirePermission("Delivery Cash Collections", "read"), validateQuery(queryCollectionSchema), getAllCollections);
router.get("/:id/invoice", requirePermission("Delivery Cash Collections", "read"), validateParams(collectionIdParamSchema), getCollectionInvoice);
router.get("/:id", requirePermission("Delivery Cash Collections", "read"), validateParams(collectionIdParamSchema), getCollectionById);
router.put("/:id", requirePermission("Delivery Cash Collections", "edit"), validate(updateCollectionSchema), updateCollection);
router.post("/settle", requirePermission("Delivery Cash Collections", "specialGranted"), validateBody(settleBulkCollectionSchema), settleCollections);

export default router;
