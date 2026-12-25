import { validateLot } from "./lotDates";
import { resolveTerritoryAssignment, hasTerritoryAssignment } from "./territoryAssignment";
import prisma from "../utils/prisma";
import { AppError } from "../errors";
import {
  CreatePurchaseOrderInput,
  UpdatePurchaseOrderInput,
  ReceiveStockInput,
  CreateWholesalerInput,
  UpdateWholesalerInput,
} from "../validations/purchaseOrderValidation";
import { auditLogService } from "./auditLogService";
import { receiveIndependentBatch } from "./productBatchService";
import { discountedUnitCost } from "./stockValuation";

function formatCurrentDate(d: Date = new Date()): string {
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const day = d.getDate();
  const month = months[d.getMonth()];
  const year = d.getFullYear();
  return `${day} ${month} ${year}`;
}

export const purchaseOrderService = {
  async getAllPurchaseOrders(filters?: {
    search?: string;
    status?: string;
    priority?: string;
    wholesaler?: string;
    page?: string;
    limit?: string;
    sortBy?: string;
    sortOrder?: string;
  }) {

    const where: any = {};

    if (filters?.search && filters.search.trim()) {
      const s = filters.search.trim();
      where.OR = [
        { poNumber: { contains: s, mode: "insensitive" } },
        { wholesalerName: { contains: s, mode: "insensitive" } },
        { wholesalerCode: { contains: s, mode: "insensitive" } },
        { requisitionRef: { contains: s, mode: "insensitive" } },
        { contactPerson: { contains: s, mode: "insensitive" } },
      ];
    }

    if (filters?.status && filters.status !== "all") {
      where.status = { equals: filters.status, mode: "insensitive" };
    }

    if (filters?.priority && filters.priority !== "all") {
      where.priority = { equals: filters.priority, mode: "insensitive" };
    }

    if (filters?.wholesaler && filters.wholesaler !== "all") {
      where.wholesalerName = { contains: filters.wholesaler.trim(), mode: "insensitive" };
    }

    const page = filters?.page ? Math.max(1, parseInt(filters.page, 10) || 1) : 1;
    const fetchAll = !filters?.limit || filters.limit === "all" || filters.limit === "-1";
    const limit = fetchAll ? 0 : Math.max(1, parseInt(filters.limit || "10", 10) || 10);
    const skip = limit > 0 ? (page - 1) * limit : undefined;
    const take = limit > 0 ? limit : undefined;

    const sortFields: Record<string, string> = {
      createdAt: "createdAt",
      poDate: "poDate",
      poNumber: "poNumber",
      status: "status",
      priority: "priority",
      totalAmountBDT: "totalAmountBDT",
    };
    const sortBy = sortFields[filters?.sortBy || ""] || "createdAt";
    const sortOrder = filters?.sortOrder === "asc" ? "asc" : "desc";
    const orderBy: any = { [sortBy]: sortOrder };

    const [total, orders, vouchers] = await Promise.all([
      prisma.purchaseOrder.count({ where }),
      prisma.purchaseOrder.findMany({
        where,
        orderBy,
        ...(skip !== undefined ? { skip } : {}),
        ...(take !== undefined ? { take } : {}),
      }),
      prisma.expenseVoucher.findMany({
        where: { status: "Disbursed" },
        select: { poNumber: true, amount: true },
      }),
    ]);

    const voucherPaid = new Map<string, number>();
    for (const voucher of vouchers) {
      const key = voucher.poNumber?.trim();
      if (!key) continue;
      voucherPaid.set(key, (voucherPaid.get(key) || 0) + (Number(voucher.amount) || 0));
    }

    const mapped = orders.map((order) => {
      const totalAmount = Number(order.totalAmountBDT) || 0;
      const paid = Math.min(totalAmount, (Number(order.paidAmountBDT) || 0) + (voucherPaid.get(order.poNumber) || 0));
      const paymentStatus = paid <= 0.009 ? "UNPAID" : paid + 0.009 >= totalAmount ? "PAID" : "PARTIALLY_PAID";
      return { ...order, paidAmountBDT: paid, paymentStatus };
    });

    return {
      orders: mapped,
      meta: {
        total,
        page,
        limit: limit > 0 ? limit : total,
        totalPages: limit > 0 ? Math.ceil(total / limit) || 1 : 1,
      },
    };
  },

  async getProcurementMetrics() {
    const allOrders = await prisma.purchaseOrder.findMany();

    let totalSpendBDT = 0;
    let pendingApprovalCount = 0;
    let pendingApprovalValueBDT = 0;
    let inTransitCount = 0;
    let inTransitValueBDT = 0;
    let completedCount = 0;
    let completedValueBDT = 0;
    let coldChainPOCount = 0;
    let totalOrderedUnits = 0;
    let totalReceivedUnits = 0;

    for (const po of allOrders) {
      totalSpendBDT += po.totalAmountBDT;
      totalOrderedUnits += po.totalUnits || 0;

      let isColdChain = po.priority.includes("Cold-Chain");
      if (Array.isArray(po.items)) {
        for (const item of po.items) {
          totalReceivedUnits += item.quantityReceived || 0;
          if (item.storageRequirement?.includes("Cold Chain")) {
            isColdChain = true;
          }
        }
      }

      if (isColdChain) {
        coldChainPOCount += 1;
      }

      const st = po.status.toLowerCase();
      if (st === "submitted" || st === "draft") {
        pendingApprovalCount += 1;
        pendingApprovalValueBDT += po.totalAmountBDT;
      } else if (st === "approved" || st === "partially received") {
        inTransitCount += 1;
        inTransitValueBDT += po.totalAmountBDT;
      } else if (st === "received") {
        completedCount += 1;
        completedValueBDT += po.totalAmountBDT;
      }
    }

    const fulfillmentRate =
      totalOrderedUnits > 0 ? Math.round((totalReceivedUnits / totalOrderedUnits) * 100) : 0;

    return {
      totalOrdersCount: allOrders.length,
      totalSpendBDT,
      pendingApprovalCount,
      pendingApprovalValueBDT,
      inTransitCount,
      inTransitValueBDT,
      completedCount,
      completedValueBDT,
      coldChainPOCount,
      fulfillmentRate,
      totalOrderedUnits,
      totalReceivedUnits,
    };
  },

  async getPurchaseOrderById(id: string) {
    const po = await prisma.purchaseOrder.findUnique({
      where: { id },
    });

    if (!po) {
      throw new AppError(`Purchase order with ID '${id}' not found`, 404);
    }

    return po;
  },

  async createPurchaseOrder(data: CreatePurchaseOrderInput) {
    let poNumber = data.poNumber?.trim();
    if (!poNumber) {
      const allPos = await prisma.purchaseOrder.findMany({ select: { poNumber: true } });
      let maxNum = 45;
      for (const p of allPos) {
        const match = p.poNumber?.match(/PO-\d+-(\d+)/);
        if (match) {
          const num = parseInt(match[1], 10);
          if (num > maxNum) maxNum = num;
        }
      }
      poNumber = `PO-${new Date().getFullYear()}-${String(maxNum + 1).padStart(4, "0")}`;
    }

    const formattedItems = (data.items || []).map((item, idx) => {
      const quantityOrdered = Number(item.quantityOrdered) || 1;
      const unitCostBDT = Number(item.unitCostBDT) || 0;
      const totalCostBDT = item.totalCostBDT !== undefined ? Number(item.totalCostBDT) : quantityOrdered * unitCostBDT;

      return {
        no: item.no || idx + 1,
        skuCode: item.skuCode || null,
        drugName: item.drugName.trim(),
        genericName: item.genericName || null,
        packSize: item.packSize || null,
        quantityOrdered,
        quantityReceived: Number(item.quantityReceived) || 0,
        unitCostBDT,
        totalCostBDT,
        storageRequirement: item.storageRequirement || "Controlled Ambient (<25°C)",
      };
    });

    const subtotalBDT = formattedItems.reduce((acc, it) => acc + it.totalCostBDT, 0);
    const totalUnits = formattedItems.reduce((acc, it) => acc + it.quantityOrdered, 0);
    const discountBDT = Number(data.discountBDT) || 0;
    const taxBDT = Number(data.taxBDT) || 0;
    const totalAmountBDT = Math.max(0, subtotalBDT - discountBDT + taxBDT);

    const poDate = data.poDate?.trim() || formatCurrentDate();
    const status = data.status || "Draft";
    const priority = data.priority || "Routine";

    const created = await prisma.purchaseOrder.create({
      data: {
        poNumber,
        poDate,
        expectedDeliveryDate: data.expectedDeliveryDate || null,
        wholesalerName: data.wholesalerName.trim(),
        wholesalerCode: data.wholesalerCode || null,
        contactPerson: data.contactPerson || null,
        phone: data.phone || null,
        email: data.email || null,
        wholesalerAddress: data.wholesalerAddress || null,
        deliveryWarehouse: data.deliveryWarehouse || "Main Distribution Bay - Tejgaon Central",
        paymentTerms: data.paymentTerms || "Net 30 Days",
        items: formattedItems,
        totalUnits,
        subtotalBDT,
        discountBDT,
        taxBDT,
        totalAmountBDT,
        status,
        approvalStage: data.approvalStage || (status === "Approved" ? "Final Approved" : "Procurement Officer Review"),
        priority,
        requisitionRef: data.requisitionRef || null,
        shippingTerms: data.shippingTerms || "FOB Central Depot",
        notes: data.notes || null,
        createdBy: data.createdBy || "Procurement Officer",
        approvedBy: status === "Approved" ? "Procurement Director" : null,
        approvedAt: status === "Approved" ? new Date() : null,
      },
    });

    await auditLogService.recordAuditEvent({
      module: "Procurement & Wholesalers",
      actionType: "PO Created",
      severity: priority.includes("Cold-Chain") || priority.includes("Urgent") ? "Critical" : "Routine",
      entityTarget: `PO # ${created.poNumber} (${created.wholesalerName})`,
      entityType: "PurchaseOrder",
      entityId: created.id,
      changeSummary: `Purchase order ${created.poNumber} created for ${created.wholesalerName}. Total valuation: BDT ${created.totalAmountBDT} across ${created.totalUnits} units. Status: ${created.status}.`,
      newPayload: created,
      reasonForChange: data.notes || "Commercial wholesale replenishment order generated",
      actorName: created.createdBy || "Procurement Officer",
    });

    return created;
  },

  async updatePurchaseOrder(id: string, data: UpdatePurchaseOrderInput) {
    const existing = await this.getPurchaseOrderById(id);

    const updateData: any = {};

    if (data.wholesalerName !== undefined) updateData.wholesalerName = data.wholesalerName.trim();
    if (data.wholesalerCode !== undefined) updateData.wholesalerCode = data.wholesalerCode;
    if (data.contactPerson !== undefined) updateData.contactPerson = data.contactPerson;
    if (data.phone !== undefined) updateData.phone = data.phone;
    if (data.email !== undefined) updateData.email = data.email;
    if (data.wholesalerAddress !== undefined) updateData.wholesalerAddress = data.wholesalerAddress;
    if (data.deliveryWarehouse !== undefined) updateData.deliveryWarehouse = data.deliveryWarehouse;
    if (data.paymentTerms !== undefined) updateData.paymentTerms = data.paymentTerms;
    if (data.expectedDeliveryDate !== undefined) updateData.expectedDeliveryDate = data.expectedDeliveryDate;
    if (data.priority !== undefined) updateData.priority = data.priority;
    if (data.status !== undefined) updateData.status = data.status;
    if (data.approvalStage !== undefined) updateData.approvalStage = data.approvalStage;
    if (data.requisitionRef !== undefined) updateData.requisitionRef = data.requisitionRef;
    if (data.shippingTerms !== undefined) updateData.shippingTerms = data.shippingTerms;
    if (data.notes !== undefined) updateData.notes = data.notes;

    if (data.items !== undefined) {
      const formattedItems = data.items.map((item, idx) => {
        const quantityOrdered = Number(item.quantityOrdered) || 1;
        const unitCostBDT = Number(item.unitCostBDT) || 0;
        const totalCostBDT = item.totalCostBDT !== undefined ? Number(item.totalCostBDT) : quantityOrdered * unitCostBDT;

        return {
          no: item.no || idx + 1,
          skuCode: item.skuCode || null,
          drugName: item.drugName.trim(),
          genericName: item.genericName || null,
          packSize: item.packSize || null,
          quantityOrdered,
          quantityReceived: Number(item.quantityReceived) || 0,
          unitCostBDT,
          totalCostBDT,
          storageRequirement: item.storageRequirement || "Controlled Ambient (<25°C)",
        };
      });

      const subtotalBDT = formattedItems.reduce((acc, it) => acc + it.totalCostBDT, 0);
      const totalUnits = formattedItems.reduce((acc, it) => acc + it.quantityOrdered, 0);
      const discountBDT = data.discountBDT !== undefined ? Number(data.discountBDT) : existing.discountBDT;
      const taxBDT = data.taxBDT !== undefined ? Number(data.taxBDT) : existing.taxBDT;
      const totalAmountBDT = Math.max(0, subtotalBDT - discountBDT + taxBDT);

      updateData.items = formattedItems;
      updateData.subtotalBDT = subtotalBDT;
      updateData.totalUnits = totalUnits;
      updateData.discountBDT = discountBDT;
      updateData.taxBDT = taxBDT;
      updateData.totalAmountBDT = totalAmountBDT;
    } else if (data.discountBDT !== undefined || data.taxBDT !== undefined) {
      const discountBDT = data.discountBDT !== undefined ? Number(data.discountBDT) : existing.discountBDT;
      const taxBDT = data.taxBDT !== undefined ? Number(data.taxBDT) : existing.taxBDT;
      updateData.discountBDT = discountBDT;
      updateData.taxBDT = taxBDT;
      updateData.totalAmountBDT = Math.max(0, existing.subtotalBDT - discountBDT + taxBDT);
    }

    const updated = await prisma.purchaseOrder.update({
      where: { id },
      data: updateData,
    });

    await auditLogService.recordAuditEvent({
      module: "Procurement & Wholesalers",
      actionType: "PO Updated",
      severity: "Routine",
      entityTarget: `PO # ${updated.poNumber} (${updated.wholesalerName})`,
      entityType: "PurchaseOrder",
      entityId: updated.id,
      changeSummary: `Purchase order ${updated.poNumber} details modified. Subtotal: BDT ${updated.subtotalBDT}, Net Total: BDT ${updated.totalAmountBDT}.`,
      priorPayload: existing,
      newPayload: updated,
      reasonForChange: data.notes || "Purchase order amendment",
    });

    return updated;
  },

  async approvePurchaseOrder(id: string, approvedBy?: string, notes?: string) {
    const existing = await this.getPurchaseOrderById(id);

    if (existing.status === "Cancelled") {
      throw new AppError("A cancelled purchase order cannot be authorized", 400);
    }
    if (existing.status === "Received" || existing.status === "Partially Received") {
      throw new AppError("This purchase order is already in receiving and cannot be authorized again", 400);
    }
    if (existing.status === "Approved") {
      throw new AppError("This purchase order is already authorized", 400);
    }

    return this.updateOrderStatus(id, "Approved", "Final Approved", notes, approvedBy);
  },

  async updateOrderStatus(
    id: string,
    status: "Draft" | "Submitted" | "Approved" | "Partially Received" | "Received" | "Cancelled",
    approvalStage?: string,
    notes?: string,
    approvedBy?: string
  ) {
    const existing = await this.getPurchaseOrderById(id);

    const updateData: any = {
      status,
    };

    if (approvalStage) {
      updateData.approvalStage = approvalStage;
    } else {
      if (status === "Approved") updateData.approvalStage = "Final Approved";
      else if (status === "Submitted") updateData.approvalStage = "Procurement Review";
      else if (status === "Received") updateData.approvalStage = "Dock Intake Complete";
    }

    if (status === "Approved") {
      updateData.approvedBy = approvedBy || "Authorized Approver (Lead Pharmacist)";
      updateData.approvedAt = new Date();
    } else if (status === "Received") {
      updateData.receivedAt = new Date();
    }

    if (notes) {
      updateData.notes = existing.notes ? `${existing.notes} | ${notes}` : notes;
    }

    const updated = await prisma.purchaseOrder.update({
      where: { id },
      data: updateData,
    });

    await auditLogService.recordAuditEvent({
      module: "Procurement & Wholesalers",
      actionType: status === "Approved" ? "Multi-tier PO Approved" : `PO Status Changed to ${status}`,
      severity: status === "Approved" || status === "Cancelled" ? "Critical" : "Routine",
      entityTarget: `PO # ${updated.poNumber} (${updated.wholesalerName})`,
      entityType: "PurchaseOrder",
      entityId: updated.id,
      changeSummary: `PO status updated from '${existing.status}' to '${updated.status}'. Approver: ${updated.approvedBy || "System Operator"}. Approval Stage: ${updated.approvalStage}.`,
      priorPayload: existing,
      newPayload: updated,
      reasonForChange: notes || `Administrative status transition to ${status}`,
      signerName: approvedBy || updated.approvedBy || undefined,
      signatureMeaning: status === "Approved" ? "Approval" : "Verification",
    });

    return updated;
  },

  async receiveStock(id: string, input: ReceiveStockInput) {
    const existing = await this.getPurchaseOrderById(id);

    if (existing.status === "Cancelled") {
      throw new AppError("Cannot receive stock for a cancelled purchase order", 400);
    }

    const { updatedPO, allFulfilled, openedBatches, newStatus } = await prisma.$transaction(async (tx) => {
    const updatedItems = [...existing.items];
    const openedBatches: Array<{
      id: string;
      productId: string;
      batchNumber: string;
      created: boolean;
      quantity: number;
      purchasePrice: number;
      expiryDate: string;
    }> = [];

    for (const item of input.receivedItems) {
        validateLot(item.batchNumber, item.mfgDate, item.expiryDate);
      const receiveQty = Number(item.quantityToReceive);
      if (!Number.isFinite(receiveQty) || receiveQty <= 0) {
        throw new AppError(
          `Received quantity must be greater than zero for "${item.drugName}".`,
          400
        );
      }
      const idx = updatedItems.findIndex(
        (it) => (it.skuCode && it.skuCode === item.skuCode) || it.drugName.toLowerCase() === item.drugName.toLowerCase()
      );
      const poLine = idx !== -1 ? updatedItems[idx] : undefined;

      if (idx !== -1) {
        const currentRec = updatedItems[idx].quantityReceived || 0;
        updatedItems[idx].quantityReceived = currentRec + receiveQty;
      }

      if (input.updateInventoryBatches) {
        const rawPurchasePrice =
          Number(item.unitPrice) || Number(poLine?.unitCostBDT) || 0;
        const purchasePrice = discountedUnitCost(
          rawPurchasePrice,
          Number(existing.subtotalBDT) || 0,
          Number(existing.discountBDT) || 0
        );
        if (!Number.isFinite(purchasePrice) || purchasePrice <= 0) {
          throw new AppError(
            `Purchase rate must be greater than zero for received item "${item.drugName}".`,
            400
          );
        }

        const received = await receiveIndependentBatch(tx, {
          brandName: item.drugName,
          genericName: poLine?.genericName || item.drugName,
          skuCode: item.skuCode || poLine?.skuCode,
          packSize: poLine?.packSize,
          category: item.storageCondition?.includes("Cold Chain") ? "Cold Chain Biologics" : undefined,
          batchNumber: item.batchNumber,
            mfgDate: item.mfgDate,
            expiryDate: item.expiryDate,
          quantity: receiveQty,
          purchasePrice,
          warehouseBin: item.warehouseBin || "Dock Bay 01",
          storageCondition: item.storageCondition || poLine?.storageRequirement || "Controlled Ambient (<25°C)",
          purchaseOrderId: existing.id,
          poNumber: existing.poNumber,
        });

        openedBatches.push({
          id: received.productBatch.id,
          productId: received.product.id,
          batchNumber: received.productBatch.batchNumber,
          created: received.created,
          quantity: received.productBatch.quantity,
          purchasePrice: received.productBatch.purchasePrice,
          expiryDate: received.productBatch.expiryDate,
        });
      }
    }

    // Determine new status: fully received or partially received
    const allFulfilled = updatedItems.every(
      (it) => (it.quantityReceived || 0) >= it.quantityOrdered
    );
    const newStatus = allFulfilled ? "Received" : "Partially Received";
    const approvalStage = allFulfilled ? "Dock Intake Complete" : "Partial Intake Verified";

    const updatedPO = await tx.purchaseOrder.update({
      where: { id },
      data: {
        items: updatedItems,
        status: newStatus,
        approvalStage,
        receivedAt: new Date(),
        notes: input.notes
          ? `${existing.notes || ""} [Intake Note: ${input.notes} | Challan: ${input.challanNumber || "N/A"}]`
          : existing.notes,
      },
    });

    return { updatedPO, allFulfilled, openedBatches, newStatus };
    });

    await auditLogService.recordAuditEvent({
      module: "FEFO Warehouse",
      actionType: "Wholesaler Goods Received",
      severity: "Routine",
      entityTarget: `PO # ${existing.poNumber} | Wholesaler: ${existing.wholesalerName}`,
      entityType: "PurchaseOrder",
      entityId: existing.id,
      changeSummary: `Stock intake recorded for PO ${existing.poNumber}. New status: ${newStatus}. Each receipt was stored as its own batch under the master product.`,
      newPayload: {
        poNumber: existing.poNumber,
        receivedItems: input.receivedItems,
        challanNumber: input.challanNumber,
        batches: openedBatches,
      },
      reasonForChange: input.notes || "Dock intake verified and received against purchase order",
      actorName: input.receivedBy || "Receiving Pharmacist",
    });

    return {
      purchaseOrder: updatedPO,
      allFulfilled,
      syncedBatchesCount: openedBatches.length,
      batches: openedBatches,
    };
  },

  async deletePurchaseOrder(id: string) {
    const existing = await this.getPurchaseOrderById(id);
    const alreadyPaid = Number((existing as { paidAmountBDT?: number }).paidAmountBDT) || 0;
    if (alreadyPaid > 0.009) {
      throw new AppError(
        "This purchase order has supplier payments. Reverse those payments before deleting it.",
        400
      );
    }

    const deleted = await prisma.purchaseOrder.delete({
      where: { id },
    });

    await auditLogService.recordAuditEvent({
      module: "Procurement & Wholesalers",
      actionType: "PO Deleted",
      severity: "Critical",
      entityTarget: `PO # ${existing.poNumber} (${existing.wholesalerName})`,
      entityType: "PurchaseOrder",
      entityId: existing.id,
      changeSummary: `Purchase order ${existing.poNumber} (Valuation: BDT ${existing.totalAmountBDT}) deleted from registry.`,
      priorPayload: existing,
      reasonForChange: "Procurement record purged by authorized user",
    });

    return deleted;
  },

  // ─────────────────────────────────────────────
  // Wholesaler Registry CRUD
  // ─────────────────────────────────────────────

  /** Minimal supplier picker payload: id + name only. */
  async getWholesalerOptions() {
    return prisma.wholesaler.findMany({
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    });
  },

  /**
   * Purchase-cost picker for the procurement screen only. Inventory options
   * deliberately omit cost; this projection is gated by the Wholesale Purchase
   * Orders read grant so procurement officers can prefill the PO rate.
   */
  async getInventoryPriceOptions() {
    const rows = await prisma.inventoryBatch.findMany({
      select: {
        id: true,
        skuCode: true,
        brandName: true,
        genericName: true,
        storageCondition: true,
        unitPrice: true,
        purchasePrice: true,
      },
      orderBy: { brandName: "asc" },
      take: 500,
    });
    return rows.map((row) => ({
      id: row.id,
      skuCode: row.skuCode,
      brandName: row.brandName,
      genericName: row.genericName,
      storageCondition: row.storageCondition,
      unitPrice: Number(row.purchasePrice ?? row.unitPrice) || 0,
    }));
  },

  async getAllWholesalers() {
    return prisma.wholesaler.findMany({
      orderBy: { name: "asc" },
    });
  },

  async getWholesalerById(id: string) {
    const wholesaler = await prisma.wholesaler.findUnique({
      where: { id },
    });

    if (!wholesaler) {
      throw new AppError(`Wholesaler with ID '${id}' not found`, 404);
    }

    return wholesaler;
  },

  async createWholesaler(data: CreateWholesalerInput) {
    let wholesalerCode = data.wholesalerCode?.trim();
    if (!wholesalerCode) {
      const count = await prisma.wholesaler.count();
      const initials = data.name.substring(0, 3).toUpperCase();
      wholesalerCode = `WHL-${initials}-${String(count + 1).padStart(2, "0")}`;
    }

    const assignment = await resolveTerritoryAssignment(data, { required: true });
    const wholesaler = await prisma.wholesaler.create({
      data: {
        wholesalerCode,
        name: data.name.trim(),
        contactPerson: data.contactPerson.trim(),
        phone: data.phone.trim(),
        email: data.email?.trim() || null,
        drugLicenseNo: data.drugLicenseNo.trim(),
        tradeLicense: data.tradeLicense?.trim() || null,
        address: data.address.trim(),
        ...assignment,
        paymentTerms: data.paymentTerms || "Net 30 Days",
        rating: Number(data.rating) || 5.0,
        status: data.status || "Active",
        leadTimeDays: Number(data.leadTimeDays) || 3,
        suppliedCategories: data.suppliedCategories || [],
      },
    });

    await auditLogService.recordAuditEvent({
      module: "Procurement & Wholesalers",
      actionType: "Wholesaler Registered",
      severity: "Routine",
      entityTarget: `${wholesaler.name} (${wholesaler.wholesalerCode})`,
      entityType: "Wholesaler",
      entityId: wholesaler.id,
      changeSummary: `New pharmaceutical distributor '${wholesaler.name}' licensed and added to approved vendor registry.`,
      newPayload: wholesaler,
      reasonForChange: "Wholesaler onboarding",
    });

    return wholesaler;
  },

  async updateWholesaler(id: string, data: UpdateWholesalerInput) {
    const existing = await this.getWholesalerById(id);

    const updateData: any = {};
    if (data.name !== undefined) updateData.name = data.name.trim();
    if (data.wholesalerCode !== undefined) updateData.wholesalerCode = data.wholesalerCode.trim();
    if (data.contactPerson !== undefined) updateData.contactPerson = data.contactPerson.trim();
    if (data.phone !== undefined) updateData.phone = data.phone.trim();
    if (data.email !== undefined) updateData.email = data.email?.trim() || null;
    if (data.drugLicenseNo !== undefined) updateData.drugLicenseNo = data.drugLicenseNo.trim();
    if (data.tradeLicense !== undefined) updateData.tradeLicense = data.tradeLicense?.trim() || null;
    if (data.address !== undefined) updateData.address = data.address.trim();
    if (hasTerritoryAssignment(data)) Object.assign(updateData, await resolveTerritoryAssignment(data, { required: true, currentId: existing.territoryId }));
    if (data.paymentTerms !== undefined) updateData.paymentTerms = data.paymentTerms;
    if (data.rating !== undefined) updateData.rating = Number(data.rating);
    if (data.status !== undefined) updateData.status = data.status;
    if (data.leadTimeDays !== undefined) updateData.leadTimeDays = Number(data.leadTimeDays);
    if (data.suppliedCategories !== undefined) updateData.suppliedCategories = data.suppliedCategories;

    const updated = await prisma.wholesaler.update({
      where: { id },
      data: updateData,
    });

    await auditLogService.recordAuditEvent({
      module: "Procurement & Wholesalers",
      actionType: "Wholesaler Updated",
      severity: "Routine",
      entityTarget: `${updated.name} (${updated.wholesalerCode})`,
      entityType: "Wholesaler",
      entityId: updated.id,
      changeSummary: `Wholesaler '${updated.name}' profile modified. Status: ${updated.status}.`,
      priorPayload: existing,
      newPayload: updated,
      reasonForChange: "Vendor compliance updates",
    });

    return updated;
  },

  async deleteWholesaler(id: string) {
    const existing = await this.getWholesalerById(id);

    const activeOrders = await prisma.purchaseOrder.count({
      where: {
        wholesalerName: existing.name,
        status: { in: ["Submitted", "Approved", "Partially Received"] },
      },
    });

    if (activeOrders > 0) {
      throw new AppError(
        `Cannot delete wholesaler '${existing.name}' because they have ${activeOrders} active purchase order(s) pending fulfillment`,
        400
      );
    }

    const deleted = await prisma.wholesaler.delete({
      where: { id },
    });

    await auditLogService.recordAuditEvent({
      module: "Procurement & Wholesalers",
      actionType: "Wholesaler Deleted",
      severity: "Critical",
      entityTarget: `${existing.name} (${existing.wholesalerCode})`,
      entityType: "Wholesaler",
      entityId: existing.id,
      changeSummary: `Wholesaler '${existing.name}' removed from approved vendor registry.`,
      priorPayload: existing,
      reasonForChange: "Vendor deregistered",
    });

    return deleted;
  },
};
