import { once, type RetryKey } from "./mutationReceipt";
import { resolveTerritoryAssignment, hasTerritoryAssignment } from "./territoryAssignment";
import prisma from "../utils/prisma";
import { AppError } from "../errors";
import { reconcileLots } from "./orderLots";
import { auditLogService } from "./auditLogService";
import { loadOrderAttributionForTerritory, loadOrderAttributionSources, resolveOrderMio } from "./orderAttributionService";
import {
  DataScope,
  UNRESTRICTED_SCOPE,
  ownerWhere,
  assertOwnsRow,
} from "./dataScopeService";
import type { UpdateOrderInput, UpdateOrderInvoiceInput } from "../validations/orderValidation";
import { createInvoiceCollection, syncInvoiceCollection, invoiceReceiptNumber } from "./invoiceCollection";

const ORDER_TRANSACTION_OPTIONS = { maxWait: 10_000, timeout: 15_000 };

const generateUniqueOrderNumber = async (tx: any): Promise<string> => {
  const count = await tx.order.count();
  let candidate = `SO-2026-${String(count + 1).padStart(4, "0")}`;
  let exists = await tx.order.findUnique({ where: { orderNumber: candidate } });
  while (exists) {
    candidate = `SO-2026-${Math.floor(1000 + Math.random() * 9000)}`;
    exists = await tx.order.findUnique({ where: { orderNumber: candidate } });
  }
  return candidate;
};

const generateChallanNumber = () => `DC-2026-${Math.floor(1000 + Math.random() * 9000)}`;

const formatDate = (date?: string) => {
  if (!date) return new Date().toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
  return date;
};

const remainingOrderDue = (order: { orderValue?: number | null; paidAmount?: number | null }) => {
  const total = Number(order.orderValue) || 0;
  const paid = Number(order.paidAmount) || 0;
  return Math.max(0, Math.round((total - paid) * 100) / 100);
};

interface LineItem {
  no?: number;
  description: string;
  quantity: number;
  unitCost?: number;
  total?: number;
}

export const orderService = {
  async getAllOrders(query?: {
    page?: number | string;
    limit?: number | string;
    sortBy?: string;
    sortOrder?: string;
    search?: string;
    searchTerm?: string;
    status?: string;
    territory?: string;
  }, scope: DataScope = UNRESTRICTED_SCOPE) {
    const where: any = {};

    const searchValue = (query?.search || query?.searchTerm || "").trim();
    if (searchValue) {
      where.OR = [
        { orderNumber: { contains: searchValue, mode: "insensitive" } },
        { pharmacyName: { contains: searchValue, mode: "insensitive" } },
        { itemsSummary: { contains: searchValue, mode: "insensitive" } },
        { assignedMio: { contains: searchValue, mode: "insensitive" } },
        { invoiceNumber: { contains: searchValue, mode: "insensitive" } },
        { territory: { contains: searchValue, mode: "insensitive" } },
      ];
    }

    if (query?.status && query.status !== "all") {
      where.status = { equals: query.status, mode: "insensitive" };
    }

    if (query?.territory && query.territory !== "all") {
      where.territory = { equals: query.territory, mode: "insensitive" };
    }

    // MIO operators only ever see their own booked orders.
    Object.assign(where, ownerWhere(scope, "assignedMio"));

    const page = Math.max(1, parseInt(String(query?.page || "1"), 10) || 1);
    const rawLimit = query?.limit;
    // Backward compatibility: missing limit, "all" or "-1" returns every row.
    const limit =
      rawLimit === undefined || rawLimit === "all" || rawLimit === "-1"
        ? 0
        : Math.max(0, parseInt(String(rawLimit), 10) || 0);
    const allowedSortFields = [
      "createdAt",
      "updatedAt",
      "orderNumber",
      "pharmacyName",
      "orderValue",
      "status",
    ];
    const sortBy = allowedSortFields.includes(query?.sortBy || "")
      ? (query?.sortBy as string)
      : "createdAt";
    const sortOrder = query?.sortOrder === "asc" ? "asc" : "desc";

    const [total, orders, collections, attribution] = await Promise.all([
      prisma.order.count({ where }),
      prisma.order.findMany({
        where,
        orderBy: { [sortBy]: sortOrder },
        ...(limit > 0 ? { skip: (page - 1) * limit, take: limit } : {}),
      }),
      prisma.deliveryCollection.findMany({
        where: {
          status: { not: "Bounced / Rejected" },
          receiptNo: { not: { startsWith: "AKP-INV-" } },
        },
        select: { orderId: true, invoiceNo: true, amountCollected: true },
      }),
      loadOrderAttributionSources(),
    ]);

    const collectedByOrderId = new Map<string, number>();
    const collectedByInvoice = new Map<string, number>();

    for (const collection of collections) {
      const amt = Number(collection.amountCollected) || 0;
      if (collection.orderId) {
        collectedByOrderId.set(
          collection.orderId,
          (collectedByOrderId.get(collection.orderId) || 0) + amt
        );
      }
      if (collection.invoiceNo) {
        const inv = collection.invoiceNo.trim().toLowerCase();
        collectedByInvoice.set(inv, (collectedByInvoice.get(inv) || 0) + amt);
      }
    }

    const rows = orders.map((order) => {
      const total = Number(order.orderValue) || 0;
      const byOrderId = collectedByOrderId.get(order.id) || 0;
      const byInv =
        (order.invoiceNumber ? collectedByInvoice.get(order.invoiceNumber.trim().toLowerCase()) : 0) ||
        (order.orderNumber ? collectedByInvoice.get(order.orderNumber.trim().toLowerCase()) : 0) ||
        0;
      const collectionPaid = byOrderId > 0 ? byOrderId : byInv;

      const directPaid = Number(order.paidAmount) || 0;
      const paid = Math.min(total, Math.max(directPaid, collectionPaid));
      const paymentStatus = paid <= 0.009 ? "UNPAID" : paid + 0.009 >= total ? "PAID" : "PARTIALLY_PAID";
      return { ...order, assignedMio: resolveOrderMio(order, attribution) || "Unassigned", paidAmount: paid, paymentStatus };
    });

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

  async getOrderStats(scope: DataScope = UNRESTRICTED_SCOPE) {
    const [orders, attribution] = await Promise.all([
      prisma.order.findMany({
        where: ownerWhere(scope, "assignedMio"),
        select: {
          pharmacyName: true,
          territoryId: true,
          territory: true,
          assignedMio: true,
          orderValue: true,
          status: true,
        },
      }),
      loadOrderAttributionSources(),
    ]);

    let grossValue = 0;
    let pendingCredit = 0;
    let delivered = 0;
    let nonCancelled = 0;
    const reps = new Set<string>();

    for (const order of orders) {
      if (order.status === "Cancelled") continue;
      grossValue += Number(order.orderValue) || 0;
      const mio = resolveOrderMio(order, attribution) || "Unassigned";
      if (mio !== "Unassigned") reps.add(mio);
      if (order.status === "Pending Credit Check") pendingCredit += 1;
      if (order.status !== "Cancelled") {
        nonCancelled += 1;
        if (order.status === "Delivered & Invoiced") delivered += 1;
      }
    }

    return {
      totalOrders: orders.length,
      grossValue,
      activeReps: reps.size,
      pendingCredit,
      delivered,
      nonCancelled,
      otifRate: nonCancelled > 0 ? delivered / nonCancelled : 1,
    };
  },

  async createOrder(data: {
    orderNumber?: string;
    orderDate?: string;
    pharmacyName: string;
    contactNo: string;
    territoryId?: string | null;
    territory?: string;
    assignedMio?: string;
    itemsSummary?: string;
    itemsDetail?: LineItem[];
    totalBoxes?: number;
    orderValue?: number;
    discount?: number;
    discountAmount?: number;
    discountPercent?: number;
    comments?: string;
    deliveryMethod?: string;
    status?: string;
    challanNumber?: string;
    invoiceNumber?: string;
    paymentTerms?: string;
  }, scope: DataScope = UNRESTRICTED_SCOPE, retry?: RetryKey) {
    if (!data.pharmacyName?.trim()) {
      throw new AppError("Pharmacy name is required", 400);
    }

    const pharmacyName = data.pharmacyName.trim();
    const formattedItems = Array.isArray(data.itemsDetail)
      ? data.itemsDetail.map((item, idx) => ({
          no: Number(item.no) || idx + 1,
          description: String(item.description || "").trim(),
          quantity: Number(item.quantity),
          unitCost: Number(item.unitCost) || 0,
          total: Number(item.total) || 0,
        }))
      : [];

    const newOrder = await prisma.$transaction(tx => once(tx, retry, async () => {
      let finalOrderNumber = data.orderNumber?.trim();
      if (finalOrderNumber) {
        const existing = await tx.order.findUnique({ where: { orderNumber: finalOrderNumber } });
        if (existing) {
          finalOrderNumber = await generateUniqueOrderNumber(tx);
        }
      } else {
        finalOrderNumber = await generateUniqueOrderNumber(tx);
      }

      const matchingClients = await tx.client.findMany({
        where: { pharmacyName: { equals: pharmacyName, mode: "insensitive" } },
        select: {
          id: true,
          pharmacyName: true,
          clientCode: true,
          territoryId: true,
          territory: true,
          assignedMio: true,
        },
      });
      const exactClients = matchingClients.filter(
        (client) => client.pharmacyName.trim().toLowerCase() === pharmacyName.toLowerCase()
      );
      if (exactClients.length > 1) throw new AppError("Multiple clients match this pharmacy; resolve the duplicate before creating an order", 409);
      if (data.status === "Cancelled") throw new AppError("Create an active order before cancelling it", 400);
      const finalTerritory = data.territory?.trim() ||
        (exactClients.length === 1 ? exactClients[0].territory?.trim() : "") || "";
      const assignment = await resolveTerritoryAssignment(
        { ...data, territory: finalTerritory },
        { required: true, db: tx }
      );
      const orderAssignment = { ...data, ...assignment };
      let assignedMio = resolveOrderMio(orderAssignment, {
        clients: matchingClients,
        allocations: [],
        targets: [],
      });
      if (!assignedMio && (assignment.territoryId || assignment.territory)) {
        const { allocations, targets } = await loadOrderAttributionForTerritory(tx, assignment);
        assignedMio = resolveOrderMio(orderAssignment, {
          clients: matchingClients,
          allocations,
          targets,
        });
      }
      assignedMio = assignedMio || "Unassigned";
      // The server owns attribution for MIO bookings; a crafted payload cannot
      // credit another officer or leave the order unassigned.
      if (!scope.unrestricted && scope.mioName) {
        assignedMio = scope.mioName;
      }

      const stockLots = await reconcileLots(tx, [], formattedItems);
      const newOrder = await tx.order.create({
        data: {
          orderNumber: finalOrderNumber,
          orderDate: formatDate(data.orderDate),
          pharmacyName,
          contactNo: data.contactNo.trim(),
          ...assignment,
          assignedMio,
          itemsSummary:
            data.itemsSummary?.trim() ||
            (formattedItems.map((i) => `${i.description} (${i.quantity})`).join(", ") ||
              "General Formulations"),
          itemsDetail: formattedItems,
          stockLots,
          totalBoxes:
            Number(data.totalBoxes) ||
            formattedItems.reduce((acc, i) => acc + i.quantity, 0) ||
            1,
          orderValue:
            Number(data.orderValue) ||
            formattedItems.reduce((acc, i) => acc + i.total, 0) ||
            0,
          discount: Number(data.discountAmount ?? data.discount ?? 0),
          comments: data.comments?.trim() || "",
          deliveryMethod: data.deliveryMethod || "Sales Representative",
          status: data.status || "FEFO Allocated",
          challanNumber: data.challanNumber || generateChallanNumber(),
          invoiceNumber: data.invoiceNumber || finalOrderNumber.replace(/^SO-/, "INV-"),
          paymentTerms: data.paymentTerms?.trim() || null,
        },
      });


      // Sync Client Account Receivables (outstandingBalanceBDT)
      if (exactClients.length > 0) {
        await tx.client.updateMany({
          where: { id: { in: exactClients.map((client) => client.id) } },
          data: {
            outstandingBalanceBDT: { increment: Number(newOrder.orderValue) || 0 },
            lastBilledDate: newOrder.orderDate,
          },
        });
      }

      await createInvoiceCollection(tx, newOrder, exactClients[0]?.clientCode);
      return newOrder;
    }), ORDER_TRANSACTION_OPTIONS);

    await auditLogService.recordAuditEvent({
      module: "Sales & Deliveries",
      actionType: "Sales Order Created",
      severity: "Routine",
      entityTarget: `${newOrder.orderNumber} (${newOrder.pharmacyName})`,
      entityType: "Order",
      entityId: newOrder.id,
      changeSummary: `Sales order ${newOrder.orderNumber} generated for ${newOrder.pharmacyName} by ${newOrder.assignedMio}. Value: ৳${newOrder.orderValue}. Items: ${newOrder.itemsSummary}.`,
      newPayload: newOrder,
      reasonForChange: "Commercial sales booking and stock reservation.",
    });

    return newOrder;
  },

  async updateOrderStatus(id: string, status: string, scope: DataScope = UNRESTRICTED_SCOPE, canReverseDeposit = false) {
    const { existing, updated } = await prisma.$transaction(async (tx) => {
      const existing = await tx.order.findUnique({ where: { id } });
      if (!existing) {
        throw new AppError("Order not found", 404);
      }
      assertOwnsRow(scope, existing.assignedMio, "Order");

      if (existing.status === "Cancelled" && status !== "Cancelled") throw new AppError("Cancelled orders cannot be reopened", 400);
      if (status === "Cancelled" && existing.paidAmount > 0.009) throw new AppError("Reconcile collected payments before cancelling this order", 400);
      if (status === "Cancelled" && existing.status !== "Cancelled") {
        const invoice = await tx.deliveryCollection.findFirst({
          where: { orderId: id, receiptNo: invoiceReceiptNumber(existing) },
        });
        if (invoice?.status === "Cleared & Deposited") {
          if (!canReverseDeposit) throw new AppError("Invoice already deposited. A collection settlement grant is required to reverse it.", 403);
          const amount = invoice.amountCollected;
          const accountId = invoice.financialAccountId;
          if (!accountId || !(amount > 0) || invoice.reversalRef) {
            throw new AppError("Reconcile this deposit before cancellation. Its account or amount is missing or already reversed.", 409);
          }
          const refCode = "REV-COL-" + invoice.id;
          await tx.financialAccount.update({ where: { id: accountId }, data: { balance: { decrement: amount } } });
          await tx.journalTransaction.create({ data: {
            entryDate: formatDate(), refCode, flowType: "OUTFLOW", amount, sourceAccountId: accountId,
            particulars: `Cancellation of ${invoice.invoiceNo} / ${invoice.settlementRef || invoice.receiptNo}`,
            fundingEntity: "Sales Invoice Cash Collections", method: "Deposit reversal",
            reconciliationStatus: "Reconciled",
          } });
          await tx.treasuryDeposit.create({ data: {
            destinationName: invoice.destinationName || accountId,
            destinationType: invoice.destinationType || "Original account",
            amount: -amount, resolution: `Reversal ${refCode} for ${invoice.receiptNo}`,
          } });
          await tx.deliveryCollection.update({ where: { id: invoice.id }, data: {
            status: "Bounced / Rejected", amountCollected: 0, dueAmountRemaining: 0,
            reversalRef: refCode, reversedAt: new Date(),
          } });
        }
      }
      const isDelivered = status === "Delivered & Invoiced";
      const invoiceNum = isDelivered && !existing.invoiceNumber
        ? `INV-${new Date().getFullYear()}-${Math.floor(9020 + Math.random() * 80)}`
        : undefined;

      // If order was cancelled, restore allocated units to inventory and adjust client dues
      if (status === "Cancelled" && existing.status !== "Cancelled") {
        await reconcileLots(tx, existing.itemsDetail, [], existing.stockLots);

        if (existing.pharmacyName) {
          const adjusted = await tx.client.updateMany({
            where: { pharmacyName: { equals: existing.pharmacyName.trim(), mode: "insensitive" } },
            data: { outstandingBalanceBDT: { decrement: remainingOrderDue(existing) } },
          });
          if (adjusted.count > 1) throw new AppError("Reconcile duplicate pharmacies before cancellation.", 409);
        }
      }

      const updated = await tx.order.update({
        where: { id },
        data: {
          status,
          ...(invoiceNum ? { invoiceNumber: invoiceNum } : {}),
        },
      });

      await syncInvoiceCollection(tx, updated);
      return { existing, updated };
    }, ORDER_TRANSACTION_OPTIONS);

    await auditLogService.recordAuditEvent({
      module: "Sales & Deliveries",
      actionType: "Sales Order Status Changed",
      severity: status === "Cancelled" ? "Security Warning" : "Routine",
      entityTarget: `${updated.orderNumber} (${updated.pharmacyName})`,
      entityType: "Order",
      entityId: updated.id,
      changeSummary: `Order ${updated.orderNumber} status changed from '${existing.status}' to '${updated.status}'.`,
      priorPayload: existing,
      newPayload: updated,
      reasonForChange: "Order lifecycle delivery and fulfillment update.",
    });

    return updated;
  },

  async updateOrder(id: string, data: UpdateOrderInput, scope: DataScope = UNRESTRICTED_SCOPE) {
    const { existing, updated } = await prisma.$transaction(async (tx) => {
      const existing = await tx.order.findUnique({ where: { id } });
      if (!existing) throw new AppError("Order not found", 404);
      assertOwnsRow(scope, existing.assignedMio, "Order");
      if (existing.status === "Cancelled") throw new AppError("Cancelled orders cannot be edited", 400);
      if (!existing.itemsDetail.length) {
        throw new AppError("This legacy order has no saved product quantities. Reconcile its line items before editing the order; invoice details can still be updated separately.", 400);
      }

      const assignment = await resolveTerritoryAssignment(data, {
        required: true, currentId: existing.territoryId, db: tx,
      });
      const roundMoney = (value: number) => Math.round(value * 100) / 100;
      const items = data.itemsDetail.map((item, index) => ({
        no: index + 1,
        description: item.description.trim(),
        quantity: item.quantity,
        unitCost: roundMoney(item.unitCost),
        total: roundMoney(item.quantity * roundMoney(item.unitCost)),
      }));
      const subtotal = roundMoney(items.reduce((sum, item) => sum + item.total, 0));
      // The booking form applies a whole-taka discount from either a percentage or a fixed amount.
      const discount = data.discountAmount !== undefined
        ? Math.round(data.discountAmount)
        : Math.round(subtotal * (data.discountPercent ?? 0) / 100);
      if (discount > subtotal + 0.009) {
        throw new AppError("Discount amount cannot exceed the order subtotal", 400);
      }
      const orderValue = Math.max(0, roundMoney(subtotal - discount));
      if (!Number.isFinite(orderValue)) throw new AppError("Order total is too large", 400);

      const invoiceReferences = [existing.invoiceNumber, existing.orderNumber].filter((value): value is string => !!value);
      const registerEntry = await tx.deliveryCollection.findFirst({
        where: { orderId: id, receiptNo: { startsWith: "AKP-INV-" } },
        select: { status: true },
      });
      const collections = await tx.deliveryCollection.findMany({
        where: {
          OR: [
            { orderId: id },
            ...invoiceReferences.map(invoiceNo => ({ invoiceNo: { equals: invoiceNo, mode: "insensitive" as const } })),
          ],
          status: { not: "Bounced / Rejected" },
          receiptNo: { not: { startsWith: "AKP-INV-" } },
        },
        select: { amountCollected: true },
      });
      const paidAmount = Math.max(existing.paidAmount || 0,
        roundMoney(collections.reduce((sum, receipt) => sum + receipt.amountCollected, 0)));
      if (orderValue + 0.009 < paidAmount) {
        throw new AppError("Order total cannot be less than the amount already collected", 400);
      }
      const pharmacyChanged = existing.pharmacyName.trim().toLowerCase() !== data.pharmacyName.toLowerCase();
      if (pharmacyChanged && paidAmount > 0) {
        throw new AppError("An order with collections cannot be moved to another pharmacy", 400);
      }
      if (registerEntry?.status === "Cleared & Deposited" && (
        Math.abs(orderValue - Number(existing.orderValue)) > 0.009 || pharmacyChanged
      )) {
        throw new AppError("This invoice is already deposited. Reconcile the settlement before changing its total or pharmacy.", 400);
      }

      const stockLots = await reconcileLots(tx, existing.itemsDetail, items, existing.stockLots);

      const adjustClientBalance = async (pharmacyName: string, difference: number) => {
        if (!difference) return;
        const clients = await tx.client.findMany({
          where: { pharmacyName: { equals: pharmacyName, mode: "insensitive" } },
          select: { id: true },
        });
        if (clients.length > 1) throw new AppError("Multiple clients match this pharmacy; resolve the duplicate before editing the order", 409);
        if (clients[0]) await tx.client.update({
          where: { id: clients[0].id },
          data: { outstandingBalanceBDT: { increment: difference } },
        });
      };
      if (pharmacyChanged) {
        await adjustClientBalance(existing.pharmacyName, -remainingOrderDue(existing));
        await adjustClientBalance(data.pharmacyName, orderValue);
      } else {
        await adjustClientBalance(existing.pharmacyName, roundMoney(orderValue - existing.orderValue));
      }
      const paymentStatus = paidAmount <= 0.009 ? "UNPAID" : paidAmount + 0.009 >= orderValue ? "PAID" : "PARTIALLY_PAID";
      const updated = await tx.order.update({
        where: { id },
        data: {
          pharmacyName: data.pharmacyName,
          contactNo: data.contactNo.trim(),
          ...assignment,
          assignedMio: scope.unrestricted ? data.assignedMio : (scope.mioName as string),
          itemsDetail: items,
          stockLots,
          itemsSummary: items.map(item => `${item.description} (${item.quantity})`).join(", "),
          totalBoxes: items.reduce((sum, item) => sum + item.quantity, 0),
          orderValue, discount, paidAmount, paymentStatus,
          comments: data.comments,
          deliveryMethod: data.deliveryMethod,
          ...(existing.status === "Settled" && paymentStatus !== "PAID" ? { status: "Delivered & Invoiced" } : {}),
        },
      });
      await syncInvoiceCollection(tx, updated);
      if (pharmacyChanged) {
        await tx.deliveryCollection.updateMany({
          where: { receiptNo: invoiceReceiptNumber(updated), orderId: id },
          data: { clientCode: null },
        });
      }
      return { existing, updated };
    });
    await auditLogService.recordAuditEvent({
      module: "Sales & Deliveries", actionType: "Sales Order Updated", severity: "Routine",
      entityTarget: `${updated.orderNumber} (${updated.pharmacyName})`, entityType: "Order", entityId: id,
      changeSummary: `Sales order ${updated.orderNumber} edited. Value: ${existing.orderValue} to ${updated.orderValue}.`,
      priorPayload: existing, newPayload: updated,
      reasonForChange: "Order correction before printing the invoice.",
    });
    return updated;
  },

  async updateOrderInvoice(id: string, data: UpdateOrderInvoiceInput, scope: DataScope = UNRESTRICTED_SCOPE) {
    const { existing, updated } = await prisma.$transaction(async (tx) => {
      const existing = await tx.order.findUnique({ where: { id } });
      if (!existing) throw new AppError("Order not found", 404);
      assertOwnsRow(scope, existing.assignedMio, "Order");

      const assignment = hasTerritoryAssignment(data)
        ? await resolveTerritoryAssignment(data, { required: true, currentId: existing.territoryId, db: tx }) : {};
      const updated = await tx.order.update({
        where: { id },
        data: {
          ...data,
          ...assignment,
          ...(scope.unrestricted ? {} : { assignedMio: scope.mioName as string }),
          ...(data.paymentTerms !== undefined ? { paymentTerms: data.paymentTerms?.trim() || null } : {}),
        },
      });
      await syncInvoiceCollection(tx, updated);
      return { existing, updated };
    });
    await auditLogService.recordAuditEvent({
      module: "Sales & Deliveries",
      actionType: "Invoice Details Updated",
      severity: "Routine",
      entityTarget: `${updated.orderNumber} (${updated.pharmacyName})`,
      entityType: "Order",
      entityId: updated.id,
      changeSummary: `Invoice details updated for ${updated.invoiceNumber || updated.orderNumber}.`,
      priorPayload: existing,
      newPayload: updated,
      reasonForChange: "Correction of invoice date, terms, territory or sales representative.",
    });
    return updated;
  },

  async deleteOrder(id: string, scope: DataScope = UNRESTRICTED_SCOPE) {
    const existing = await prisma.order.findUnique({ where: { id } });
    if (!existing) {
      throw new AppError("Order not found", 404);
    }
    assertOwnsRow(scope, existing.assignedMio, "Order");
    const registerEntry = await prisma.deliveryCollection.findFirst({ where: { orderId: id } });
    if (registerEntry) throw new AppError("This order has a permanent collections register entry. Cancel the order instead of deleting it.", 400);

    const alreadyPaid = Number(existing.paidAmount) || 0;
    if (alreadyPaid > 0.009) {
      throw new AppError(
        "This sales order has delivery collections recorded against it. Remove or reverse those collections before deleting it.",
        400
      );
    }

    if (existing.status !== "Cancelled") {
      throw new AppError("Cancel and reconcile an active order before deleting it.", 409);
    }

    const deleted = await prisma.order.delete({ where: { id } });

    await auditLogService.recordAuditEvent({
      module: "Sales & Deliveries",
      actionType: "Sales Order Deleted",
      severity: "Critical",
      entityTarget: `${existing.orderNumber} (${existing.pharmacyName})`,
      entityType: "Order",
      entityId: existing.id,
      changeSummary: `Sales order ${existing.orderNumber} permanently purged from system. Prior status: ${existing.status}, Value: ৳${existing.orderValue}.`,
      priorPayload: existing,
      reasonForChange: "Administrative purge of commercial order record.",
    });

    return deleted;
  },
};
