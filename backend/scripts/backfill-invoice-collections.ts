import "dotenv/config";
import { PrismaClient } from "@prisma/client";
import {
  createInvoiceCollection,
  invoiceReceiptNumber,
} from "../src/services/invoiceCollection";

const prisma = new PrismaClient();
const apply = process.argv.includes("--apply");
const normalize = (value: string) => value.trim().toLowerCase();

type Receipt = Awaited<ReturnType<typeof prisma.deliveryCollection.findMany>>[number];

async function main() {
  const [orders, receipts, clients] = await Promise.all([
    prisma.order.findMany({ orderBy: { createdAt: "asc" } }),
    prisma.deliveryCollection.findMany({ orderBy: { createdAt: "asc" } }),
    prisma.client.findMany({ select: { pharmacyName: true, clientCode: true } }),
  ]);

  const clientCodesByName = new Map<string, string[]>();
  for (const client of clients) {
    if (!client.clientCode) continue;
    const key = normalize(client.pharmacyName);
    const codes = clientCodesByName.get(key) || [];
    codes.push(client.clientCode);
    clientCodesByName.set(key, codes);
  }

  const automaticRows = receipts.filter((row) => row.receiptNo.startsWith("AKP-INV-"));
  const legacyRows = receipts.filter((row) => !row.receiptNo.startsWith("AKP-INV-"));

  const autoByOrderId = new Map<string, Receipt>();
  for (const row of automaticRows) {
    if (row.orderId && !autoByOrderId.has(row.orderId)) autoByOrderId.set(row.orderId, row);
  }

  const legacyByOrderId = new Map<string, Receipt[]>();
  for (const row of legacyRows) {
    if (!row.orderId) continue;
    const rows = legacyByOrderId.get(row.orderId) || [];
    rows.push(row);
    legacyByOrderId.set(row.orderId, rows);
  }

  const normalizations = orders.flatMap((order) => {
    const row = autoByOrderId.get(order.id);
    if (!row) return [];
    const total = Math.max(0, Number(order.orderValue) || 0);
    const cancelled = order.status === "Cancelled";
    const cleared = row.status === "Cleared & Deposited";
    const collected = cancelled
      ? 0
      : cleared
        ? Math.min(total, Math.max(0, Number(row.amountCollected) || 0))
        : total;
    const due = 0;
    const status = cancelled
      ? "Bounced / Rejected"
      : cleared
        ? "Cleared & Deposited"
        : "Pending Vault Clearance";
    const needsUpdate =
      Math.abs(Number(row.totalInvoiceAmount) - total) > 0.009 ||
      Math.abs(Number(row.amountCollected) - collected) > 0.009 ||
      Math.abs(Number(row.dueAmountRemaining) - due) > 0.009 ||
      row.status !== status;
    return needsUpdate ? [{ order, row, total, collected, due, status }] : [];
  });

  const conversions = orders.flatMap((order) => {
    if (autoByOrderId.has(order.id)) return [];
    const legacy = legacyByOrderId.get(order.id) || [];
    if (legacy.length === 0) return [];
    const row = legacy[0];
    const total = Math.max(0, Number(order.orderValue) || 0);
    const cancelled = order.status === "Cancelled";
    const legacyCleared = row.status === "Cleared & Deposited";
    const collected = cancelled
      ? 0
      : legacyCleared
        ? Math.min(total, Math.max(0, Number(row.amountCollected) || 0))
        : total;
    const due = 0;
    const status = cancelled
      ? "Bounced / Rejected"
      : legacyCleared
        ? "Cleared & Deposited"
        : "Pending Vault Clearance";
    return [{
      order,
      legacy: row,
      duplicateLegacyCount: legacy.length,
      total,
      collected,
      due,
      status,
      legacyTotal: Number(row.totalInvoiceAmount) || 0,
      legacyCollected: Number(row.amountCollected) || 0,
      legacyStatus: row.status,
    }];
  });

  const convertedOrderIds = new Set(conversions.map((row) => row.order.id));
  const missing = orders.filter(
    (order) =>
      !autoByOrderId.has(order.id) &&
      !convertedOrderIds.has(order.id) &&
      !automaticRows.some((row) => row.receiptNo === invoiceReceiptNumber(order))
  );

  console.log({
    mode: apply ? "apply" : "preview",
    orders: orders.length,
    automaticRows: automaticRows.length,
    legacyReceipts: legacyRows.length,
    legacyLinkedOrders: legacyByOrderId.size,
    ordersToConvertFromLegacy: conversions.length,
    ordersToCreate: missing.length,
    automaticRowsToNormalize: normalizations.length,
    multipleLegacyReceipts: conversions.filter((row) => row.duplicateLegacyCount > 1).length,
    sampleConversions: conversions.slice(0, 10).map((row) => ({
      orderNumber: row.order.orderNumber,
      legacyReceipt: row.legacy.receiptNo,
      legacyStatus: row.legacyStatus,
      orderValue: row.total,
      legacyInvoiceAmount: row.legacyTotal,
      legacyCollected: row.legacyCollected,
      newCollected: row.collected,
      newDue: row.due,
      newStatus: row.status,
    })),
    sampleCreates: missing.slice(0, 10).map((order) => ({
      orderNumber: order.orderNumber,
      invoiceNumber: order.invoiceNumber,
      status: order.status,
      orderValue: order.orderValue,
    })),
  });

  if (!apply) {
    console.log("Preview only. Re-run with --apply to convert legacy receipts, create missing invoice rows, and normalize existing rows.");
    return;
  }

  let converted = 0;
  for (const row of conversions) {
    const { order, legacy } = row;
    const codes = clientCodesByName.get(normalize(order.pharmacyName)) || [];
    const clientCode = legacy.clientCode || (codes.length === 1 ? codes[0] : null);
    await prisma.$transaction(async (tx) => {
      await tx.deliveryCollection.update({
        where: { id: legacy.id },
        data: {
          receiptNo: invoiceReceiptNumber(order),
          invoiceNo: order.invoiceNumber || order.orderNumber,
          orderId: order.id,
          clientCode,
          chemistName: order.pharmacyName,
          territoryId: order.territoryId,
          territory: order.territory,
          salesRepName: order.assignedMio,
          totalInvoiceAmount: row.total,
          amountCollected: row.collected,
          dueAmountRemaining: row.due,
          collectionDate: legacy.collectionDate || order.orderDate,
          status: row.status,
          notes: legacy.notes || `Migrated from legacy receipt ${legacy.receiptNo}.`,
        },
      });
    });
    converted++;
  }

  let created = 0;
  for (const order of missing) {
    const codes = clientCodesByName.get(normalize(order.pharmacyName)) || [];
    const clientCode = codes.length === 1 ? codes[0] : undefined;
    await prisma.$transaction(async (tx) => {
      await createInvoiceCollection(tx, order, clientCode);
    });
    created++;
  }

  let updated = 0;
  for (const { order, total, collected, due, status } of normalizations) {
    await prisma.deliveryCollection.updateMany({
      where: { orderId: order.id, receiptNo: invoiceReceiptNumber(order) },
      data: {
        invoiceNo: order.invoiceNumber || order.orderNumber,
        chemistName: order.pharmacyName,
        territoryId: order.territoryId,
        territory: order.territory,
        salesRepName: order.assignedMio,
        totalInvoiceAmount: total,
        amountCollected: collected,
        dueAmountRemaining: due,
        status,
      },
    });
    updated++;
  }

  console.log(`Converted ${converted} legacy receipt(s); created ${created} invoice register row(s); normalized ${updated} existing row(s).`);
}

main()
  .catch((error) => {
    console.error("Invoice collection backfill failed:", error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
