import type { Prisma, StockAdjustment } from "@prisma/client";
import prisma from "../utils/prisma";
import { AppError } from "../errors";
import { mirrorBatchQuantity } from "./productBatchService";
import { CreateStockAdjustmentInput, UpdateStockAdjustmentInput } from "../validations/stockAdjustmentValidation";
import { auditLogService } from "./auditLogService";

function formatCurrentDate(): string {
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const d = new Date();
  const day = d.getDate();
  const month = months[d.getMonth()];
  const year = d.getFullYear();
  return `${day} ${month} ${year}`;
}

const POSTED = "Approved & Adjusted";

async function editable(tx: Prisma.TransactionClient, id: string) {
  const row = await tx.stockAdjustment.findUnique({ where: { id } });
  if (!row) throw new AppError("Stock adjustment not found", 404);
  if (row.approvalStatus === POSTED) {
    throw new AppError("Posted adjustments are final. Record a separate correcting movement.", 409);
  }
  return row;
}

async function postStock(tx: Prisma.TransactionClient, row: StockAdjustment) {
  if (row.approvalStatus !== POSTED) return;
  const batch = await tx.inventoryBatch.findUnique({ where: { batchNumber: row.batchNumber } });
  if (!batch || batch.skuCode !== row.skuCode) {
    throw new AppError("Select the exact batch number and matching SKU.", 409);
  }
  if (!Number.isSafeInteger(row.quantity) || !row.quantity || batch.availableUnits + row.quantity < 0) {
    throw new AppError("Enter a nonzero whole quantity within the available stock.", 400);
  }
  const updated = await tx.inventoryBatch.update({
    where: { id: batch.id }, data: { availableUnits: { increment: row.quantity } },
  });
  await mirrorBatchQuantity(tx, updated.id, updated.availableUnits);
}

export const stockAdjustmentService = {
  async getAllAdjustments(filters?: {
    search?: string;
    searchTerm?: string;
    type?: string;
    status?: string;
    page?: number | string;
    limit?: number | string;
    sortBy?: string;
    sortOrder?: string;
  }) {
    const where: any = {};

    const searchValue = (filters?.search || filters?.searchTerm || "").trim();
    if (searchValue) {
      const s = searchValue;
      where.OR = [
        { adjustmentRef: { contains: s, mode: "insensitive" } },
        { skuCode: { contains: s, mode: "insensitive" } },
        { formulationName: { contains: s, mode: "insensitive" } },
        { batchNumber: { contains: s, mode: "insensitive" } },
        { reasonCode: { contains: s, mode: "insensitive" } },
        { authorizedBy: { contains: s, mode: "insensitive" } },
      ];
    }

    if (filters?.type && filters.type !== "all") {
      where.type = { equals: filters.type, mode: "insensitive" };
    }

    if (filters?.status && filters.status !== "all") {
      where.approvalStatus = { equals: filters.status, mode: "insensitive" };
    }

    const page = Math.max(1, parseInt(String(filters?.page || "1"), 10) || 1);
    const rawLimit = filters?.limit;
    // Backward compatibility: missing limit, "all" or "-1" returns every row.
    const limit =
      rawLimit === undefined || rawLimit === "all" || rawLimit === "-1"
        ? 0
        : Math.max(0, parseInt(String(rawLimit), 10) || 0);
    const allowedSortFields = [
      "createdAt",
      "updatedAt",
      "adjustmentRef",
      "formulationName",
      "batchNumber",
      "type",
      "quantity",
      "unitCostBDT",
      "totalImpactBDT",
      "approvalStatus",
    ];
    const sortBy = allowedSortFields.includes(filters?.sortBy || "")
      ? (filters?.sortBy as string)
      : "createdAt";
    const sortOrder = filters?.sortOrder === "asc" ? "asc" : "desc";

    const [total, adjustments] = await Promise.all([
      prisma.stockAdjustment.count({ where }),
      prisma.stockAdjustment.findMany({
        where,
        orderBy: { [sortBy]: sortOrder },
        ...(limit > 0 ? { skip: (page - 1) * limit, take: limit } : {}),
      }),
    ]);

    return {
      rows: adjustments,
      meta: {
        total,
        page,
        limit: limit > 0 ? limit : total,
        totalPage: limit > 0 ? Math.ceil(total / limit) || 1 : 1,
      },
    };
  },

  async getSummaryMetrics() {
    const adjustments = await prisma.stockAdjustment.findMany();

    const totalRecords = adjustments.length;
    let netImpactBDT = 0;
    let writeOffCount = 0;
    let writeOffValue = 0;
    let quarantineCount = 0;
    let quarantineValue = 0;
    let approvedCount = 0;
    let pendingCount = 0;
    let rejectedCount = 0;

    for (const adj of adjustments) {
      netImpactBDT += adj.totalImpactBDT;

      const typeLower = adj.type.toLowerCase();
      const locLower = adj.warehouseLocation.toLowerCase();

      if (typeLower.includes("write-off") || typeLower.includes("write off")) {
        writeOffCount += 1;
        writeOffValue += Math.abs(adj.totalImpactBDT);
      }

      if (typeLower.includes("quarantine") || locLower.includes("quarantine") || locLower.includes("q-01")) {
        quarantineCount += 1;
        quarantineValue += Math.abs(adj.totalImpactBDT);
      }

      if (adj.approvalStatus === "Approved & Adjusted") {
        approvedCount += 1;
      } else if (adj.approvalStatus === "Pending Review") {
        pendingCount += 1;
      } else if (adj.approvalStatus === "Rejected") {
        rejectedCount += 1;
      }
    }

    const auditComplianceRate = totalRecords > 0 ? Math.round((approvedCount / totalRecords) * 100) : 100;

    return {
      totalRecords,
      netImpactBDT,
      writeOffCount,
      writeOffValue,
      quarantineCount,
      quarantineValue,
      approvedCount,
      pendingCount,
      rejectedCount,
      auditComplianceRate,
    };
  },

  async getAdjustmentById(id: string) {
    const adj = await prisma.stockAdjustment.findUnique({
      where: { id },
    });

    if (!adj) {
      throw new AppError(`Stock adjustment with ID '${id}' not found`, 404);
    }

    return adj;
  },

  async createAdjustment(data: CreateStockAdjustmentInput) {
    let adjustmentRef = data.adjustmentRef?.trim();
    if (!adjustmentRef) {
      const allAdjs = await prisma.stockAdjustment.findMany({ select: { adjustmentRef: true } });
      let maxNum = 85;
      for (const a of allAdjs) {
        const match = a.adjustmentRef?.match(/ADJ-\d+-(\d+)/);
        if (match) {
          const num = parseInt(match[1], 10);
          if (num > maxNum) maxNum = num;
        }
      }
      adjustmentRef = `ADJ-${new Date().getFullYear()}-${String(maxNum + 1).padStart(3, "0")}`;
    }
    const date = data.date?.trim() || formatCurrentDate();
    const quantity = Number(data.quantity);
    const unitCostBDT = Number(data.unitCostBDT);
    const totalImpactBDT = data.totalImpactBDT !== undefined ? Number(data.totalImpactBDT) : quantity * unitCostBDT;
    const authorizedBy = data.authorizedBy?.trim() || "Toshin Bin Azad (Super Admin)";
    const approvalStatus = data.approvalStatus || "Approved & Adjusted";

    const adjustment = await prisma.$transaction(async tx => {
      const row = await tx.stockAdjustment.create({
        data: {
          adjustmentRef,
          date,
          skuCode: data.skuCode.trim(),
          formulationName: data.formulationName.trim(),
          batchNumber: data.batchNumber.trim(),
          warehouseLocation: data.warehouseLocation.trim(),
          type: data.type.trim(),
          quantity,
          unitCostBDT,
          totalImpactBDT,
          reasonCode: data.reasonCode.trim(),
          authorizedBy,
          approvalStatus,
        },
      });
      await postStock(tx, row);
      return row;
    });

    await auditLogService.recordAuditEvent({
      module: "FEFO Warehouse",
      actionType: adjustment.type.includes("Quarantine")
        ? "Batch Quarantined"
        : adjustment.type.includes("Write-off")
        ? "Stock Write-off"
        : "Stock Adjusted",
      severity:
        adjustment.type.includes("Quarantine") || adjustment.type.includes("Write-off")
          ? "Critical"
          : "Routine",
      entityTarget: `SKU: ${adjustment.skuCode} | Batch # ${adjustment.batchNumber}`,
      entityType: "StockAdjustment",
      entityId: adjustment.id,
      changeSummary: `Stock adjustment ${adjustment.adjustmentRef} (${adjustment.type}) recorded for ${adjustment.quantity} units (${adjustment.formulationName}). Total financial impact: BDT ${adjustment.totalImpactBDT}.`,
      newPayload: adjustment,
      reasonForChange: adjustment.reasonCode,
      actorName: adjustment.authorizedBy,
    });

    return adjustment;
  },

  async updateAdjustment(id: string, data: UpdateStockAdjustmentInput) {
    const { existing, updated } = await prisma.$transaction(async tx => {
      const existing = await editable(tx, id);
      const updateData: Prisma.StockAdjustmentUpdateInput = {};
      if (data.adjustmentRef !== undefined) updateData.adjustmentRef = data.adjustmentRef.trim();
      if (data.date !== undefined) updateData.date = data.date.trim();
      if (data.skuCode !== undefined) updateData.skuCode = data.skuCode.trim();
      if (data.formulationName !== undefined) updateData.formulationName = data.formulationName.trim();
      if (data.batchNumber !== undefined) updateData.batchNumber = data.batchNumber.trim();
      if (data.warehouseLocation !== undefined) updateData.warehouseLocation = data.warehouseLocation.trim();
      if (data.type !== undefined) updateData.type = data.type.trim();
      if (data.reasonCode !== undefined) updateData.reasonCode = data.reasonCode.trim();
      if (data.authorizedBy !== undefined) updateData.authorizedBy = data.authorizedBy.trim();

      const quantity = data.quantity !== undefined ? Number(data.quantity) : existing.quantity;
      const unitCostBDT = data.unitCostBDT !== undefined ? Number(data.unitCostBDT) : existing.unitCostBDT;
      if (data.quantity !== undefined) updateData.quantity = quantity;
      if (data.unitCostBDT !== undefined) updateData.unitCostBDT = unitCostBDT;
      updateData.totalImpactBDT = data.totalImpactBDT !== undefined ? Number(data.totalImpactBDT) : quantity * unitCostBDT;

      if (data.approvalStatus !== undefined) updateData.approvalStatus = data.approvalStatus;
      const updated = await tx.stockAdjustment.update({ where: { id }, data: updateData });
      await postStock(tx, updated);
      return { existing, updated };
    });

    await auditLogService.recordAuditEvent({
      module: "FEFO Warehouse",
      actionType: "Stock Adjustment Modified",
      severity: "Security Warning",
      entityTarget: `Adjustment # ${updated.adjustmentRef} (${updated.formulationName})`,
      entityType: "StockAdjustment",
      entityId: id,
      changeSummary: `Stock adjustment ${updated.adjustmentRef} was updated in warehouse registry.`,
      priorPayload: existing,
      newPayload: updated,
      reasonForChange: data.reasonCode || existing.reasonCode,
      actorName: updated.authorizedBy,
    });

    return updated;
  },

  async updateStatus(id: string, approvalStatus: "Approved & Adjusted" | "Pending Review" | "Rejected") {
    const { existing, updated } = await prisma.$transaction(async tx => {
      const existing = await editable(tx, id);
      const updated = await tx.stockAdjustment.update({ where: { id }, data: { approvalStatus } });
      await postStock(tx, updated);
      return { existing, updated };
    });

    await auditLogService.recordAuditEvent({
      module: "FEFO Warehouse",
      actionType: "Stock Adjustment Signoff",
      severity: approvalStatus === "Approved & Adjusted" ? "Statutory Notice" : "Security Warning",
      entityTarget: `Adjustment # ${existing.adjustmentRef} (${existing.formulationName})`,
      entityType: "StockAdjustment",
      entityId: id,
      changeSummary: `Stock adjustment ${existing.adjustmentRef} status modified from '${existing.approvalStatus}' to '${approvalStatus}'.`,
      priorPayload: { approvalStatus: existing.approvalStatus },
      newPayload: { approvalStatus },
      reasonForChange: "GMP warehouse regulatory authorization workflow.",
    });

    return updated;
  },

  async deleteAdjustment(id: string) {
    const deleted = await prisma.$transaction(async tx => {
      await editable(tx, id);
      return tx.stockAdjustment.delete({ where: { id } });
    });
    const existing = deleted;

    await auditLogService.recordAuditEvent({
      module: "FEFO Warehouse",
      actionType: "Stock Adjustment Revoked",
      severity: "Critical",
      entityTarget: `Adjustment # ${existing.adjustmentRef} (${existing.formulationName})`,
      entityType: "StockAdjustment",
      entityId: id,
      changeSummary: `Stock adjustment ${existing.adjustmentRef} was deleted from ledger.`,
      priorPayload: existing,
      reasonForChange: "Administrative statutory rollback.",
    });

    return deleted;
  },

};
