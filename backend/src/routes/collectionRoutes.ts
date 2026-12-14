import { Router } from "express";
import {
  getAllCollections,
  getCollectionById,
  getCollectionInvoice,
  getCollectionMetrics,
  settleCollections,
  updateCollection,
} from "../controllers/collectionController";
import { authGuard, requirePermission } from "../middlewares/authGuard";
import { validate, validateBody, validateParams, validateQuery } from "../utils/validate";
import {
  collectionIdParamSchema,
  queryCollectionSchema,
  settleBulkCollectionSchema,
  updateCollectionSchema,
} from "../validations/collectionValidation";

const router = Router();

const MODULE = "Delivery Cash Collections";

router.use(authGuard);

router.get("/metrics", requirePermission(MODULE, "read"), getCollectionMetrics);
router.get(
  "/",
  requirePermission(MODULE, "read"),
  validateQuery(queryCollectionSchema),
  getAllCollections
);
router.get(
  "/:id/invoice",
  requirePermission(MODULE, "read"),
  validateParams(collectionIdParamSchema),
  getCollectionInvoice
);
router.get(
  "/:id",
  requirePermission(MODULE, "read"),
  validateParams(collectionIdParamSchema),
  getCollectionById
);
router.put(
  "/:id",
  requirePermission(MODULE, "edit"),
  validate(updateCollectionSchema),
  updateCollection
);
router.post(
  "/settle",
  requirePermission(MODULE, "specialGranted"),
  validateBody(settleBulkCollectionSchema),
  settleCollections
);

export default router;
