import "dotenv/config";
import { PrismaClient } from "@prisma/client";
import {
  createInvoiceCollection,
  invoiceReceiptNumber,
} from "../src/services/invoiceCollection";

const prisma = new PrismaClient();
const apply = process.argv.includes("--apply");
const normalize = (value: string) => value.trim().toLowerCase();

async function main() {
  const [orders, automaticRows, clients, legacyRows] = await Promise.all([
    prisma.order.findMany({ orderBy: { createdAt: "asc" } }),
    prisma.deliveryCollection.findMany({
      where: { receiptNo: { startsWith: "AKP-INV-" } },
      select: {
        id: true,
        receiptNo: true,
        orderId: true,
        status: true,
        totalInvoiceAmount: true,
        amountCollected: true,
      },
    }),
    prisma.client.findMany({ select: { pharmacyName: true, clientCode: true } }),
    prisma.deliveryCollection.count({
      where: { receiptNo: { startsWith: "AKP-COL-" } },
    }),
  ]);

  const clientCodesByName = new Map<string, string[]>();
  for (const client of clients) {
    if (!client.clientCode) continue;
    const key = normalize(client.pharmacyName);
    const codes = clientCodesByName.get(key) || [];
    codes.push(client.clientCode);
    clientCodesByName.set(key, codes);
  }

  const autoByOrderId = new Map(
    automaticRows
      .filter((row) => row.orderId)
      .map((row) => [row.orderId as string, row])
  );
  const autoByReceipt = new Set(automaticRows.map((row) => row.receiptNo));

  const missing = orders.filter(
    (order) => !autoByOrderId.has(order.id) && !autoByReceipt.has(invoiceReceiptNumber(order))
  );

  const normalizations = orders.flatMap((order) => {
    const row = autoByOrderId.get(order.id);
    if (!row) return [];
    const amount = Math.max(0, Number(order.orderValue) || 0);
    const cancelled = order.status === "Cancelled";
    const needsUpdate =
      Math.abs(Number(row.totalInvoiceAmount) - amount) > 0.009 ||
      Math.abs(Number(row.amountCollected) - (cancelled ? 0 : amount)) > 0.009 ||
      (cancelled && row.status !== "Bounced / Rejected");
    return needsUpdate ? [{ order, row, amount, cancelled }] : [];
  });

  console.log({
    mode: apply ? "apply" : "preview",
    orders: orders.length,
    automaticRows: automaticRows.length,
    missingAutomaticRows: missing.length,
    rowsToNormalize: normalizations.length,
    legacyDueReceipts: legacyRows,
    legacyNote: "AKP-COL-* rows are legacy due receipts and are excluded from the new invoice register.",
    sample: missing.slice(0, 10).map((order) => {
      const codes = clientCodesByName.get(normalize(order.pharmacyName)) || [];
      return {
        orderNumber: order.orderNumber,
        invoiceNumber: order.invoiceNumber,
        status: order.status,
        orderValue: order.orderValue,
        clientCode: codes.length === 1 ? codes[0] : null,
      };
    }),
  });

  if (!apply) {
    console.log("Preview only. Re-run with --apply to create/normalize invoice register rows.");
    return;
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
  for (const { order, amount, cancelled } of normalizations) {
    await prisma.deliveryCollection.updateMany({
      where: { orderId: order.id, receiptNo: invoiceReceiptNumber(order) },
      data: {
        invoiceNo: order.invoiceNumber || order.orderNumber,
        chemistName: order.pharmacyName,
        territoryId: order.territoryId,
        territory: order.territory,
        salesRepName: order.assignedMio,
        totalInvoiceAmount: amount,
        amountCollected: cancelled ? 0 : amount,
        dueAmountRemaining: 0,
        ...(cancelled ? { status: "Bounced / Rejected" } : {}),
      },
    });
    updated++;
  }

  console.log(`Created ${created} invoice register row(s); normalized ${updated} existing row(s).`);
}

main()
  .catch((error) => {
    console.error("Invoice collection backfill failed:", error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
