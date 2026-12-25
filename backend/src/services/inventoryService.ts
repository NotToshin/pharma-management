import { validateLot } from "./lotDates";
import prisma from "../utils/prisma";
import { AppError } from "../errors";
import { auditLogService } from "./auditLogService";
import { ensureMasterProduct, mirrorBatchQuantity } from "./productBatchService";
import { discountedPricesForBatches, discountedUnitCost, roundMoney } from "./stockValuation";
import {
  CreateInventoryBatchInput,
  UpdateInventoryBatchInput,
} from "../validations/inventoryValidation";

export interface FEFOMetadata {
  daysToExpiry: number;
  fefoStatus: "Expired" | "Near Expiry" | "Priority Out" | "Healthy";
  isQuarantined: boolean;
  isExpired: boolean;
  totalValuation: number;
}

export function calculateFefoMeta(expiryDateStr: string, warehouseBin = ""): FEFOMetadata {
  const parsedTime = Date.parse(expiryDateStr);
  const targetDate = isNaN(parsedTime) ? new Date(2027, 11, 31).getTime() : parsedTime;
  const now = Date.now();
  const diffTime = targetDate - now;
  const daysToExpiry = Math.ceil(diffTime / (1000 * 60 * 60 * 24));

  const isQuarantined =
    warehouseBin.toLowerCase().includes("quarantine") ||
    warehouseBin.toUpperCase().includes("[QUARANTINE]") ||
    warehouseBin.toUpperCase().startsWith("Q-");

  let fefoStatus: "Expired" | "Near Expiry" | "Priority Out" | "Healthy" = "Healthy";
  if (daysToExpiry <= 0) {
    fefoStatus = "Expired";
  } else if (daysToExpiry <= 60) {
    fefoStatus = "Near Expiry";
  } else if (daysToExpiry <= 180) {
    fefoStatus = "Priority Out";
  }

  return {
    daysToExpiry,
    fefoStatus,
    isQuarantined,
    isExpired: daysToExpiry <= 0,
    totalValuation: 0,
  };
}

function formatCurrentDate(): string {
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const d = new Date();
  const day = d.getDate();
  const month = months[d.getMonth()];
  const year = d.getFullYear();
  return `${day} ${month} ${year}`;
}

const LEGACY_SORT_MAP: Record<string, { field: string; dir: 1 | -1 }> = {
  fefo_asc: { field: "daysToExpiry", dir: 1 },
  fefo_desc: { field: "daysToExpiry", dir: -1 },
  days_asc: { field: "daysToExpiry", dir: 1 },
  days_desc: { field: "daysToExpiry", dir: -1 },
  units_desc: { field: "availableUnits", dir: -1 },
  units_asc: { field: "availableUnits", dir: 1 },
  valuation_desc: { field: "totalValuation", dir: -1 },
  val_desc: { field: "totalValuation", dir: -1 },
  brand_asc: { field: "brandName", dir: 1 },
};

export const inventoryService = {
  /**
   * Batch picker payload for order and adjustment forms. Includes the batch
   * purchase price because those forms prefill the line rate/cost from it. The
   * route's any-of guard limits callers to the modules that legitimately use
   * this picker; valuation and margin totals are still not returned.
   */
  async getBatchOptions(query: { search?: string; searchTerm?: string; limit?: string } = {}) {
    const search = (query.search || query.searchTerm || "").trim();
    const where = search
      ? {
          OR: [
            { brandName: { contains: search, mode: "insensitive" as const } },
            { genericName: { contains: search, mode: "insensitive" as const } },
            { skuCode: { contains: search, mode: "insensitive" as const } },
            { batchNumber: { contains: search, mode: "insensitive" as const } },
          ],
        }
      : {};

    const parsedLimit = Number(query.limit);
    const take =
      Number.isFinite(parsedLimit) && parsedLimit > 0
        ? Math.min(parsedLimit, 500)
        : 500;

    const rows = await prisma.inventoryBatch.findMany({
      where,
      select: {
        id: true,
        brandName: true,
        genericName: true,
        skuCode: true,
        batchNumber: true,
        availableUnits: true,
        unitPrice: true,
        expiryDate: true,
        warehouseBin: true,
        storageCondition: true,
      },
      orderBy: { expiryDate: "asc" },
      take,
    });

    const priceById = await discountedPricesForBatches(rows);

    return rows.map((row) => ({
      id: row.id,
      brandName: row.brandName,
      genericName: row.genericName,
      skuCode: row.skuCode,
      batchNumber: row.batchNumber,
      availableUnits: row.availableUnits,
      unitPrice: priceById.get(row.id) ?? (Number(row.unitPrice) || 0),
      expiryDate: row.expiryDate,
      warehouseBin: row.warehouseBin,
      storageCondition: row.storageCondition,
    }));
  },

  async getAllBatches(query?: {
    search?: string;
    searchTerm?: string;
    category?: string;
    fefoStatus?: string;
    storageCondition?: string;
    sort?: string;
    sortBy?: string;
    sortOrder?: string;
    page?: number | string;
    limit?: number | string;
  }) {
    const batches = await prisma.inventoryBatch.findMany({
      orderBy: { expiryDate: "asc" },
    });
    const priceById = await discountedPricesForBatches(batches);

    const enriched = batches.map((b) => {
      const meta = calculateFefoMeta(b.expiryDate, b.warehouseBin);
      const units = Number(b.availableUnits) || 0;
      const price = priceById.get(b.id) ?? (Number(b.unitPrice) || 0);
      return {
        ...b,
        availableUnits: units,
        unitPrice: price,
        purchasePrice: Number(b.purchasePrice ?? b.unitPrice) || 0,
        daysToExpiry: meta.daysToExpiry,
        fefoStatus: meta.fefoStatus,
        isQuarantined: meta.isQuarantined,
        isExpired: meta.isExpired,
        totalValuation: Math.round(units * price * 100) / 100,
      };
    });

    // Apply filtering
    let filtered = enriched;

    const searchValue = (query?.search || query?.searchTerm || "").trim();
    if (searchValue) {
      const q = searchValue.toLowerCase();
      filtered = filtered.filter(
        (b) =>
          b.brandName.toLowerCase().includes(q) ||
          b.genericName.toLowerCase().includes(q) ||
          b.batchNumber.toLowerCase().includes(q) ||
          b.skuCode.toLowerCase().includes(q) ||
          b.warehouseBin.toLowerCase().includes(q) ||
          b.category.toLowerCase().includes(q)
      );
    }

    if (query?.category && query.category !== "all") {
      filtered = filtered.filter(
        (b) => b.category.toLowerCase() === query.category!.toLowerCase()
      );
    }

    if (query?.storageCondition && query.storageCondition !== "all") {
      filtered = filtered.filter(
        (b) => b.storageCondition.toLowerCase() === query.storageCondition!.toLowerCase()
      );
    }

    if (query?.fefoStatus && query.fefoStatus !== "all") {
      const fs = query.fefoStatus.toLowerCase();
      if (fs === "quarantined") {
        filtered = filtered.filter((b) => b.isQuarantined);
      } else {
        filtered = filtered.filter((b) => b.fefoStatus.toLowerCase() === fs);
      }
    }

    // Apply sorting. Allowlisted sortBy/sortOrder wins, then the legacy `sort` key,
    // then the default FEFO order (earliest expiry first).
    const allowedSortFields = ["daysToExpiry", "availableUnits", "totalValuation", "brandName"];
    let sortField = "daysToExpiry";
    let sortDir: 1 | -1 = 1;
    if (query?.sortBy && allowedSortFields.includes(query.sortBy)) {
      sortField = query.sortBy;
      sortDir = query.sortOrder === "desc" ? -1 : 1;
    } else if (query?.sort && LEGACY_SORT_MAP[query.sort]) {
      const mapped = LEGACY_SORT_MAP[query.sort];
      sortField = mapped.field;
      sortDir = mapped.dir;
    }
    filtered.sort((a, b) => {
      const av = a[sortField as keyof typeof a];
      const bv = b[sortField as keyof typeof b];
      if (typeof av === "string" || typeof bv === "string") {
        return String(av).localeCompare(String(bv)) * sortDir;
      }
      return (Number(av) - Number(bv)) * sortDir;
    });

    // Apply pagination. Missing limit, "all" or "-1" returns every filtered row.
    const page = Math.max(1, parseInt(String(query?.page || "1"), 10) || 1);
    const rawLimit = query?.limit;
    const limit =
      rawLimit === undefined || rawLimit === "all" || rawLimit === "-1"
        ? 0
        : Math.max(0, parseInt(String(rawLimit), 10) || 0);

    const total = filtered.length;
    const rows =
      limit > 0
        ? filtered.slice((page - 1) * limit, (page - 1) * limit + limit)
        : filtered;

    return {
      rows,
      meta: {
        total,
        page,
        limit: limit > 0 ? limit : total,
        totalPage: limit > 0 ? Math.ceil(total / limit) || 1 : 1,
      },
    };
  },

  async getBatchById(id: string) {
    const batch = await prisma.inventoryBatch.findUnique({
      where: { id },
    });
    if (!batch) {
      throw new AppError("Batch record not found", 404);
    }

    const meta = calculateFefoMeta(batch.expiryDate, batch.warehouseBin);
    const units = Number(batch.availableUnits) || 0;
    const priceById = await discountedPricesForBatches([batch]);
    const price = priceById.get(batch.id) ?? (Number(batch.unitPrice) || 0);

    return {
      ...batch,
      availableUnits: units,
      unitPrice: price,
      purchasePrice: Number(batch.purchasePrice ?? batch.unitPrice) || 0,
      daysToExpiry: meta.daysToExpiry,
      fefoStatus: meta.fefoStatus,
      isQuarantined: meta.isQuarantined,
      isExpired: meta.isExpired,
      totalValuation: Math.round(units * price * 100) / 100,
    };
  },

  async getInventoryStats() {
    const batches = await prisma.inventoryBatch.findMany();
    const priceById = await discountedPricesForBatches(batches);

    let grossValuation = 0;
    let totalStockUnits = 0;
    let coldChainBatches = 0;
    let coldChainUnits = 0;
    let ambientUnits = 0;
    let priorityOutCount = 0;
    let nearExpiryCount = 0;
    let expiredCount = 0;
    let quarantinedCount = 0;
    let healthyCount = 0;

    const categoryStats: Record<string, { count: number; units: number; valuation: number }> = {};

    for (const b of batches) {
      const meta = calculateFefoMeta(b.expiryDate, b.warehouseBin);
      const units = Number(b.availableUnits) || 0;
      const price = priceById.get(b.id) ?? (Number(b.unitPrice) || 0);
      const batchVal = units * price;

      grossValuation += batchVal;
      totalStockUnits += units;

      if (b.storageCondition.includes("Cold")) {
        coldChainBatches++;
        coldChainUnits += units;
      } else {
        ambientUnits += units;
      }

      if (meta.isQuarantined) {
        quarantinedCount++;
      } else if (meta.fefoStatus === "Expired") {
        expiredCount++;
      } else if (meta.fefoStatus === "Near Expiry") {
        nearExpiryCount++;
        priorityOutCount++;
      } else if (meta.fefoStatus === "Priority Out") {
        priorityOutCount++;
      } else {
        healthyCount++;
      }

      const cat = b.category || "General";
      if (!categoryStats[cat]) {
        categoryStats[cat] = { count: 0, units: 0, valuation: 0 };
      }
      categoryStats[cat].count++;
      categoryStats[cat].units += units;
      categoryStats[cat].valuation += batchVal;
    }

    return {
      grossValuation: Math.round(grossValuation * 100) / 100,
      totalStockUnits,
      activeBatchCount: batches.length,
      coldChainBatches,
      coldChainUnits,
      ambientUnits,
      priorityOutCount,
      nearExpiryCount,
      expiredCount,
      quarantinedCount,
      healthyCount,
      categoryStats,
    };
  },

  async createBatch(
    data: CreateInventoryBatchInput,
    actorContext?: { name?: string; email?: string; role?: string }
  ) {
    validateLot(data.batchNumber, data.mfgDate, data.expiryDate);

    const batchCode = data.batchNumber.trim();
    const existing = await prisma.inventoryBatch.findFirst({
      where: { batchNumber: batchCode },
    });
    if (existing) {
      throw new AppError(
        `Batch number '${batchCode}' already exists in the ledger. Each production batch code must be unique.`,
        400
      );
    }

    const availableUnits = Math.max(0, parseInt(String(data.availableUnits), 10) || 0);
    const unitPrice = Math.max(0, Number(data.unitPrice) || 0);
    const purchasePrice = Math.max(0, Number(data.purchasePrice) || 0);

    const created = await prisma.$transaction(async (tx) => {
      const product = await ensureMasterProduct(tx, {
        brandName: data.brandName,
        genericName: data.genericName,
        skuCode: data.skuCode,
        category: data.category,
        storageCondition: data.storageCondition,
      });

      const lot = await tx.inventoryBatch.create({
        data: {
          productId: product.id,
          skuCode: product.skuCode,
          brandName: product.brandName,
          genericName: product.genericName,
          category: data.category.trim() || product.category,
          batchNumber: batchCode,
          mfgDate: data.mfgDate.trim(),
          expiryDate: data.expiryDate.trim(),
          availableUnits,
          unitPrice,
          purchasePrice,
          warehouseBin: data.warehouseBin.trim(),
          storageCondition: data.storageCondition || product.storageCondition,
        },
      });

      await tx.productBatch.create({
        data: {
          productId: product.id,
          batchNumber: batchCode,
          purchasePrice,
          mfgDate: data.mfgDate.trim(),
          expiryDate: data.expiryDate.trim(),
          quantity: availableUnits,
          warehouseBin: data.warehouseBin.trim(),
          storageCondition: data.storageCondition || product.storageCondition,
          inventoryBatchId: lot.id,
        },
      });

      return lot;
    });

    // 21 CFR Part 11 Audit Trail
    await auditLogService.recordAuditEvent({
      actorName: actorContext?.name || "Warehouse Lead",
      actorEmail: actorContext?.email || "warehouse@akpharma.com",
      actorRole: actorContext?.role || "Warehouse Officer",
      module: "FEFO Stock Control",
      actionType: "Batch Inward Received",
      severity: "Routine",
      entityTarget: `SKU: ${created.skuCode} | Batch # ${created.batchNumber} (${created.brandName})`,
      entityType: "InventoryBatch",
      entityId: created.id,
      changeSummary: `Received inward consignment of ${created.availableUnits} units at ৳${created.unitPrice}/unit. Stored in ${created.warehouseBin} (${created.storageCondition}).`,
      newPayload: created,
      reasonForChange: "Consignment receipt and initial FEFO ledger registration.",
    });

    const meta = calculateFefoMeta(created.expiryDate, created.warehouseBin);
    return {
      ...created,
      daysToExpiry: meta.daysToExpiry,
      fefoStatus: meta.fefoStatus,
      isQuarantined: meta.isQuarantined,
      isExpired: meta.isExpired,
      totalValuation: Math.round(created.availableUnits * created.unitPrice * 100) / 100,
    };
  },

  async updateBatch(
    id: string,
    data: UpdateInventoryBatchInput,
    actorContext?: { name?: string; email?: string; role?: string }
  ) {
    const existing = await prisma.inventoryBatch.findUnique({ where: { id } });
    if (!existing) {
      throw new AppError("Inventory batch record not found", 404);
    }

    const effectiveMfg = data.mfgDate?.trim() || existing.mfgDate;
    const effectiveExp = data.expiryDate?.trim() || existing.expiryDate;

    if (data.mfgDate || data.expiryDate) {
      const mfgTime = Date.parse(effectiveMfg);
      const expTime = Date.parse(effectiveExp);
      if (isNaN(mfgTime) || isNaN(expTime) || expTime <= mfgTime) {
        throw new AppError("Expiry date must be strictly after manufacturing date", 400);
      }
    }

    if (data.batchNumber && data.batchNumber.trim() !== existing.batchNumber) {
      const duplicate = await prisma.inventoryBatch.findFirst({
        where: {
          batchNumber: data.batchNumber.trim(),
          id: { not: id },
        },
      });
      if (duplicate) {
        throw new AppError(
          `Batch number '${data.batchNumber.trim()}' is already in use by another batch.`,
          400
        );
      }
    }

    if (data.warehouseBin !== undefined &&
        calculateFefoMeta(existing.expiryDate, existing.warehouseBin.trim()).isQuarantined &&
        !calculateFefoMeta(effectiveExp, data.warehouseBin.trim()).isQuarantined) {
      throw new AppError("Use the release action before moving a quarantined batch to active stock.", 409);
    }
    const updatePayload: Record<string, any> = {};
    if (data.brandName !== undefined) updatePayload.brandName = data.brandName.trim();
    if (data.genericName !== undefined) updatePayload.genericName = data.genericName.trim();
    if (data.category !== undefined) updatePayload.category = data.category.trim();
    if (data.batchNumber !== undefined) updatePayload.batchNumber = data.batchNumber.trim();
    if (data.mfgDate !== undefined) updatePayload.mfgDate = data.mfgDate.trim();
    if (data.expiryDate !== undefined) updatePayload.expiryDate = data.expiryDate.trim();
    if (data.warehouseBin !== undefined) updatePayload.warehouseBin = data.warehouseBin.trim();
    if (data.storageCondition !== undefined) updatePayload.storageCondition = data.storageCondition;
    if (data.skuCode !== undefined && data.skuCode.trim()) updatePayload.skuCode = data.skuCode.trim();

    if (data.availableUnits !== undefined) {
      updatePayload.availableUnits = Math.max(0, parseInt(String(data.availableUnits), 10) || 0);
    }
    if (data.unitPrice !== undefined) {
      updatePayload.unitPrice = Math.max(0, Number(data.unitPrice) || 0);
    }
    if (data.purchasePrice !== undefined) {
      updatePayload.purchasePrice = Math.max(0, Number(data.purchasePrice) || 0);
    }

    const updated = await prisma.$transaction(async (tx) => {
      const inventoryBatch = await tx.inventoryBatch.update({
        where: { id },
        data: updatePayload,
      });

      if (data.purchasePrice !== undefined) {
        const linkedBatch = await tx.productBatch.findFirst({
          where: {
            OR: [
              { inventoryBatchId: id },
              ...(existing.productId
                ? [{ productId: existing.productId, batchNumber: existing.batchNumber }]
                : []),
            ],
          },
          select: { id: true },
        });
        if (linkedBatch) {
          await tx.productBatch.update({
            where: { id: linkedBatch.id },
            data: { purchasePrice: updatePayload.purchasePrice },
          });
        }
      }

      return inventoryBatch;
    });

    // 21 CFR Part 11 Audit Trail
    await auditLogService.recordAuditEvent({
      actorName: actorContext?.name || "Warehouse Lead",
      actorEmail: actorContext?.email || "warehouse@akpharma.com",
      actorRole: actorContext?.role || "Warehouse Officer",
      module: "FEFO Stock Control",
      actionType: "Batch Record Updated",
      severity: "Routine",
      entityTarget: `SKU: ${updated.skuCode} | Batch # ${updated.batchNumber}`,
      entityType: "InventoryBatch",
      entityId: updated.id,
      changeSummary: `Batch details modified for ${updated.brandName}. Stock: ${updated.availableUnits} units, Bin: ${updated.warehouseBin}.`,
      priorPayload: existing,
      newPayload: updated,
      reasonForChange: "Warehouse ledger maintenance and metadata rectification.",
    });

    const meta = calculateFefoMeta(updated.expiryDate, updated.warehouseBin);
    return {
      ...updated,
      purchasePrice: Number(updated.purchasePrice ?? updated.unitPrice) || 0,
      daysToExpiry: meta.daysToExpiry,
      fefoStatus: meta.fefoStatus,
      isQuarantined: meta.isQuarantined,
      isExpired: meta.isExpired,
      totalValuation: Math.round(updated.availableUnits * updated.unitPrice * 100) / 100,
    };
  },

  async adjustStock(
    id: string,
    type: "IN" | "OUT" | "DAMAGE",
    quantity: number,
    reason?: string,
    authorizedBy?: string,
    actorContext?: { name?: string; email?: string; role?: string }
  ) {
    const batch = await prisma.inventoryBatch.findUnique({ where: { id } });
    if (!batch) {
      throw new AppError("Inventory batch record not found", 404);
    }

    const priorStock = batch.availableUnits;
    const priceById = await discountedPricesForBatches([batch]);
    const unitCost = priceById.get(batch.id) ?? (Number(batch.unitPrice) || 0);
    let newStock = priorStock;
    let adjustmentImpact = 0;
    let adjustmentTypeLabel = "Audit Count Discrepancy";

    if (type === "IN") {
      newStock = priorStock + quantity;
      adjustmentImpact = quantity * unitCost;
      adjustmentTypeLabel = "Restock Inward Correction";
    } else if (type === "OUT") {
      if (quantity > priorStock) {
        throw new AppError(
          `Cannot deduct ${quantity} units. Only ${priorStock} units are available in this batch.`,
          400
        );
      }
      newStock = priorStock - quantity;
      adjustmentImpact = -(quantity * unitCost);
      adjustmentTypeLabel = "Audit Count Discrepancy";
    } else if (type === "DAMAGE") {
      if (quantity > priorStock) {
        throw new AppError(
          `Cannot write off ${quantity} units. Only ${priorStock} units are available in this batch.`,
          400
        );
      }
      newStock = priorStock - quantity;
      adjustmentImpact = -(quantity * unitCost);
      adjustmentTypeLabel = "Write-off (Damaged/Broken)";
    }

    const updated = await prisma.inventoryBatch.update({
      where: { id },
      data: { availableUnits: newStock },
    });
    await mirrorBatchQuantity(prisma, updated.id, updated.availableUnits);

    // Create a synchronized StockAdjustment log in database
    const year = new Date().getFullYear();
    const allRefs = await prisma.stockAdjustment.findMany({ select: { adjustmentRef: true } });
    let maxNum = 80;
    for (const r of allRefs) {
      const match = r.adjustmentRef?.match(/ADJ-\d+-(\d+)/);
      if (match) {
        const num = parseInt(match[1], 10);
        if (num > maxNum) maxNum = num;
      }
    }
    const adjustmentRef = `ADJ-${year}-${String(maxNum + 1).padStart(3, "0")}`;

    await prisma.stockAdjustment.create({
      data: {
        adjustmentRef,
        date: formatCurrentDate(),
        skuCode: batch.skuCode,
        formulationName: batch.brandName,
        batchNumber: batch.batchNumber,
        warehouseLocation: batch.warehouseBin,
        type: adjustmentTypeLabel,
        quantity: type === "IN" ? quantity : -quantity,
        unitCostBDT: unitCost,
        totalImpactBDT: adjustmentImpact,
        reasonCode: reason || `Manual stock adjustment (${type}) applied from Active Inventory Ledger.`,
        authorizedBy: authorizedBy || actorContext?.name || "Warehouse Lead",
        approvalStatus: "Approved & Adjusted",
      },
    }).catch((err) => {
      console.warn("Could not write stock adjustment entry:", err);
    });

    // 21 CFR Part 11 Audit Trail
    await auditLogService.recordAuditEvent({
      actorName: actorContext?.name || authorizedBy || "Warehouse Lead",
      actorEmail: actorContext?.email || "warehouse@akpharma.com",
      actorRole: actorContext?.role || "Inventory Control Specialist",
      module: "FEFO Stock Control",
      actionType: type === "DAMAGE" ? "Stock Write-off" : "Stock Quantity Adjusted",
      severity: type === "DAMAGE" ? "Critical" : "Routine",
      entityTarget: `SKU: ${batch.skuCode} | Batch # ${batch.batchNumber} (${batch.brandName})`,
      entityType: "InventoryBatch",
      entityId: batch.id,
      changeSummary: `Stock quantity adjusted from ${priorStock} to ${newStock} units (${type}: ${quantity} units). Ref: ${adjustmentRef}.`,
      priorPayload: { availableUnits: priorStock },
      newPayload: { availableUnits: newStock, type, quantity, reason },
      reasonForChange: reason || "Physical count reconciliation and ledger synchronization.",
    });

    const meta = calculateFefoMeta(updated.expiryDate, updated.warehouseBin);
    return {
      ...updated,
      daysToExpiry: meta.daysToExpiry,
      fefoStatus: meta.fefoStatus,
      isQuarantined: meta.isQuarantined,
      isExpired: meta.isExpired,
      unitPrice: unitCost,
      totalValuation: Math.round(updated.availableUnits * unitCost * 100) / 100,
    };
  },

  async quarantineBatch(
    id: string,
    action: "QUARANTINE" | "RELEASE",
    reason: string,
    targetBin?: string,
    authorizedBy?: string,
    actorContext?: { name?: string; email?: string; role?: string }
  ) {
    const batch = await prisma.inventoryBatch.findUnique({ where: { id } });
    if (!batch) {
      throw new AppError("Inventory batch record not found", 404);
    }

    const priorBin = batch.warehouseBin;
    const isCurrentlyQuarantined = calculateFefoMeta(batch.expiryDate, priorBin.trim()).isQuarantined;

    let newBin = targetBin?.trim() || "";

    if (action === "QUARANTINE") {
      if (isCurrentlyQuarantined) {
        throw new AppError("This batch is already flagged in quarantine status.", 400);
      }
      newBin = newBin || "Quarantine Bay Q-01";
      if (!calculateFefoMeta(batch.expiryDate, newBin).isQuarantined) {
        newBin = "[QUARANTINE] " + newBin;
      }

      const updated = await prisma.inventoryBatch.update({
        where: { id },
        data: { warehouseBin: newBin },
      });

      // Record a StockAdjustment for Quarantine Transfer
      const year = new Date().getFullYear();
      const allRefs = await prisma.stockAdjustment.findMany({ select: { adjustmentRef: true } });
      let maxNum = 80;
      for (const r of allRefs) {
        const match = r.adjustmentRef?.match(/ADJ-\d+-(\d+)/);
        if (match) {
          const num = parseInt(match[1], 10);
          if (num > maxNum) maxNum = num;
        }
      }
      const adjustmentRef = `ADJ-${year}-${String(maxNum + 1).padStart(3, "0")}`;

      await prisma.stockAdjustment.create({
        data: {
          adjustmentRef,
          date: formatCurrentDate(),
          skuCode: batch.skuCode,
          formulationName: batch.brandName,
          batchNumber: batch.batchNumber,
          warehouseLocation: newBin,
          type: "Quarantine Transfer",
          quantity: -batch.availableUnits,
          unitCostBDT: batch.unitPrice,
          totalImpactBDT: -(batch.availableUnits * batch.unitPrice),
          reasonCode: `Quarantine Hold: ${reason}`,
          authorizedBy: authorizedBy || actorContext?.name || "Quality Assurance Lead",
          approvalStatus: "Approved & Adjusted",
        },
      }).catch((err) => {
        console.warn("Could not write quarantine stock adjustment entry:", err);
      });

      // 21 CFR Part 11 Audit Trail
      await auditLogService.recordAuditEvent({
        actorName: actorContext?.name || authorizedBy || "QA Compliance Lead",
        actorEmail: actorContext?.email || "qa@akpharma.com",
        actorRole: actorContext?.role || "Quality Assurance Lead",
        module: "FEFO Stock Control",
        actionType: "Batch Quarantined",
        severity: "Critical",
        entityTarget: `SKU: ${batch.skuCode} | Batch # ${batch.batchNumber} (${batch.brandName})`,
        entityType: "InventoryBatch",
        entityId: batch.id,
        changeSummary: `Batch transferred to ${newBin}. Immediate dispatch hold applied for ${batch.availableUnits} units.`,
        priorPayload: { warehouseBin: priorBin },
        newPayload: { warehouseBin: newBin, reason },
        reasonForChange: `Quarantine Hold Initiated: ${reason}`,
      });

      const meta = calculateFefoMeta(updated.expiryDate, updated.warehouseBin);
      return {
        ...updated,
        daysToExpiry: meta.daysToExpiry,
        fefoStatus: meta.fefoStatus,
        isQuarantined: true,
        isExpired: meta.isExpired,
        totalValuation: Math.round(updated.availableUnits * updated.unitPrice * 100) / 100,
      };
    } else {
      // RELEASE
      if (!isCurrentlyQuarantined) {
        throw new AppError("This batch is not currently in quarantine status.", 400);
      }
      newBin = newBin || "Bay 01 - Shelf A";
      if (calculateFefoMeta(batch.expiryDate, newBin).isQuarantined) {
        throw new AppError("Select a non-quarantine bin for release.", 400);
      }

      const updated = await prisma.inventoryBatch.update({
        where: { id },
        data: { warehouseBin: newBin },
      });

      // 21 CFR Part 11 Audit Trail
      await auditLogService.recordAuditEvent({
        actorName: actorContext?.name || authorizedBy || "QA Compliance Lead",
        actorEmail: actorContext?.email || "qa@akpharma.com",
        actorRole: actorContext?.role || "Quality Assurance Lead",
        module: "FEFO Stock Control",
        actionType: "Batch Released from Quarantine",
        severity: "Routine",
        entityTarget: `SKU: ${batch.skuCode} | Batch # ${batch.batchNumber} (${batch.brandName})`,
        entityType: "InventoryBatch",
        entityId: batch.id,
        changeSummary: `Batch released from quarantine and restored to pick bay: ${newBin}.`,
        priorPayload: { warehouseBin: priorBin },
        newPayload: { warehouseBin: newBin, reason },
        reasonForChange: `Quarantine Release Authorization: ${reason}`,
      });

      const meta = calculateFefoMeta(updated.expiryDate, updated.warehouseBin);
      return {
        ...updated,
        daysToExpiry: meta.daysToExpiry,
        fefoStatus: meta.fefoStatus,
        isQuarantined: false,
        isExpired: meta.isExpired,
        totalValuation: Math.round(updated.availableUnits * updated.unitPrice * 100) / 100,
      };
    }
  },

  async deleteBatch(
    id: string,
    actorContext?: { name?: string; email?: string; role?: string }
  ) {
    const existing = await prisma.inventoryBatch.findUnique({ where: { id } });
    if (!existing) {
      throw new AppError("Inventory batch record not found", 404);
    }

    await prisma.productBatch.deleteMany({ where: { inventoryBatchId: existing.id } });
    const deleted = await prisma.inventoryBatch.delete({
      where: { id },
    });

    // 21 CFR Part 11 Audit Trail
    await auditLogService.recordAuditEvent({
      actorName: actorContext?.name || "Warehouse Lead",
      actorEmail: actorContext?.email || "warehouse@akpharma.com",
      actorRole: actorContext?.role || "Warehouse Director",
      module: "FEFO Stock Control",
      actionType: "Batch Record Deleted",
      severity: "Critical",
      entityTarget: `SKU: ${existing.skuCode} | Batch # ${existing.batchNumber} (${existing.brandName})`,
      entityType: "InventoryBatch",
      entityId: existing.id,
      changeSummary: `Permanent deletion of batch record ${existing.batchNumber} with ${existing.availableUnits} units valuation ৳${(existing.availableUnits * existing.unitPrice).toFixed(2)}.`,
      priorPayload: existing,
      reasonForChange: "Administrative batch purge / statutory ledger decommission.",
    });

    return deleted;
  },

  async findBatchesByMedicineName(medicineName: string) {
    return prisma.inventoryBatch.findMany({
      where: {
        OR: [
          { brandName: { equals: medicineName, mode: "insensitive" as const } },
          { brandName: { contains: medicineName, mode: "insensitive" as const } },
        ],
        availableUnits: { gt: 0 },
      },
      orderBy: { expiryDate: "asc" },
    });
  },

  async deductStock(batchId: string, deductUnits: number) {
    const batch = await prisma.inventoryBatch.findUnique({ where: { id: batchId } });
    if (!batch) throw new AppError("Batch not found", 404);

    const remainingUnits = batch.availableUnits - deductUnits;
    if (remainingUnits < 0) throw new AppError("Insufficient stock in batch", 400);

    const updated = await prisma.inventoryBatch.update({
      where: { id: batchId },
      data: { availableUnits: remainingUnits },
    });
    await mirrorBatchQuantity(prisma, updated.id, updated.availableUnits);
    return updated;
  },

  async getMedicineMovements(query: { brandName: string; genericName?: string; skuCode?: string }) {
    const brand = query.brandName.trim().toLowerCase();
    const generic = (query.genericName || "").trim().toLowerCase();
    const sku = (query.skuCode || "").trim().toLowerCase();

    const matchesMedicine = (name?: string | null, code?: string | null) => {
      const label = (name || "").trim().toLowerCase();
      const itemCode = (code || "").trim().toLowerCase();
      if (sku && itemCode && itemCode === sku) return true;
      if (brand && label === brand) return true;
      if (generic && label === generic) return true;
      return false;
    };

    const [purchaseOrders, salesOrders, adjustments, batches] = await Promise.all([
      prisma.purchaseOrder.findMany({
        where: { status: { not: "Cancelled" } },
        orderBy: { createdAt: "desc" },
      }),
      prisma.order.findMany({
        where: { status: { not: "Cancelled" } },
        orderBy: { createdAt: "desc" },
      }),
      prisma.stockAdjustment.findMany({ orderBy: { createdAt: "desc" } }),
      prisma.inventoryBatch.findMany(),
    ]);

    type Movement = {
      id: string;
      direction: "IN" | "OUT";
      kind: string;
      date: string;
      createdAt: string;
      reference: string;
      party: string;
      quantity: number;
      unitPrice: number;
      value: number;
      detail: string;
    };

    const movements: Movement[] = [];

    for (const order of purchaseOrders) {
      for (const item of order.items) {
        const received = Number(item.quantityReceived) || 0;
        if (received <= 0 || !matchesMedicine(item.drugName, item.skuCode)) continue;
        const unitPrice = discountedUnitCost(
          Number(item.unitCostBDT) || 0,
          Number(order.subtotalBDT) || 0,
          Number(order.discountBDT) || 0
        );
        movements.push({
          id: `po-${order.id}-${item.no}`,
          direction: "IN",
          kind: "Purchase receipt",
          date: order.poDate,
          createdAt: order.createdAt.toISOString(),
          reference: order.poNumber,
          party: order.wholesalerName,
          quantity: received,
          unitPrice,
          value: roundMoney(received * unitPrice),
          detail: order.discountBDT > 0 ? "Purchase discount deducted from unit cost" : "Received against purchase order",
        });
      }
    }

    for (const order of salesOrders) {
      for (const item of order.itemsDetail || []) {
        if (!matchesMedicine(item.description)) continue;
        const quantity = Number(item.quantity) || 0;
        if (quantity <= 0) continue;
        const unitPrice = roundMoney(Number(item.unitCost) || 0);
        movements.push({
          id: `so-${order.id}-${item.no}`,
          direction: "OUT",
          kind: "Sale",
          date: order.orderDate,
          createdAt: order.createdAt.toISOString(),
          reference: order.invoiceNumber || order.orderNumber,
          party: order.pharmacyName,
          quantity,
          unitPrice,
          value: roundMoney(Number(item.total) || quantity * unitPrice),
          detail: `${order.orderNumber}${order.challanNumber ? ` · Challan ${order.challanNumber}` : ""}`,
        });
      }
    }

    for (const adjustment of adjustments) {
      if (!matchesMedicine(adjustment.formulationName, adjustment.skuCode)) continue;
      const quantity = Number(adjustment.quantity) || 0;
      if (quantity === 0) continue;
      const direction: "IN" | "OUT" = quantity > 0 ? "IN" : "OUT";
      const boxes = Math.abs(quantity);
      const unitPrice = roundMoney(Number(adjustment.unitCostBDT) || 0);
      movements.push({
        id: `adj-${adjustment.id}`,
        direction,
        kind: adjustment.type || "Stock adjustment",
        date: adjustment.date,
        createdAt: adjustment.createdAt.toISOString(),
        reference: adjustment.adjustmentRef,
        party: adjustment.warehouseLocation,
        quantity: boxes,
        unitPrice,
        value: roundMoney(Math.abs(Number(adjustment.totalImpactBDT) || boxes * unitPrice)),
        detail: adjustment.reasonCode || adjustment.batchNumber,
      });
    }

    movements.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));

    const onHandBatches = batches.filter((batch) => matchesMedicine(batch.brandName, batch.skuCode) || matchesMedicine(batch.genericName));
    const priceById = await discountedPricesForBatches(onHandBatches);
    const onHandUnits = onHandBatches.reduce((sum, batch) => sum + (Number(batch.availableUnits) || 0), 0);
    const onHandValue = roundMoney(
      onHandBatches.reduce((sum, batch) => {
        const price = priceById.get(batch.id) ?? (Number(batch.unitPrice) || 0);
        return sum + (Number(batch.availableUnits) || 0) * price;
      }, 0)
    );

    const sum = (direction: "IN" | "OUT", field: "quantity" | "value") =>
      roundMoney(movements.filter((row) => row.direction === direction).reduce((total, row) => total + row[field], 0));

    return {
      medicine: query.brandName.trim(),
      summary: {
        inQuantity: sum("IN", "quantity"),
        inValue: sum("IN", "value"),
        outQuantity: sum("OUT", "quantity"),
        outValue: sum("OUT", "value"),
        onHandUnits,
        onHandValue,
      },
      movements,
    };
  },
};
