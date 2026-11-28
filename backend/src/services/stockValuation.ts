import prisma from "../utils/prisma";

export function roundMoney(value: number) {
  return Math.round((Number(value) + Number.EPSILON) * 100) / 100;
}

/** Spread a purchase-order discount across the line unit cost. Tax is left out of stock value. */
export function discountedUnitCost(gross: number, subtotal: number, discount: number) {
  const price = Math.max(0, Number(gross) || 0);
  const base = Number(subtotal) || 0;
  const off = Math.max(0, Number(discount) || 0);
  if (base <= 0 || off <= 0) return roundMoney(price);
  const factor = Math.max(0, (base - off) / base);
  return roundMoney(price * factor);
}

/**
 * Use the discounted purchase cost when the stored batch price is still the
 * pre-discount line cost. A price that was already net, or edited afterwards, stays as stored.
 */
export function applyStoredOrDiscountedPrice(
  stored: number,
  gross: number | null,
  subtotal: number,
  discount: number
) {
  const price = roundMoney(Math.max(0, Number(stored) || 0));
  if (gross == null || discount <= 0 || subtotal <= 0) return price;
  const list = roundMoney(Math.max(0, gross));
  const net = discountedUnitCost(list, subtotal, discount);
  if (Math.abs(price - list) < 0.02) return net;
  return price;
}

type BatchIdentity = {
  id: string;
  brandName: string;
  skuCode: string;
  unitPrice: number;
};

export async function discountedPricesForBatches<T extends BatchIdentity>(batches: T[]) {
  const prices = new Map<string, number>();
  for (const batch of batches) {
    prices.set(batch.id, roundMoney(Math.max(0, Number(batch.unitPrice) || 0)));
  }
  if (batches.length === 0) return prices;

  const lots = await prisma.productBatch.findMany({
    where: { purchaseOrderId: { not: null } },
    select: {
      inventoryBatchId: true,
      purchaseOrderId: true,
      purchasePrice: true,
    },
  });
  const poIds = [
    ...new Set(lots.map((lot) => lot.purchaseOrderId).filter((id): id is string => Boolean(id))),
  ];
  if (poIds.length === 0) return prices;

  const orders = await prisma.purchaseOrder.findMany({
    where: { id: { in: poIds }, discountBDT: { gt: 0 } },
    select: { id: true, subtotalBDT: true, discountBDT: true, items: true },
  });
  const ordersById = new Map(orders.map((order) => [order.id, order]));
  const lotsByInventoryId = new Map<string, typeof lots>();
  for (const lot of lots) {
    if (!lot.inventoryBatchId || !lot.purchaseOrderId) continue;
    const list = lotsByInventoryId.get(lot.inventoryBatchId) || [];
    list.push(lot);
    lotsByInventoryId.set(lot.inventoryBatchId, list);
  }

  for (const batch of batches) {
    const stored = prices.get(batch.id) ?? 0;
    const links = lotsByInventoryId.get(batch.id) || [];
    for (const lot of links) {
      const order = lot.purchaseOrderId ? ordersById.get(lot.purchaseOrderId) : undefined;
      if (!order) continue;
      const item = order.items.find((line) => {
        const drug = (line.drugName || "").trim().toLowerCase();
        const sku = (line.skuCode || "").trim().toLowerCase();
        const brand = batch.brandName.trim().toLowerCase();
        const batchSku = batch.skuCode.trim().toLowerCase();
        return drug === brand || (sku !== "" && sku === batchSku);
      });
      const gross = item ? Number(item.unitCostBDT) : Number(lot.purchasePrice) || null;
      const resolved = applyStoredOrDiscountedPrice(
        stored,
        gross,
        Number(order.subtotalBDT) || 0,
        Number(order.discountBDT) || 0
      );
      prices.set(batch.id, resolved);
      if (resolved !== stored) break;
    }
  }

  return prices;
}
