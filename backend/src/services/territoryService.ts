import prisma from "../utils/prisma";
import { AppError } from "../errors";
import { auditLogService } from "./auditLogService";
import type { Prisma } from "@prisma/client";
import type { TerritoryInput, TerritoryQuery } from "../validations/territoryValidation";
import { createPaginationMeta } from "../utils/paginationHelper";

// Null and absent ObjectIds are distinct in MongoDB. Legacy labels must be
// checked too, so deleting or renaming a master cannot orphan those records.
function assignmentWhere(id: string, name: string) {
  return { OR: [
    { territoryId: id },
    { AND: [
      { OR: [{ territoryId: null }, { territoryId: { isSet: false } }] },
      { territory: { equals: name, mode: "insensitive" as const } },
    ] },
  ] };
}

function doctorAssignmentWhere(id: string, name: string): Prisma.DoctorWhereInput {
  return { OR: [assignmentWhere(id, name), {
    AND: [
      { OR: [{ territoryId: null }, { territoryId: { isSet: false } }] },
      { OR: [{ territory: null }, { territory: "" }, { territory: { isSet: false } }] },
      { OR: [
        { territoryAndMio: { equals: name, mode: "insensitive" } },
        { territoryAndMio: { startsWith: `${name} / `, mode: "insensitive" } },
      ] },
    ],
  }] };
}

const TERRITORY_USAGE_LABELS = {
  clients: "clients",
  orders: "sales orders",
  collections: "collections",
  staff: "staff records",
  doctors: "doctors",
  visitLogs: "doctor visit logs",
  wholesalers: "wholesalers",
  systemUsers: "system users",
  zoneAllocations: "MIO zone allocations",
  targets: "territory targets",
} as const;

type TerritoryUsageKey = keyof typeof TERRITORY_USAGE_LABELS;

export interface TerritoryUsageSummary {
  total: number;
  breakdown: Array<{ key: TerritoryUsageKey; label: string; count: number }>;
}

const TERRITORY_USAGE_KEYS = Object.keys(TERRITORY_USAGE_LABELS) as TerritoryUsageKey[];

function emptyUsageCounts(): Record<TerritoryUsageKey, number> {
  return {
    clients: 0, orders: 0, collections: 0, staff: 0, doctors: 0,
    visitLogs: 0, wholesalers: 0, systemUsers: 0, zoneAllocations: 0, targets: 0,
  };
}

function buildUsageSummary(counts: Record<TerritoryUsageKey, number>): TerritoryUsageSummary {
  const breakdown = TERRITORY_USAGE_KEYS
    .map(key => ({ key, label: TERRITORY_USAGE_LABELS[key], count: counts[key] }))
    .filter(item => item.count > 0);
  return {
    total: breakdown.reduce((sum, item) => sum + item.count, 0),
    breakdown,
  };
}

function describeUsage(usage: TerritoryUsageSummary): string {
  const parts = usage.breakdown.map(item => {
    const singular = item.label.replace(/s$/, "");
    return `${item.count} ${item.count === 1 ? singular : item.label}`;
  });
  const summary = parts.length > 1
    ? `${parts.slice(0, -1).join(", ")}, and ${parts[parts.length - 1]}`
    : parts[0] || "linked records";
  return `This territory is used by ${summary}. Set it to Inactive instead.`;
}

async function countTerritoryUsage(
  db: Prisma.TransactionClient,
  territory: { id: string; name: string }
): Promise<TerritoryUsageSummary> {
  const where = assignmentWhere(territory.id, territory.name);
  const [clients, orders, collections, staff, doctors, visitLogs, wholesalers, systemUsers, zoneAllocations, targets] =
    await Promise.all([
      db.client.count({ where }),
      db.order.count({ where }),
      db.deliveryCollection.count({ where }),
      db.staff.count({ where }),
      db.doctor.count({ where: doctorAssignmentWhere(territory.id, territory.name) }),
      db.doctorVisitLog.count({ where }),
      db.wholesaler.count({ where }),
      db.systemUser.count({ where }),
      db.mioZoneAllocation.count({ where }),
      db.territoryTarget.count({ where }),
    ]);
  return buildUsageSummary({
    clients, orders, collections, staff, doctors,
    visitLogs, wholesalers, systemUsers, zoneAllocations, targets,
  });
}

async function countPageUsage(
  rows: Array<{ id: string; name: string }>
): Promise<Map<string, TerritoryUsageSummary>> {
  const summaryById = new Map<string, TerritoryUsageSummary>();
  if (rows.length === 0) return summaryById;

  const counts = new Map(rows.map(row => [row.id, emptyUsageCounts()]));
  const ids = new Set(rows.map(row => row.id));
  const where = { OR: rows.map(row => assignmentWhere(row.id, row.name)) };
  const doctorWhere = { OR: rows.map(row => doctorAssignmentWhere(row.id, row.name)) };
  const select = { territoryId: true, territory: true } as const;

  const [clients, orders, collections, staff, doctors, visitLogs, wholesalers, systemUsers, zoneAllocations, targets] =
    await Promise.all([
      prisma.client.findMany({ where, select }),
      prisma.order.findMany({ where, select }),
      prisma.deliveryCollection.findMany({ where, select }),
      prisma.staff.findMany({ where, select }),
      prisma.doctor.findMany({ where: doctorWhere, select: { ...select, territoryAndMio: true } }),
      prisma.doctorVisitLog.findMany({ where, select }),
      prisma.wholesaler.findMany({ where, select }),
      prisma.systemUser.findMany({ where, select }),
      prisma.mioZoneAllocation.findMany({ where, select }),
      prisma.territoryTarget.findMany({ where, select }),
    ]);

  const add = (key: TerritoryUsageKey, record: { territoryId?: string | null; territory?: string | null }) => {
    if (record.territoryId && ids.has(record.territoryId)) {
      const rowCounts = counts.get(record.territoryId);
      if (rowCounts) rowCounts[key] += 1;
      return;
    }
    const label = record.territory?.toLowerCase();
    if (!label) return;
    for (const row of rows) {
      if (row.name.toLowerCase() === label) {
        const rowCounts = counts.get(row.id);
        if (rowCounts) rowCounts[key] += 1;
      }
    }
  };

  const addDoctor = (record: {
    territoryId?: string | null;
    territory?: string | null;
    territoryAndMio?: string | null;
  }) => {
    if (record.territoryId && ids.has(record.territoryId)) {
      const rowCounts = counts.get(record.territoryId);
      if (rowCounts) rowCounts.doctors += 1;
      return;
    }
    const label = record.territory?.toLowerCase();
    if (label) {
      for (const row of rows) {
        if (row.name.toLowerCase() === label) {
          const rowCounts = counts.get(row.id);
          if (rowCounts) rowCounts.doctors += 1;
        }
      }
      return;
    }
    const combined = record.territoryAndMio?.toLowerCase();
    if (!combined) return;
    for (const row of rows) {
      const name = row.name.toLowerCase();
      if (combined === name || combined.startsWith(`${name} / `)) {
        const rowCounts = counts.get(row.id);
        if (rowCounts) rowCounts.doctors += 1;
      }
    }
  };

  for (const record of clients) add("clients", record);
  for (const record of orders) add("orders", record);
  for (const record of collections) add("collections", record);
  for (const record of staff) add("staff", record);
  for (const record of doctors) addDoctor(record);
  for (const record of visitLogs) add("visitLogs", record);
  for (const record of wholesalers) add("wholesalers", record);
  for (const record of systemUsers) add("systemUsers", record);
  for (const record of zoneAllocations) add("zoneAllocations", record);
  for (const record of targets) add("targets", record);

  for (const row of rows) {
    summaryById.set(row.id, buildUsageSummary(counts.get(row.id)!));
  }
  return summaryById;
}

export const territoryService = {
  async getAllTerritories() {
    return prisma.territory.findMany({ orderBy: { name: "asc" } });
  },

  /** Minimal picker payload used by assignment dropdowns across modules. */
  async getTerritoryOptions() {
    return prisma.territory.findMany({
      select: { id: true, name: true, division: true, status: true },
      orderBy: { name: "asc" },
    });
  },

  async listTerritories(query: TerritoryQuery = {}) {
    const search = query.search || query.searchTerm;
    const division = query.division?.trim();
    const divisionWhere: Prisma.TerritoryWhereInput | undefined =
      division && division.toLowerCase() !== "all"
        ? division.toLowerCase() === "general division"
          ? { OR: [
              { division: { equals: "General Division", mode: "insensitive" } },
              { division: null },
              { division: "" },
              { division: { isSet: false } },
            ] }
          : { division: { equals: division, mode: "insensitive" } }
        : undefined;
    const where: Prisma.TerritoryWhereInput = {
      ...(search ? { OR: [
        { name: { contains: search, mode: "insensitive" } },
        { division: { contains: search, mode: "insensitive" } },
      ] } : {}),
      ...(query.status && query.status !== "all" ? { status: query.status } : {}),
      ...(divisionWhere ? { AND: [divisionWhere] } : {}),
    };
    const limit = typeof query.limit === "number" ? query.limit : 0;
    const total = await prisma.territory.count({ where });
    const page = limit ? Math.min(query.page || 1, Math.max(1, Math.ceil(total / limit))) : 1;
    const data = await prisma.territory.findMany({
      where,
      orderBy: [{ [query.sortBy || "name"]: query.sortOrder || "asc" }, { id: "asc" }],
      ...(limit ? { skip: (page - 1) * limit, take: limit } : {}),
    });
    const meta = createPaginationMeta(total, { page, limit });
    if (query.includeUsage === "true") {
      const usageById = await countPageUsage(data);
      return {
        data: data.map(row => ({
          ...row,
          usage: usageById.get(row.id) ?? buildUsageSummary(emptyUsageCounts()),
        })),
        meta,
      };
    }
    return { data, meta };
  },

  async updateTerritory(id: string, input: TerritoryInput) {
    const { before, updated } = await prisma.$transaction(async tx => {
      const before = await tx.territory.findUnique({ where: { id } });
      if (!before) throw new AppError("Territory not found", 404);
      const name = input.name.trim();
      const duplicate = await tx.territory.findFirst({ where: {
        id: { not: id }, name: { equals: name, mode: "insensitive" },
      } });
      if (duplicate) throw new AppError(`Territory '${name}' already exists`, 400);
      const division = input.division?.trim() || "General Division";
      const updated = await tx.territory.update({ where: { id }, data: { name, division, status: input.status } });
      const where = assignmentWhere(id, before.name);
      if (before.name !== name) {
        // Existing name-based imports are linked as their label is updated.
        const data = { territoryId: id, territory: name };
        await Promise.all([
          tx.systemUser.updateMany({ where, data }),
          tx.staff.updateMany({ where, data }),
          tx.client.updateMany({ where, data }),
          tx.order.updateMany({ where, data }),
          tx.deliveryCollection.updateMany({ where, data }),
          tx.wholesaler.updateMany({ where, data }),
          tx.doctorVisitLog.updateMany({ where, data }),
          tx.territoryTarget.updateMany({ where, data }),
        ]);
        const doctors = await tx.doctor.findMany({
          where: doctorAssignmentWhere(id, before.name), select: { id: true, territoryAndMio: true },
        });
        for (const doctor of doctors) {
          const combined = doctor.territoryAndMio.trim();
          const suffix = combined.toLowerCase().startsWith(`${before.name.toLowerCase()} / `)
            ? combined.slice(before.name.length) : combined.startsWith("MIO:") ? ` / ${combined}` : "";
          await tx.doctor.update({ where: { id: doctor.id }, data: { ...data, territoryAndMio: `${name}${suffix}` } });
        }
      }
      if (before.name !== name || before.division !== division) {
        await tx.mioZoneAllocation.updateMany({ where, data: { territoryId: id, territory: name, division } });
      }
      return { before, updated };
    });
    await auditLogService.recordAuditEvent({
      module: "Field Force", actionType: "Territory Updated", severity: "Routine",
      entityTarget: `${updated.name} (${updated.division})`, entityType: "Territory", entityId: id,
      changeSummary: `Updated master sales territory '${before.name}' to '${updated.name}' (${updated.status}).`,
      priorPayload: before, newPayload: updated, reasonForChange: "Territory master maintenance.",
    });
    return updated;
  },

  async deleteTerritory(id: string) {
    const deleted = await prisma.$transaction(async tx => {
      const existing = await tx.territory.findUnique({ where: { id } });
      if (!existing) throw new AppError("Territory not found", 404);
      const usage = await countTerritoryUsage(tx, existing);
      if (usage.total > 0) {
        throw new AppError(describeUsage(usage), 409);
      }
      return tx.territory.delete({ where: { id } });
    });
    await auditLogService.recordAuditEvent({
      module: "Field Force", actionType: "Territory Deleted", severity: "Routine",
      entityTarget: `${deleted.name} (${deleted.division})`, entityType: "Territory", entityId: id,
      changeSummary: `Deleted unused master sales territory '${deleted.name}'.`,
      priorPayload: deleted, reasonForChange: "Territory master maintenance.",
    });
    return deleted;
  },

  async createTerritory(data: { name: string; division?: string; status?: string }) {
    const trimmedName = data.name.trim();
    if (!trimmedName) {
      throw new AppError("Territory name is required", 400);
    }

    const existing = await prisma.territory.findFirst({
      where: { name: { equals: trimmedName, mode: "insensitive" } },
    });
    if (existing) {
      throw new AppError(`Territory '${trimmedName}' already exists`, 400);
    }

    const created = await prisma.territory.create({
      data: {
        name: trimmedName,
        division: data.division?.trim() || "General Division",
        status: data.status?.trim() || "Active",
      },
    });

    await auditLogService.recordAuditEvent({
      module: "Field Force",
      actionType: "Territory Created",
      severity: "Routine",
      entityTarget: `${created.name} (${created.division})`,
      entityType: "Territory",
      entityId: created.id,
      changeSummary: `Created master sales territory '${created.name}' under division '${created.division}'.`,
      newPayload: created,
      reasonForChange: "Sales territory master boundary creation.",
    });

    return created;
  },
};
