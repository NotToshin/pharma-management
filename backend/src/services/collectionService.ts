import { randomUUID } from "node:crypto";
import { once, type RetryKey } from "./mutationReceipt";
import prisma from "../utils/prisma";
import type { Prisma } from "@prisma/client";
import { AppError } from "../errors";
import { auditLogService } from "./auditLogService";
import {
  SettleBulkCollectionInput,
  QueryCollectionInput,
  UpdateCollectionInput,
} from "../validations/collectionValidation";

const INVOICE_RECEIPT_PREFIX = "AKP-INV-";
const SETTLEMENT_TRANSACTION_OPTIONS = { maxWait: 10_000, timeout: 15_000 };

const formatDate = (date?: string) => {
  if (!date) return new Date().toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
  return date;
};

const money = (value: number) => Math.round(value * 100) / 100;

const omitDue = <T extends { dueAmountRemaining?: number }>(record: T) => {
  const { dueAmountRemaining: _due, ...rest } = record;
  return rest;
};

export const collectionService = {
  /**
   * Retrieves invoice register entries with server-side filtering and pagination.
   */
  async getAllCollections(filters?: QueryCollectionInput) {
    const where: Record<string, any> = {
      receiptNo: { startsWith: INVOICE_RECEIPT_PREFIX },
    };

    if (filters?.search?.trim()) {
      const q = filters.search.trim();
      where.OR = [
        { receiptNo: { contains: q, mode: "insensitive" } },
        { invoiceNo: { contains: q, mode: "insensitive" } },
        { chemistName: { contains: q, mode: "insensitive" } },
        { salesRepName: { contains: q, mode: "insensitive" } },
        { territory: { contains: q, mode: "insensitive" } },
        { notes: { contains: q, mode: "insensitive" } },
      ];
    }

    if (filters?.tab === "pending") {
      where.status = "Pending Vault Clearance";
    } else if (filters?.tab === "cleared") {
      where.status = "Cleared & Deposited";
    }

    if (filters?.status && filters.status !== "all") {
      where.status = filters.status;
    }

    if (filters?.territory && filters.territory !== "all") {
      where.territory = filters.territory;
    }

    if (filters?.paymentMethod && filters.paymentMethod !== "all") {
      where.paymentMethod = filters.paymentMethod;
    }

    if (filters?.salesRep && filters.salesRep !== "all") {
      where.salesRepName = filters.salesRep;
    }

    if (filters?.startDate || filters?.endDate) {
      where.createdAt = {};
      if (filters.startDate) where.createdAt.gte = new Date(filters.startDate);
      if (filters.endDate) where.createdAt.lte = new Date(filters.endDate);
    }

    const sortField = filters?.sortBy || "createdAt";
    const sortOrder = filters?.sortOrder || "desc";
    const orderBy: Record<string, any> = { [sortField]: sortOrder };

    const page = filters?.page ? Math.max(1, parseInt(filters.page, 10) || 1) : 1;
    const isFetchAll = filters?.limit === "all" || filters?.limit === "-1";
    const limit = isFetchAll ? 0 : filters?.limit ? Math.max(1, parseInt(filters.limit, 10) || 10) : 10;
    const skip = limit > 0 ? (page - 1) * limit : undefined;
    const take = limit > 0 ? limit : undefined;

    const [total, collections] = await Promise.all([
      prisma.deliveryCollection.count({ where }),
      prisma.deliveryCollection.findMany({
        where,
        orderBy,
        ...(skip !== undefined ? { skip } : {}),
        ...(take !== undefined ? { take } : {}),
      }),
    ]);

    const totalPages = limit > 0 ? Math.ceil(total / limit) || 1 : 1;
    const orderIds = [...new Set(collections.flatMap((item) => (item.orderId ? [item.orderId] : [])))];
    const orders = orderIds.length
      ? await prisma.order.findMany({
          where: { id: { in: orderIds } },
          select: { id: true, status: true },
        })
      : [];
    const ordersById = new Map(orders.map((order) => [order.id, order]));

    return {
      collections: collections.map((item) => ({
        ...omitDue(item),
        orderStatus: item.orderId ? ordersById.get(item.orderId)?.status : undefined,
      })),
      meta: {
        total,
        page,
        limit: limit > 0 ? limit : total,
        totalPages,
      },
    };
  },

  async getCollectionById(id: string) {
    const item = await prisma.deliveryCollection.findFirst({
      where: { id, receiptNo: { startsWith: INVOICE_RECEIPT_PREFIX } },
    });
    if (!item) {
      throw new AppError("Collection receipt not found", 404);
    }
    return omitDue(item);
  },

  async getCollectionInvoice(id: string) {
    const collection = await prisma.deliveryCollection.findFirst({
      where: { id, receiptNo: { startsWith: INVOICE_RECEIPT_PREFIX } },
    });
    if (!collection) {
      throw new AppError("Collection receipt not found", 404);
    }

    const [order, clientByCode] = await Promise.all([
      collection.orderId
        ? prisma.order.findUnique({
            where: { id: collection.orderId },
            select: {
              id: true,
              orderNumber: true,
              orderDate: true,
              pharmacyName: true,
              contactNo: true,
              territory: true,
              assignedMio: true,
              itemsSummary: true,
              itemsDetail: true,
              totalBoxes: true,
              orderValue: true,
              discount: true,
              comments: true,
              paymentTerms: true,
              invoiceNumber: true,
              status: true,
            },
          })
        : null,
      collection.clientCode
        ? prisma.client.findUnique({
            where: { clientCode: collection.clientCode },
            select: {
              clientCode: true,
              pharmacyName: true,
              proprietor: true,
              address: true,
              phone: true,
              territory: true,
              creditTermDays: true,
            },
          })
        : null,
    ]);

    const client = clientByCode || await prisma.client.findFirst({
      where: {
        pharmacyName: {
          equals: order?.pharmacyName || collection.chemistName,
          mode: "insensitive",
        },
      },
      select: {
        clientCode: true,
        pharmacyName: true,
        proprietor: true,
        address: true,
        phone: true,
        territory: true,
        creditTermDays: true,
      },
    });

    return {
      collection: omitDue(collection),
      order,
      client,
    };
  },

  async updateInvoiceCollection(id: string, data: UpdateCollectionInput, actorName?: string) {
    const existing = await prisma.deliveryCollection.findFirst({
      where: { id, receiptNo: { startsWith: INVOICE_RECEIPT_PREFIX } },
    });
    if (!existing) {
      throw new AppError("Invoice collection not found", 404);
    }
    if (existing.status !== "Pending Vault Clearance") {
      throw new AppError("Only In Hand invoices can be edited. Deposited invoices are locked.", 400);
    }

    const updateData: Record<string, any> = {};
    if (data.invoiceNo !== undefined) {
      const invoiceNo = data.invoiceNo.trim();
      if (invoiceNo.toLowerCase() !== existing.invoiceNo.toLowerCase()) {
        const duplicateRow = await prisma.deliveryCollection.findFirst({
          where: {
            invoiceNo: { equals: invoiceNo, mode: "insensitive" },
            id: { not: existing.id },
          },
          select: { id: true },
        });
        if (duplicateRow) {
          throw new AppError("An invoice with this number already exists in the collections register.", 409);
        }
        const duplicateOrder = await prisma.order.findFirst({
          where: {
            invoiceNumber: { equals: invoiceNo, mode: "insensitive" },
            ...(existing.orderId ? { id: { not: existing.orderId } } : {}),
          },
          select: { id: true },
        });
        if (duplicateOrder) {
          throw new AppError("An invoice with this number already exists on a sales order.", 409);
        }
      }
      updateData.invoiceNo = invoiceNo;
    }

    if (data.chemistName !== undefined) {
      const chemistName = data.chemistName.trim();
      if (chemistName.toLowerCase() !== existing.chemistName.toLowerCase()) {
        const clients = await prisma.client.findMany({
          where: { pharmacyName: { equals: chemistName, mode: "insensitive" } },
          take: 2,
          select: {
            pharmacyName: true,
            territory: true,
            territoryId: true,
            assignedMio: true,
          },
        });
        if (clients.length === 0) {
          throw new AppError("Select an existing client.", 400);
        }
        if (clients.length > 1) {
          throw new AppError("Multiple clients match that name. Resolve the duplicate client records first.", 409);
        }
        const client = clients[0];
        updateData.chemistName = client.pharmacyName;
        updateData.territory = client.territory || existing.territory;
        updateData.territoryId = client.territoryId || null;
        if (data.salesRepName === undefined) {
          updateData.salesRepName = client.assignedMio || existing.salesRepName;
        }
      } else {
        updateData.chemistName = existing.chemistName;
      }
    }

    if (data.territory !== undefined) updateData.territory = data.territory.trim();
    if (data.territoryId !== undefined) updateData.territoryId = data.territoryId;
    if (data.salesRepName !== undefined) updateData.salesRepName = data.salesRepName.trim();
    if (data.collectionDate !== undefined) updateData.collectionDate = data.collectionDate.trim();
    if (data.notes !== undefined) updateData.notes = data.notes;
    if (data.totalInvoiceAmount !== undefined) {
      const amount = money(Number(data.totalInvoiceAmount));
      updateData.totalInvoiceAmount = amount;
      updateData.amountCollected = amount;
      updateData.dueAmountRemaining = 0;
    }

    if (Object.keys(updateData).length === 0) {
      throw new AppError("No invoice changes were supplied.", 400);
    }

    const updated = await prisma.deliveryCollection.update({
      where: { id: existing.id, status: "Pending Vault Clearance" },
      data: updateData,
    });

    await auditLogService.recordAuditEvent({
      module: "Finance & Accounts",
      actionType: "Delivery Invoice Collection Updated",
      severity: "Routine",
      entityTarget: updated.receiptNo,
      entityType: "DeliveryCollection",
      entityId: updated.id,
      changeSummary: `In Hand invoice ${updated.invoiceNo} updated before settlement: BDT ${updated.totalInvoiceAmount.toLocaleString("en-IN")}.`,
      priorPayload: omitDue(existing),
      newPayload: omitDue(updated),
      actorName,
    });

    return omitDue(updated);
  },

  /**
   * KPI totals for the invoice settlement register. Each sales invoice is
   * counted once, and only settled invoice amounts are treated as realized.
   */
  async getCollectionMetrics() {
    const invoiceWhere = { receiptNo: { startsWith: INVOICE_RECEIPT_PREFIX }, status: { not: "Bounced / Rejected" } };
    const [overallStats, clearedStats, pendingStats, territoryGroups, orderStats, invoiceCount] =
      await Promise.all([
        prisma.deliveryCollection.aggregate({
          where: invoiceWhere,
          _count: { id: true },
          _sum: { totalInvoiceAmount: true, amountCollected: true },
        }),
        prisma.deliveryCollection.aggregate({
          where: { ...invoiceWhere, status: "Cleared & Deposited" },
          _count: { id: true },
          _sum: { amountCollected: true },
        }),
        prisma.deliveryCollection.aggregate({
          where: { ...invoiceWhere, status: "Pending Vault Clearance" },
          _count: { id: true },
          _sum: { totalInvoiceAmount: true },
        }),
        prisma.deliveryCollection.groupBy({
          by: ["territory"],
          where: invoiceWhere,
          _count: { id: true },
          _sum: { totalInvoiceAmount: true },
        }),
        prisma.order.aggregate({
          where: { status: { not: "Cancelled" } },
          _sum: { orderValue: true },
        }),
        prisma.order.count({
          where: { status: { not: "Cancelled" } },
        }),
      ]);

    return {
      totalReceipts: overallStats._count.id || 0,
      totalInvoices: invoiceCount || 0,
      totalRealizedBDT: clearedStats._sum.amountCollected || 0,
      totalPendingClearanceBDT: pendingStats._sum.totalInvoiceAmount || 0,
      totalInvoicedBDT: orderStats._sum.orderValue || 0,
      realizedCount: clearedStats._count.id || 0,
      pendingCount: pendingStats._count.id || 0,
      territoryBreakdown: territoryGroups.map((group) => ({
        territory: group.territory || "Unassigned",
        count: group._count.id || 0,
        amount: group._sum.totalInvoiceAmount || 0,
      })),
    };
  },

  /**
   * Settles selected In Hand invoices into a bank account or cash drawer.
   * The full invoice amount is deposited once; rows are never deleted.
   */
  async settleAndClearCollections(data: SettleBulkCollectionInput, actorName?: string, retry?: RetryKey) {
    if (!data.collectionIds || data.collectionIds.length === 0) {
      throw new AppError("At least one collection ID must be selected for settlement", 400);
    }

    const dateFormatted = formatDate();
    const clearer = actorName || "Finance Controller";
    const result = await prisma.$transaction(txClient => once(txClient, retry, async () => {
      const ids = [...new Set(data.collectionIds)];
      const pendingItems = await txClient.deliveryCollection.findMany({
        where: { id: { in: ids }, receiptNo: { startsWith: INVOICE_RECEIPT_PREFIX } },
        select: { id: true, status: true, totalInvoiceAmount: true, amountCollected: true },
      });
      if (pendingItems.length !== ids.length) {
        throw new AppError("Some selected invoices no longer exist", 404);
      }
      if (pendingItems.some((item) => item.status !== "Pending Vault Clearance" || item.totalInvoiceAmount <= 0)) {
        throw new AppError("Only In Hand invoices with an amount greater than zero can be deposited", 400);
      }

      const totalSettlementBDT = money(
        pendingItems.reduce((sum, item) => sum + Number(item.totalInvoiceAmount || 0), 0)
      );
      let targetAccountId = data.financialAccountId;

      if (!targetAccountId && data.destinationName) {
        const account = await txClient.financialAccount.findFirst({
          where: {
            OR: [
              { accountTitle: { contains: data.destinationName.trim(), mode: "insensitive" } },
              { institution: { contains: data.destinationName.trim(), mode: "insensitive" } },
            ],
          },
        });
        if (account) targetAccountId = account.id;
      }

      if (!targetAccountId) throw new AppError("Select a valid destination account before settlement", 400);
      const account = await txClient.financialAccount.findUnique({ where: { id: targetAccountId } });
      if (!account || account.category !== (data.destinationType === "Cash Drawer" ? "CASH" : "BANK")) {
        throw new AppError("Destination account does not match the selected destination type", 400);
      }

      await txClient.financialAccount.update({
        where: { id: targetAccountId },
        data: { balance: { increment: totalSettlementBDT } },
      });

      const journalRef = "JRN-COL-" + randomUUID();

      await txClient.journalTransaction.create({
        data: {
          entryDate: dateFormatted,
          refCode: journalRef,
          flowType: "INFLOW",
          particulars: `Vault Settlement: ${pendingItems.length} sales invoice(s) deposited to ${data.destinationName}`,
          fundingEntity: "Sales Invoice Cash Collections",
          method: data.paymentMethod || (data.destinationType === "Cash Drawer" ? "Cash Handover" : "BEFTN / RTGS"),
          amount: totalSettlementBDT,
          destinationAccountId: targetAccountId,
          reconciliationStatus: "Reconciled",
        },
      });

      await txClient.treasuryDeposit.create({
        data: {
          destinationType: data.destinationType,
          destinationName: data.destinationName,
          amount: totalSettlementBDT,
          salesRep: clearer,
          resolution: `Deposited ${pendingItems.length} sales invoice collection(s) into ${data.destinationName}.`,
        },
      });

      const settlementUpdate = {
        settlementRef: journalRef,
        status: "Cleared & Deposited",
        dueAmountRemaining: 0,
        destinationType: data.destinationType,
        destinationName: data.destinationName,
        financialAccountId: targetAccountId,
        clearedBy: clearer,
        clearedAt: new Date(),
      };
      const bulkResult = await txClient.deliveryCollection.updateMany({
        where: {
          id: { in: ids },
          receiptNo: { startsWith: INVOICE_RECEIPT_PREFIX },
          status: "Pending Vault Clearance",
        },
        data: settlementUpdate,
      });
      if (bulkResult.count !== ids.length) {
        throw new AppError(
          "Some selected invoices changed before settlement completed. Refresh the register and try again.",
          409
        );
      }

      // MongoDB can copy each invoice's own total in one command, even for
      // legacy batches where every collected amount needs correcting.
      const corrections = pendingItems.filter(item => item.amountCollected !== item.totalInvoiceAmount);
      if (corrections.length) {
        const result = await txClient.$runCommandRaw({
          update: "DeliveryCollection",
          updates: [{
            q: { _id: { $in: corrections.map(item => ({ $oid: item.id })) } },
            u: [{ $set: { amountCollected: "$totalInvoiceAmount" } }],
            multi: true,
          }],
        });
        if (result.ok !== 1 || result.writeErrors || result.n !== corrections.length) {
          throw new AppError("Could not reconcile all selected invoice amounts. Settlement cancelled.", 409);
        }
      }

      return {
        clearedCount: pendingItems.length,
        totalSettlementBDT,
        destinationName: data.destinationName,
      };
    }), SETTLEMENT_TRANSACTION_OPTIONS);

    await auditLogService.recordAuditEvent({
      module: "Finance & Accounts",
      actionType: "Delivery Collections Cleared & Deposited",
      severity: result.totalSettlementBDT >= 100000 ? "Critical" : "Routine",
      entityTarget: `${result.clearedCount} Sales Invoices into ${result.destinationName}`,
      entityType: "DeliveryCollection",
      changeSummary: `Cleared and credited BDT ${result.totalSettlementBDT.toLocaleString("en-IN")} across ${result.clearedCount} sales invoice collection(s) into [${data.destinationType}] ${result.destinationName}.`,
      actorName: clearer,
    });

    return result;
  },
};
