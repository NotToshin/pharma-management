import type { Prisma } from "@prisma/client";
import prisma from "../utils/prisma";

export const normalizeAssignment = (value?: string | null) =>
  (value || "").trim().replace(/\s+/g, " ").toLowerCase();

const assignedName = (value?: string | null) => {
  const normalized = normalizeAssignment(value);
  return normalized && !["general mio", "unassigned", "n/a"].includes(normalized)
    ? value?.trim() || null
    : null;
};

/** Placeholder order/client owners are not real MIOs. */
export const assignedOwnerName = assignedName;

export const loadOrderAttributionSources = async (
  db: Prisma.TransactionClient = prisma
) => {
  const [clients, allocations, targets] = await Promise.all([
    db.client.findMany({
      select: { pharmacyName: true, territoryId: true, territory: true, assignedMio: true },
    }),
    db.mioZoneAllocation.findMany({
      select: {
        id: true,
        mioName: true,
        employeeId: true,
        phone: true,
        division: true,
        territoryId: true, territory: true,
        allocatedZone: true,
      },
    }),
    db.territoryTarget.findMany({
      select: { territoryId: true, territory: true, mioName: true, fiscalYear: true },
    }),
  ]);
  return { clients, allocations, targets };
};

/**
 * Loads only the owners that can attribute one order. The full source scan is
 * reserved for list/stats enrichment; creation must not read every client,
 * allocation, and target while it holds an interactive transaction.
 */
export const loadOrderAttributionForTerritory = async (
  db: Prisma.TransactionClient,
  territory: { territoryId: string | null; territory: string }
) => {
  const name = territory.territory.trim();
  if (!territory.territoryId && !name) {
    return { allocations: [], targets: [] };
  }

  const where = territory.territoryId
    ? { OR: [
        { territoryId: territory.territoryId },
        { AND: [
          { OR: [{ territoryId: null }, { territoryId: { isSet: false } }] },
          { territory: { equals: name, mode: "insensitive" as const } },
        ] },
      ] }
    : { territory: { equals: name, mode: "insensitive" as const } };

  const [allocations, targets] = await Promise.all([
    db.mioZoneAllocation.findMany({
      where,
      select: {
        id: true,
        mioName: true,
        employeeId: true,
        phone: true,
        division: true,
        territoryId: true, territory: true,
        allocatedZone: true,
      },
    }),
    db.territoryTarget.findMany({
      where,
      select: { territoryId: true, territory: true, mioName: true, fiscalYear: true },
    }),
  ]);
  return { allocations, targets };
};

type AttributionSources = Awaited<ReturnType<typeof loadOrderAttributionSources>>;

// Explicit order assignments take precedence. Legacy placeholder assignments may
// use a client or a unique territory owner, but must never credit multiple MIOs.
export const resolveOrderMio = (
  order: { assignedMio?: string | null; territory?: string | null; territoryId?: string | null; pharmacyName: string },
  sources: AttributionSources
): string | null => {
  const explicit = assignedName(order.assignedMio);
  if (explicit) return explicit;

  const territory = normalizeAssignment(order.territory);
  const sameTerritory = (row: { territoryId?: string | null; territory?: string | null }) =>
    order.territoryId && row.territoryId ? order.territoryId === row.territoryId : normalizeAssignment(row.territory) === territory;
  const uniqueNames = (names: Array<string | null | undefined>) => {
    const result = new Map<string, string>();
    for (const name of names) {
      const assigned = assignedName(name);
      if (assigned) result.set(normalizeAssignment(assigned), assigned);
    }
    return result;
  };
  const onlyName = (names: Map<string, string>) =>
    names.size === 1 ? names.values().next().value ?? null : null;

  const clientOwners = uniqueNames(sources.clients
    .filter((client) =>
      normalizeAssignment(client.pharmacyName) === normalizeAssignment(order.pharmacyName) &&
      (order.territoryId && client.territoryId ? sameTerritory(client) : !territory || !client.territory || sameTerritory(client)))
    .map((client) => client.assignedMio));
  if (clientOwners.size) return onlyName(clientOwners);
  if (!territory && !order.territoryId) return null;

  const allocatedOwners = uniqueNames(sources.allocations
    .filter((allocation) => sameTerritory(allocation))
    .map((allocation) => allocation.mioName));
  if (allocatedOwners.size) return onlyName(allocatedOwners);

  return onlyName(uniqueNames(sources.targets
    .filter((target) => sameTerritory(target))
    .map((target) => target.mioName)));
};
