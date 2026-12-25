import { resolveTerritoryAssignment, hasTerritoryAssignment } from "./territoryAssignment";
import prisma from "../utils/prisma";
import { AppError } from "../errors";
import { auditLogService } from "./auditLogService";
import type { Prisma } from "@prisma/client";
import {
  assignedOwnerName,
  loadOrderAttributionSources,
  normalizeAssignment,
  resolveOrderMio,
} from "./orderAttributionService";
import { territoryService } from "./territoryService";
import {
  DataScope,
  UNRESTRICTED_SCOPE,
  assertOwnsRow,
} from "./dataScopeService";
import { currentFiscalYearLabel, fiscalYearNumber } from "../utils/fiscalYear";
import type { QueryTerritoryTargetInput } from "../validations/territoryTargetValidation";

const REALIZED_ORDER_STATUSES = new Set(["delivered & invoiced", "settled"]);
const GROUP_KEY_SEPARATOR = "::";

const cleanMioName = (value: string) => value.trim().replace(/\s+/g, " ");
const formatCurrency = (value: number) => `৳${value.toLocaleString("en-IN")}`;

const statusForRate = (rate: number): "Surpassed" | "On Track" | "Behind" => {
  if (rate >= 100) return "Surpassed";
  if (rate >= 90) return "On Track";
  return "Behind";
};

const parseOrderDate = (value?: string | Date | null): Date | null => {
  if (!value) return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;

  const raw = String(value).trim();
  if (!raw) return null;

  const iso = raw.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) {
    const parsed = new Date(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]));
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }

  const dmy = raw.match(/^(\d{1,2})[\/-](\d{1,2})[\/-](\d{4})/);
  if (dmy) {
    const parsed = new Date(Number(dmy[3]), Number(dmy[2]) - 1, Number(dmy[1]));
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }

  const parsed = new Date(raw);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
};

const orderFiscalYear = (order: {
  orderDate?: string | null;
  createdAt?: Date | null;
}): number | null => {
  const date = parseOrderDate(order.orderDate) || parseOrderDate(order.createdAt);
  return date ? date.getFullYear() : null;
};

const orderMatchesTargetTerritory = (
  order: { territory?: string | null; territoryId?: string | null },
  target: { territory?: string | null; territoryId?: string | null }
): boolean => {
  const orderTerritory = normalizeAssignment(order.territory);
  const targetTerritory = normalizeAssignment(target.territory);

  if (target.territoryId && order.territoryId) {
    return target.territoryId === order.territoryId;
  }
  // Legacy orders without a territory label remain attributable to the MIO's
  // quota; the group sum counts each order once even when several quotas match.
  if (!targetTerritory || !orderTerritory) return true;
  return targetTerritory === orderTerritory;
};

interface QuotaBase {
  id: string;
  territoryId: string | null;
  territoryRef: {
    id: string;
    name: string;
    division: string | null;
    status: string;
  } | null;
  territory: string;
  division: string | null;
  zone: string | null;
  mio: string;
  mioKey: string;
  empId: string | null;
  phone: string | null;
  fiscalYear: string;
  targetRaw: number;
  baselineAchievedRaw: number;
  target: string;
  notes: string | null;
  createdAt: Date;
  updatedAt: Date;
}

interface QuotaState extends QuotaBase {
  liveAchievedRaw: number;
  matchingOrdersCount: number;
}

interface QuotaItem extends QuotaBase {
  achievedRaw: number;
  achieved: string;
  rate: number;
  matchingOrdersCount: number;
}

interface MioGroupItem {
  id: string;
  mioKey: string;
  mio: string;
  territoryId: string | null;
  territoryRef: QuotaBase["territoryRef"];
  territory: string;
  territories: Array<{ id: string | null; name: string; division: string | null }>;
  quotas: QuotaItem[];
  quotaCount: number;
  empId: string | null;
  phone: string | null;
  division: string | null;
  divisions: string[];
  zone: string | null;
  targetRaw: number;
  achievedRaw: number;
  baselineAchievedRaw: number;
  target: string;
  achieved: string;
  rate: number;
  status: "Surpassed" | "On Track" | "Behind";
  fiscalYear: string;
  notes: string | null;
  matchingOrdersCount: number;
  createdAt: Date;
  updatedAt: Date;
}

export const territoryTargetService = {
  /**
   * Retrieves sales quota targets for MIOs with real-time database orders sync.
   *
   * The ledger is returned at MIO × fiscal-year granularity. Territory quotas
   * remain available in `quotas` for edit/delete actions, but a MIO is never
   * rendered twice just because they hold quotas in several territories.
   * Search, filter, sort, and pagination are all resolved on the server.
   */
  async getAllTargets(
    filters?: QueryTerritoryTargetInput,
    scope: DataScope = UNRESTRICTED_SCOPE
  ) {
    // Normalize historical names before scope and report filters. Never return
    // another officer's rows, even when a scoped account has no assigned name.
    const scopedMioName = scope.unrestricted ? null : normalizeAssignment(scope.mioName);
    const fiscalKey = (label: string) => String(fiscalYearNumber(label) ?? normalizeAssignment(label));

    // Pagination parsing (backward compatible: missing limit / "all" / "-1" => all rows)
    const page = Math.max(1, parseInt(filters?.page || "1", 10) || 1);
    const rawLimit = filters?.limit;
    const hasLimit =
      rawLimit !== undefined && rawLimit !== "" && rawLimit !== "all" && rawLimit !== "-1";
    const parsedLimit = hasLimit ? parseInt(rawLimit, 10) : 0;
    const limit = Number.isFinite(parsedLimit) && parsedLimit > 0 ? Math.min(500, parsedLimit) : 0;

    // Allowlisted sort fields; rate/achievedRaw/status are derived after enrichment.
    const allowedSortFields = [
      "territory",
      "mio",
      "targetRaw",
      "achievedRaw",
      "rate",
      "fiscalYear",
      "createdAt",
    ];
    const requestedSortBy = filters?.sortBy || "";
    const sortBy = allowedSortFields.includes(requestedSortBy) ? requestedSortBy : "territory";
    const sortOrder = filters?.sortOrder === "asc" ? "asc" : "desc";

    const [targets, orders, staffList, masterTerritories, attributionSources] = await Promise.all([
      prisma.territoryTarget.findMany({
        include: { territoryRef: true },
        orderBy: { createdAt: "asc" },
      }),
      // Orders are loaded without an owner pre-filter and scoped only after the
      // same fallback attribution used by administrators has resolved their MIO.
      // Filtering raw assignedMio first hid legacy "General MIO"/"Unassigned"
      // orders from the MIO's own achievement view.
      prisma.order.findMany({
        select: {
          id: true,
          orderNumber: true,
          territory: true,
          territoryId: true,
          assignedMio: true,
          pharmacyName: true,
          orderValue: true,
          status: true,
          orderDate: true,
          createdAt: true,
        },
      }),
      prisma.staff.findMany({
        select: {
          id: true,
          fullName: true,
          empId: true,
          department: true,
          role: { select: { name: true } },
          territory: true,
          phone: true,
          email: true,
        },
      }),
      prisma.territory.findMany({
        select: { name: true, division: true },
      }),
      loadOrderAttributionSources(),
    ]);

    const { allocations } = attributionSources;
    const attributedOrders = orders.map(order => {
      const orderYear = orderFiscalYear(order);
      const sources = { ...attributionSources, targets: attributionSources.targets.filter(t =>
        fiscalYearNumber(t.fiscalYear) === orderYear) };
      return { ...order, resolvedMio: normalizeAssignment(resolveOrderMio(order, sources)), orderYear };
    });
    const scopedOrders = scope.unrestricted
      ? attributedOrders
      : attributedOrders.filter(
          (order) => order.resolvedMio === normalizeAssignment(scope.mioName)
        );

    const realizedOrdersByMio = new Map<string, typeof attributedOrders>();
    for (const order of scopedOrders) {
      if (!order.resolvedMio) continue;
      if (!REALIZED_ORDER_STATUSES.has(normalizeAssignment(order.status))) continue;
      const group = realizedOrdersByMio.get(order.resolvedMio) || [];
      group.push(order);
      realizedOrdersByMio.set(order.resolvedMio, group);
    }

    // Lookup caches for enriching MIO records with real HR & Field Force details
    const staffByName = new Map<string, (typeof staffList)[0]>();
    staffList.forEach((s) => {
      if (s.fullName?.trim()) {
        staffByName.set(normalizeAssignment(s.fullName), s);
      }
    });

    const allocByName = new Map<string, (typeof allocations)[0]>();
    allocations.forEach((a) => {
      if (a.mioName?.trim()) {
        allocByName.set(normalizeAssignment(a.mioName), a);
      }
    });

    // Legacy target rows may not carry territoryId; resolve division by name so
    // the division filter still works for them.
    const divisionByName = new Map<string, string>();
    masterTerritories.forEach((territory) => {
      if (territory.name?.trim()) {
        divisionByName.set(
          normalizeAssignment(territory.name),
          (territory.division || "").trim()
        );
      }
    });

    const quotas: QuotaBase[] = targets.filter(t =>
      (scope.unrestricted || (!!scopedMioName && normalizeAssignment(t.mioName) === scopedMioName)) &&
      (!filters?.fiscalYear || filters.fiscalYear === "all" || fiscalKey(t.fiscalYear) === fiscalKey(filters.fiscalYear))
    ).map((target) => {
      const targetTerritoryLower = normalizeAssignment(target.territory);
      const targetMioLower = normalizeAssignment(target.mioName);
      const staffInfo = staffByName.get(targetMioLower);
      const allocInfo = allocByName.get(targetMioLower);
      const targetRaw = Number(target.targetAmount) || 0;
      const division =
        (target.territoryRef?.division || "").trim() ||
        divisionByName.get(targetTerritoryLower) ||
        (allocInfo?.division || "").trim() ||
        null;

      return {
        id: target.id,
        territoryId: target.territoryId || target.territoryRef?.id || null,
        territoryRef: target.territoryRef
          ? {
              id: target.territoryRef.id,
              name: target.territoryRef.name,
              division: target.territoryRef.division,
              status: target.territoryRef.status,
            }
          : null,
        territory: target.territory.trim(),
        division,
        zone: allocInfo?.allocatedZone || null,
        mio: cleanMioName(target.mioName),
        mioKey: targetMioLower,
        empId: staffInfo?.empId || allocInfo?.employeeId || null,
        phone: staffInfo?.phone || allocInfo?.phone || null,
        fiscalYear: target.fiscalYear.trim(),
        targetRaw,
        baselineAchievedRaw: Number(target.achievedAmount) || 0,
        target: formatCurrency(targetRaw),
        notes: target.notes || null,
        createdAt: target.createdAt,
        updatedAt: target.updatedAt,
      };
    });

    // Attribute against all quotas before slicing by division or territory.
    const visible = (q: QuotaBase) =>
      (!filters?.division || filters.division === "all" || normalizeAssignment(q.division || "General Division") === normalizeAssignment(filters.division)) &&
      (!filters?.territory || filters.territory === "all" || normalizeAssignment(q.territory) === normalizeAssignment(filters.territory));
    const groupKey = (mioKey: string, fiscalYear: string) =>
      `${mioKey}${GROUP_KEY_SEPARATOR}${fiscalKey(fiscalYear)}`;
    const allGroupKeys = new Set(
      quotas.map((quota) => groupKey(quota.mioKey, quota.fiscalYear))
    );

    const groupMap = new Map<
      string,
      { key: string; mioKey: string; fiscalYear: string; quotas: QuotaBase[] }
    >();
    for (const quota of quotas) {
      const key = groupKey(quota.mioKey, quota.fiscalYear);
      const existing = groupMap.get(key);
      if (existing) {
        existing.quotas.push(quota);
      } else {
        groupMap.set(key, {
          key,
          mioKey: quota.mioKey,
          fiscalYear: quota.fiscalYear,
          quotas: [quota],
        });
      }
    }

    const groups: MioGroupItem[] = [];
    for (const group of groupMap.values()) {
      const groupQuotas = [...group.quotas].sort(
        (a, b) => a.territory.localeCompare(b.territory) || a.id.localeCompare(b.id)
      );
      const allStates: QuotaState[] = groupQuotas.map((quota) => ({
        ...quota,
        liveAchievedRaw: 0,
        matchingOrdersCount: 0,
      }));
      const targetYear = fiscalYearNumber(group.fiscalYear);
      const seenOrderIds = new Set<string>();
      let liveAchievedRaw = 0;

      for (const order of realizedOrdersByMio.get(group.mioKey) || []) {
        if (seenOrderIds.has(order.id)) continue;
        if (targetYear === null || order.orderYear !== targetYear) continue;
        const quota = allStates.find(q => !!order.territoryId && q.territoryId === order.territoryId)
          ?? allStates.find(q => orderMatchesTargetTerritory(order, q));
        if (!quota || !visible(quota)) continue;

        const value = Number(order.orderValue) || 0;
        seenOrderIds.add(order.id);
        liveAchievedRaw += value;
        quota.liveAchievedRaw += value;
        quota.matchingOrdersCount += 1;
      }

      const quotaStates = allStates.filter(visible);
      if (!quotaStates.length) continue;
      const quotaItems: QuotaItem[] = quotaStates.map((quota) => {
        const { liveAchievedRaw: _liveAchievedRaw, ...base } = quota;
        const achievedRaw = Math.round(_liveAchievedRaw * 100) / 100;
        return {
          ...base,
          achievedRaw,
          achieved: formatCurrency(achievedRaw),
          rate: quota.targetRaw > 0 ? Math.round((achievedRaw / quota.targetRaw) * 100) : 0,
        };
      });

      const targetRaw = quotaStates.reduce((sum, quota) => sum + quota.targetRaw, 0);
      const baselineAchievedRaw = quotaStates.reduce(
        (sum, quota) => sum + quota.baselineAchievedRaw,
        0
      );
      const achievedRaw = Math.round(liveAchievedRaw * 100) / 100;
      const rate =
        targetRaw > 0 ? Math.round((achievedRaw / targetRaw) * 100) : 0;
      const status = statusForRate(rate);
      const staffInfo = staffByName.get(group.mioKey);
      const allocInfo = allocByName.get(group.mioKey);

      const territoryById = new Map<
        string,
        { id: string | null; name: string; division: string | null }
      >();
      quotaStates.forEach((quota) => {
        const id = quota.territoryId || normalizeAssignment(quota.territory) || quota.id;
        if (!territoryById.has(id)) {
          territoryById.set(id, {
            id: quota.territoryId,
            name: quota.territory,
            division: quota.division,
          });
        }
      });
      const territories = Array.from(territoryById.values());
      const divisions = Array.from(
        new Set(
          quotaStates
            .map((quota) => quota.division)
            .filter((division): division is string => Boolean(division))
        )
      );
      const createdAt = quotaStates.reduce(
        (earliest, quota) => (quota.createdAt < earliest ? quota.createdAt : earliest),
        quotaStates[0].createdAt
      );
      const updatedAt = quotaStates.reduce(
        (latest, quota) => (quota.updatedAt > latest ? quota.updatedAt : latest),
        quotaStates[0].updatedAt
      );

      groups.push({
        id: group.key,
        mioKey: group.mioKey,
        mio: quotaStates[0].mio,
        territoryId: territories.length === 1 ? territories[0].id : null,
        territoryRef:
          quotaStates.length === 1 ? quotaStates[0].territoryRef : null,
        territory:
          territories.length === 1
            ? territories[0].name
            : `${territories.length} territories`,
        territories,
        quotas: quotaItems,
        quotaCount: quotaItems.length,
        empId: staffInfo?.empId || quotaStates[0].empId || null,
        phone: staffInfo?.phone || quotaStates[0].phone || null,
        division: divisions.length === 1 ? divisions[0] : null,
        divisions,
        zone:
          allocInfo?.allocatedZone ||
          (quotaStates.length === 1 ? quotaStates[0].zone : null),
        targetRaw,
        achievedRaw,
        baselineAchievedRaw,
        target: formatCurrency(targetRaw),
        achieved: formatCurrency(achievedRaw),
        rate,
        status,
        fiscalYear: group.fiscalYear,
        notes: quotaStates.length === 1 ? quotaStates[0].notes : null,
        matchingOrdersCount: seenOrderIds.size,
        createdAt,
        updatedAt,
      });
    }

    // Status and search are derived after grouping, so they run on the
    // MIO-level rows rather than on individual quota documents.
    let filtered = groups;
    if (filters?.status && filters.status !== "all") {
      filtered = filtered.filter((group) => group.status === filters.status);
    }
    const searchValue = (filters?.search || filters?.searchTerm || "").trim().toLowerCase();
    if (searchValue) {
      filtered = filtered.filter(
        (group) =>
          group.mio.toLowerCase().includes(searchValue) ||
          group.territory.toLowerCase().includes(searchValue) ||
          group.quotas.some((quota) =>
            quota.territory.toLowerCase().includes(searchValue)
          ) ||
          (group.empId && group.empId.toLowerCase().includes(searchValue)) ||
          (group.phone && group.phone.toLowerCase().includes(searchValue))
      );
    }

    const sorted = [...filtered].sort((a, b) => {
      let comparison = 0;
      if (sortBy === "territory") {
        const aTerritory = a.territories.map((item) => item.name).sort().join("|");
        const bTerritory = b.territories.map((item) => item.name).sort().join("|");
        comparison = aTerritory.localeCompare(bTerritory);
      } else if (sortBy === "mio") {
        comparison = a.mio.localeCompare(b.mio);
      } else if (sortBy === "targetRaw") {
        comparison = a.targetRaw - b.targetRaw;
      } else if (sortBy === "achievedRaw") {
        comparison = a.achievedRaw - b.achievedRaw;
      } else if (sortBy === "rate") {
        comparison = a.rate - b.rate;
      } else if (sortBy === "fiscalYear") {
        comparison = String(a.fiscalYear || "").localeCompare(String(b.fiscalYear || ""));
      } else {
        comparison = a.createdAt.getTime() - b.createdAt.getTime();
      }
      return sortOrder === "asc" ? comparison : -comparison;
    });

    const total = filtered.length;
    const skip = limit > 0 ? (page - 1) * limit : 0;
    const paged = limit > 0 ? sorted.slice(skip, skip + limit) : sorted;
    const totalPage = limit > 0 ? Math.max(1, Math.ceil(total / limit)) : 1;

    // Aggregates are computed over the whole filtered set so KPI cards and the
    // chart stay independent of the current page.
    const totalTarget = filtered.reduce((sum, group) => sum + group.targetRaw, 0);
    const totalAchieved = filtered.reduce((sum, group) => sum + group.achievedRaw, 0);
    const totalBaseline = filtered.reduce(
      (sum, group) => sum + group.baselineAchievedRaw,
      0
    );
    const totalMatchingOrders = filtered.reduce(
      (sum, group) => sum + (group.matchingOrdersCount || 0),
      0
    );
    const overallRate = totalTarget > 0 ? Math.round((totalAchieved / totalTarget) * 100) : 0;
    const topPerforming =
      filtered.length > 0
        ? filtered.reduce((max, group) => (group.rate > max.rate ? group : max), filtered[0])
        : null;
    const underperformingCount = filtered.filter((group) => group.status === "Behind").length;
    const onTrackCount = filtered.filter(
      (group) => group.status === "On Track" || group.status === "Surpassed"
    ).length;

    const chart = filtered.map((item) => ({
      name: item.mio,
      fullName: item.mio,
      territory: item.territory,
      fiscalYear: item.fiscalYear,
      Target: Number((item.targetRaw / 100000).toFixed(2)),
      Achieved: Number((item.achievedRaw / 100000).toFixed(2)),
      rate: item.rate,
      ordersCount: item.matchingOrdersCount || 0,
    }));

    return {
      targets: paged,
      chart,
      summary: {
        totalTarget,
        totalAchieved,
        totalBaseline,
        overallRate,
        topPerformingHub: topPerforming ? `${topPerforming.mio} (${topPerforming.territory})` : "N/A",
        topPerforming: topPerforming
          ? { mio: topPerforming.mio, territory: topPerforming.territory, rate: topPerforming.rate }
          : null,
        underperformingCount,
        onTrackCount,
        activeZonesCount: allGroupKeys.size,
        totalCount: allGroupKeys.size,
        filteredCount: total,
        totalMatchingOrders,
      },
      meta: {
        total,
        page: limit > 0 ? page : 1,
        limit: limit > 0 ? limit : total,
        totalPage,
        totalPages: totalPage,
      },
    };
  },

  /**
   * Generates dynamic options for dropdowns populated strictly from real database entities,
   * with master territories from the Territory collection
   */
  async getTargetOptions(scope: DataScope = UNRESTRICTED_SCOPE) {
    const [masterTerritories, allocations, staffList, clients, orders, targets] = await Promise.all([
      territoryService.getAllTerritories(),
      prisma.mioZoneAllocation.findMany({
        orderBy: { territory: "asc" },
      }),
      prisma.staff.findMany({
        where: {
          OR: [
            { department: { equals: "Field Force", mode: "insensitive" } },
            { territory: { not: null } },
            { role: { is: { name: { contains: "MIO", mode: "insensitive" } } } },
          ],
        },
        orderBy: { fullName: "asc" },
      }),
      prisma.client.findMany({
        select: { territory: true, assignedMio: true },
      }),
      prisma.order.findMany({
        select: { territory: true, assignedMio: true },
      }),
      prisma.territoryTarget.findMany({
        where: scope.unrestricted
          ? {}
          : { mioName: { equals: cleanMioName(scope.mioName as string), mode: "insensitive" } },
        select: { territory: true, mioName: true, territoryId: true, territoryRef: true, fiscalYear: true },
      }),
    ]);

    const territories = masterTerritories.filter(t => t.status === "Active").map(t => t.name);

    const territoryList = masterTerritories.map((t) => ({
      id: t.id,
      name: t.name,
      division: t.division || null,
      status: t.status || "Active",
    }));

    const territoryIdMap: Record<string, string> = {};
    masterTerritories.forEach((t) => {
      territoryIdMap[t.name.trim()] = t.id;
    });

    // Build unique MIOs list strictly from database records. Names are keyed by
    // normalized owner name so case/whitespace variants are the same person.
    const miosMap = new Map<
      string,
      { id?: string; name: string; empId?: string; territory?: string; phone?: string }
    >();

    const addMio = (candidate: {
      id?: string;
      name?: string | null;
      empId?: string;
      territory?: string;
      phone?: string;
    }) => {
      const name = assignedOwnerName(candidate.name || null);
      if (!name) return;
      const key = normalizeAssignment(name);
      const existing = miosMap.get(key);
      if (!existing) {
        miosMap.set(key, { ...candidate, name });
        return;
      }
      miosMap.set(key, {
        ...existing,
        id: existing.id || candidate.id,
        empId: existing.empId || candidate.empId,
        territory: existing.territory || candidate.territory,
        phone: existing.phone || candidate.phone,
      });
    };

    allocations.forEach((a) => {
      addMio({
        id: a.id,
        name: a.mioName,
        empId: a.employeeId,
        territory: a.territory,
        phone: a.phone,
      });
    });

    staffList.forEach((s) => {
      addMio({
        id: s.id,
        name: s.fullName,
        empId: s.empId,
        territory: s.territory || undefined,
        phone: s.phone || undefined,
      });
    });

    orders.forEach((o) => {
      addMio({
        name: o.assignedMio,
        territory: o.territory || undefined,
      });
    });

    targets.forEach((t) => {
      addMio({
        name: t.mioName,
        territory: t.territory || undefined,
      });
    });

    // Territory to MIO suggestion map
    const territoryMioMap: Record<string, string> = {};
    allocations.forEach((a) => {
      const owner = assignedOwnerName(a.mioName);
      if (a.territory && owner) {
        territoryMioMap[a.territory.trim()] = owner;
      }
    });
    staffList.forEach((s) => {
      const owner = assignedOwnerName(s.fullName);
      if (s.territory && owner && !territoryMioMap[s.territory.trim()]) {
        territoryMioMap[s.territory.trim()] = owner;
      }
    });
    targets.forEach((t) => {
      const owner = assignedOwnerName(t.mioName);
      if (t.territory && owner && !territoryMioMap[t.territory.trim()]) {
        territoryMioMap[t.territory.trim()] = owner;
      }
    });

    const currentFiscalYear = currentFiscalYearLabel();
    const fiscalYears = Array.from(
      new Set([
        currentFiscalYear,
        ...targets
          .map((target) => target.fiscalYear?.trim())
          .filter((year): year is string => Boolean(year)),
      ])
    ).sort((a, b) => {
      const aYear = fiscalYearNumber(a) ?? 0;
      const bYear = fiscalYearNumber(b) ?? 0;
      return bYear - aYear || b.localeCompare(a);
    });

    return {
      territories,
      territoryList,
      territoryIdMap,
      mios: scope.unrestricted
        ? Array.from(miosMap.values()).sort((a, b) => a.name.localeCompare(b.name))
        : [{ name: scope.mioName as string }],
      territoryMioMap: scope.unrestricted
        ? territoryMioMap
        : Object.fromEntries(
            Object.keys(territoryMioMap).map((key) => [key, scope.mioName as string])
          ),
      currentFiscalYear,
      fiscalYears,
    };
  },

  /**
   * Creates a new MIO sales target quota in the database,
   * establishing a relation with the Territory collection
   */
  async createTarget(data: {
    territoryId?: string | null;
    territory: string;
    mioName: string;
    targetAmount: number;
    achievedAmount?: number;
    fiscalYear?: string;
    notes?: string | null;
  }, scope: DataScope = UNRESTRICTED_SCOPE) {
    const assignment = await resolveTerritoryAssignment(data, { required: true });
    const targetTerritoryName = assignment.territory;
    const targetTerritoryId = assignment.territoryId;

    const requestedMio = scope.unrestricted
      ? data.mioName
      : (scope.mioName as string);
    const mioName = cleanMioName(requestedMio || "");
    if (!mioName) throw new AppError("Assigned MIO is required", 400);

    const fiscalYear = data.fiscalYear?.trim() || currentFiscalYearLabel();
    const targetAmount = Number(data.targetAmount);
    const achievedAmount = Number(data.achievedAmount) || 0;

    // Check if target for same territory, MIO, and fiscal year already exists
    const existing = await prisma.territoryTarget.findFirst({
      where: {
        OR: [
          ...(targetTerritoryId ? [{ territoryId: targetTerritoryId }] : []),
          { territory: { equals: targetTerritoryName, mode: "insensitive" } },
        ],
        mioName: { equals: mioName, mode: "insensitive" },
        fiscalYear: { equals: fiscalYear, mode: "insensitive" },
      },
    });

    let result;
    if (existing) {
      result = await prisma.territoryTarget.update({
        where: { id: existing.id },
        data: {
          territoryId: targetTerritoryId,
          territory: targetTerritoryName,
          targetAmount,
          achievedAmount,
          notes: data.notes?.trim() || existing.notes,
        },
        include: {
          territoryRef: true,
        },
      });

      await auditLogService
        .createLogEntry({
          module: "Target vs. Achievement",
          actionType: "MIO Quota Re-allocated",
          severity: "Routine",
          entityTarget: `${mioName} - ${targetTerritoryName}`,
          entityType: "TerritoryTarget",
          entityId: result.id,
          changeSummary: `Re-allocated quota target to ৳${targetAmount.toLocaleString()} (Realized baseline: ৳${achievedAmount.toLocaleString()}) for MIO ${mioName} in ${targetTerritoryName}`,
          priorPayload: existing,
          newPayload: result,
        })
        .catch(() => null);
    } else {
      result = await prisma.territoryTarget.create({
        data: {
          territoryId: targetTerritoryId,
          territory: targetTerritoryName,
          mioName,
          targetAmount,
          achievedAmount,
          fiscalYear,
          notes: data.notes?.trim() || null,
        },
        include: {
          territoryRef: true,
        },
      });

      await auditLogService
        .createLogEntry({
          module: "Target vs. Achievement",
          actionType: "MIO Quota Allocated",
          severity: "Routine",
          entityTarget: `${mioName} - ${targetTerritoryName}`,
          entityType: "TerritoryTarget",
          entityId: result.id,
          changeSummary: `Created new quota target of ৳${targetAmount.toLocaleString()} for MIO ${mioName} in ${targetTerritoryName}`,
          newPayload: result,
        })
        .catch(() => null);
    }

    return result;
  },

  /**
   * Updates an existing MIO quota target, preserving relation with Territory
   */
  async updateTarget(
    id: string,
    data: {
      territoryId?: string | null;
      territory?: string;
      mioName?: string;
      targetAmount?: number;
      achievedAmount?: number;
      fiscalYear?: string;
      notes?: string | null;
    },
    scope: DataScope = UNRESTRICTED_SCOPE
  ) {
    const existing = await prisma.territoryTarget.findUnique({
      where: { id },
      include: { territoryRef: true },
    });

    if (!existing) {
      throw new AppError("Target quota record not found", 404);
    }
    assertOwnsRow(scope, existing.mioName, "Target quota record");

    const assignment = hasTerritoryAssignment(data)
      ? await resolveTerritoryAssignment(data, { required: true, currentId: existing.territoryId })
      : { territoryId: existing.territoryId, territory: existing.territory };
    const targetTerritoryName = assignment.territory;
    const targetTerritoryId = assignment.territoryId;

    const requestedMio = scope.unrestricted
      ? (data.mioName?.trim() ? data.mioName : existing.mioName)
      : (scope.mioName as string);
    const mioName = cleanMioName(requestedMio);
    if (!mioName) throw new AppError("Assigned MIO is required", 400);
    const fiscalYear = data.fiscalYear?.trim() || existing.fiscalYear;

    const duplicate = await prisma.territoryTarget.findFirst({
      where: {
        id: { not: id },
        mioName: { equals: mioName, mode: "insensitive" },
        fiscalYear: { equals: fiscalYear, mode: "insensitive" },
        OR: [
          ...(targetTerritoryId ? [{ territoryId: targetTerritoryId }] : []),
          { territory: { equals: targetTerritoryName, mode: "insensitive" } },
        ],
      },
      select: { id: true },
    });
    if (duplicate) {
      throw new AppError(
        "A quota target already exists for this MIO, territory, and fiscal year.",
        400
      );
    }

    const calculatedAchieved =
      data.achievedAmount !== undefined
        ? Number(data.achievedAmount)
        : existing.achievedAmount;

    const updated = await prisma.territoryTarget.update({
      where: { id },
      data: {
        territoryId: targetTerritoryId,
        territory: targetTerritoryName,
        mioName,
        ...(data.targetAmount !== undefined ? { targetAmount: Number(data.targetAmount) } : {}),
        achievedAmount: calculatedAchieved,
        fiscalYear,
        ...(data.notes !== undefined ? { notes: data.notes?.trim() || null } : {}),
      },
      include: {
        territoryRef: true,
      },
    });

    await auditLogService
      .createLogEntry({
        module: "Target vs. Achievement",
        actionType: "MIO Quota Modified",
        severity: "Routine",
        entityTarget: `${updated.mioName} - ${updated.territory}`,
        entityType: "TerritoryTarget",
        entityId: updated.id,
        changeSummary: `Modified target quota for MIO ${updated.mioName} in ${updated.territory} (Target: ৳${updated.targetAmount.toLocaleString()}, Realized baseline: ৳${updated.achievedAmount.toLocaleString()})`,
        priorPayload: existing,
        newPayload: updated,
      })
      .catch(() => null);

    return updated;
  },

  /**
   * Deletes a target quota record
   */
  async deleteTarget(id: string, scope: DataScope = UNRESTRICTED_SCOPE) {
    const existing = await prisma.territoryTarget.findUnique({
      where: { id },
    });

    if (!existing) {
      throw new AppError("Target quota record not found", 404);
    }
    assertOwnsRow(scope, existing.mioName, "Target quota record");

    await prisma.territoryTarget.delete({
      where: { id },
    });

    await auditLogService
      .createLogEntry({
        module: "Target vs. Achievement",
        actionType: "MIO Quota Removed",
        severity: "Routine",
        entityTarget: `${existing.mioName} - ${existing.territory}`,
        entityType: "TerritoryTarget",
        entityId: id,
        changeSummary: `Removed quota target of ৳${existing.targetAmount.toLocaleString()} for MIO ${existing.mioName} in ${existing.territory}`,
        priorPayload: existing,
      })
      .catch(() => null);

    return { id, territory: existing.territory, message: "Target removed successfully" };
  },
};
