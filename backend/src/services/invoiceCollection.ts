import type { Order, Prisma } from "@prisma/client";

// One permanent register entry per sales order. The invoice amount is the
// amount that will be deposited when the row is settled.
export const invoiceReceiptNumber = (order: Pick<Order, "orderNumber">) => `AKP-INV-${order.orderNumber}`;

const invoiceAmount = (order: Pick<Order, "orderValue">) =>
  Math.max(0, Number(order.orderValue) || 0);

export async function createInvoiceCollection(tx: Prisma.TransactionClient, order: Order, clientCode?: string) {
  const amount = invoiceAmount(order);
  return tx.deliveryCollection.create({
    data: {
      receiptNo: invoiceReceiptNumber(order), invoiceNo: order.invoiceNumber || order.orderNumber,
      orderId: order.id, clientCode: clientCode || null, chemistName: order.pharmacyName,
      territoryId: order.territoryId, territory: order.territory, salesRepName: order.assignedMio,
      totalInvoiceAmount: order.status === "Cancelled" ? 0 : amount, amountCollected: order.status === "Cancelled" ? 0 : amount, dueAmountRemaining: 0,
      collectionDate: order.orderDate, paymentMethod: "Cash",
      status: order.status === "Cancelled" ? "Bounced / Rejected" : "Pending Vault Clearance",
      notes: "Automatically registered from sales order. Awaiting bank/cash settlement.",
    },
  });
}

export async function syncInvoiceCollection(tx: Prisma.TransactionClient, order: Order) {
  const existing = await tx.deliveryCollection.findFirst({
    where: { receiptNo: invoiceReceiptNumber(order), orderId: order.id },
    select: { status: true },
  });
  if (!existing) return;

  const identity = {
    invoiceNo: order.invoiceNumber || order.orderNumber,
    chemistName: order.pharmacyName,
    territoryId: order.territoryId,
    territory: order.territory,
    salesRepName: order.assignedMio,
  };

  if (existing.status === "Cleared & Deposited") {
    // Deposited invoices keep their settled amount. Order value/pharmacy edits
    // are blocked before this sync; identity metadata can still be corrected.
    await tx.deliveryCollection.updateMany({
      where: { receiptNo: invoiceReceiptNumber(order), orderId: order.id },
      data: identity,
    });
    return;
  }

  const amount = invoiceAmount(order);
  const cancelled = order.status === "Cancelled";
  await tx.deliveryCollection.updateMany({
    where: { receiptNo: invoiceReceiptNumber(order), orderId: order.id },
    data: {
      ...identity,
      totalInvoiceAmount: cancelled ? 0 : amount,
      amountCollected: cancelled ? 0 : amount,
      dueAmountRemaining: 0,
      ...(cancelled ? { status: "Bounced / Rejected" } : {}),
    },
  });
}
