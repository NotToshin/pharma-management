import type { InventoryBatch, OrderLot, Prisma } from "@prisma/client";
import { AppError } from "../errors";
import { calculateFefoMeta } from "./inventoryService";
import { calendarTime } from "./lotDates";
import { mirrorBatchQuantity } from "./productBatchService";

type Tx = Prisma.TransactionClient;
type Line = { description: string; quantity: number };
const key = (s: string) => s.trim().toLowerCase();
function identity(b: InventoryBatch) {
  if (!b.skuCode.trim()) throw new AppError("Reconcile this batch's missing SKU before allocation.", 409);
  return JSON.stringify([b.productId ?? null, key(b.skuCode), key(b.brandName), key(b.genericName)]);
}

function totals(lines: Line[]) {
  const map = new Map<string, number>();
  for (const line of lines) {
    const name = key(line.description);
    if (!name || !Number.isSafeInteger(line.quantity) || line.quantity <= 0) {
      throw new AppError("Each stock line needs a product and a positive whole quantity", 400);
    }
    map.set(name, (map.get(name) || 0) + line.quantity);
  }
  return map;
}

// Keep allocations for unchanged units. Returns unwind the most recent issues first.
export async function reconcileLots(tx: Tx, before: Line[], after: Line[], saved: OrderLot[] = []) {
  const old = totals(before);
  const wanted = totals(after);
  const changes = new Map<string, number>();
  for (const name of new Set([...old.keys(), ...wanted.keys()])) {
    const delta = (wanted.get(name) || 0) - (old.get(name) || 0);
    if (delta) changes.set(name, delta);
  }
  if (!changes.size) return saved;
  const lots = saved.map(row => ({ ...row }));
  const history = totals(lots);
  if (old.size !== history.size || [...old].some(([name, qty]) => history.get(name) !== qty)) {
    throw new AppError("This order has no batch allocation history matching its lines. Reconcile stock before changing quantities.", 409);
  }

  const requested = [...changes].filter(([,delta]) => delta > 0).map(([name]) => name);
  const returning = lots.filter(l => (changes.get(l.description) || 0) < 0);
  const batches = await tx.inventoryBatch.findMany({
    where: { OR: [
      ...requested.flatMap(name => [
        { brandName: { equals: name, mode: "insensitive" as const } },
        { skuCode: { equals: name, mode: "insensitive" as const } },
      ]),
      ...(returning.length ? [{ id: { in: returning.map(l => l.batchId) } }] : []),
    ] },
  });
  const available = new Map(batches.map(b => [b.id, b.availableUnits]));
  for (let i = lots.length - 1; i >= 0; i--) {
    const lot = lots[i];
    const delta = changes.get(lot.description) || 0;
    if (delta >= 0) continue;
    const batch = batches.find(b => b.id === lot.batchId);
    if (!batch || batch.batchNumber !== lot.batchNumber || identity(batch) !== lot.productKey) {
      throw new AppError("Original lot missing or changed. Reconcile the order before returning stock.", 409);
    }
    const units = Math.min(-delta, lot.quantity);
    available.set(batch.id, available.get(batch.id)! + units);
    lot.quantity -= units;
    changes.set(lot.description, delta + units);
  }

  for (const name of requested) {
    let needed = changes.get(name)!;
    const matches = batches.filter(b => key(b.brandName) === name || key(b.skuCode) === name);
    const identities = new Set(matches.map(identity));
    for (const l of saved) if (l.description === name) identities.add(l.productKey);
    if (identities.size > 1) throw new AppError("Ambiguous product: " + name + ". Select its exact SKU.", 409);
    const candidates = matches.filter(b => {
      const meta = calculateFefoMeta(b.expiryDate, b.warehouseBin.trim());
      return Number.isFinite(calendarTime(b.expiryDate)) && !meta.isExpired && !meta.isQuarantined;
    }).sort((a,b) => calendarTime(a.expiryDate) - calendarTime(b.expiryDate) || a.id.localeCompare(b.id));
    for (const batch of candidates) {
      const count = available.get(batch.id)!;
      if (count <= 0) continue;
      const quantity = Math.min(count, needed);
      available.set(batch.id, count - quantity);
      lots.push({ description: name, quantity, batchId: batch.id, batchNumber: batch.batchNumber, productKey: identity(batch) });
      needed -= quantity;
      if (!needed) break;
    }
    if (needed) throw new AppError("Insufficient stock for " + name + ". Check the exact product, expiry and quarantine status.", 409);
  }

  for (const batch of batches) {
    const difference = available.get(batch.id)! - batch.availableUnits;
    if (!difference) continue;
    const updated = await tx.inventoryBatch.update({
      where: { id: batch.id },
      data: { availableUnits: difference < 0 ? { decrement: -difference } : { increment: difference } },
    });
    if (updated.availableUnits < 0) throw new AppError("Stock changed. Please retry.", 409);
    await mirrorBatchQuantity(tx, updated.id, updated.availableUnits);
  }
  return lots.filter(l => l.quantity > 0);
}
