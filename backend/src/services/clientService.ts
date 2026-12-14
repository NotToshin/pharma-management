import { resolveTerritoryAssignment, hasTerritoryAssignment } from "./territoryAssignment";
import { Prisma, Client } from "@prisma/client";
import prisma from "../utils/prisma";
import { AppError } from "../errors";
import {
  paginationHelper,
  IPaginationOptions,
  IPaginatedResult,
} from "../utils/paginationHelper";
import { auditLogService } from "./auditLogService";
import {
  DataScope,
  UNRESTRICTED_SCOPE,
  ownerWhere,
  assertOwnsRow,
  ownsRow,
} from "./dataScopeService";

export interface IClientFilterOptions {
  searchTerm?: string;
  pharmacyName?: string;
  clientCode?: string;
  proprietor?: string;
  phone?: string;
  drugLicenseNo?: string;
  tradeLicenseNo?: string;
  territoryId?: string | null;
  territory?: string;
  assignedMio?: string;
  status?: string;
  [key: string]: any;
}

export const clientSearchableFields = [
  "pharmacyName",
  "clientCode",
  "proprietor",
  "phone",
  "drugLicenseNo",
  "tradeLicenseNo",
  "territory",
  "assignedMio",
  "address",
] as const;

export const clientFilterableFields = [
  "searchTerm",
  "pharmacyName",
  "clientCode",
  "proprietor",
  "phone",
  "drugLicenseNo",
  "tradeLicenseNo",
  "territory",
  "assignedMio",
  "status",
] as const;

const generateClientCode = () => `AKP-CL-${Math.floor(1000 + Math.random() * 9000)}`;

const formatDate = (date?: string | Date) => {
  if (!date) return new Date().toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
  if (date instanceof Date) return date.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
  return date;
};

export const clientService = {
  async getAllClients(
    filters?: IClientFilterOptions,
    paginationOptions?: IPaginationOptions,
    scope: DataScope = UNRESTRICTED_SCOPE
  ): Promise<IPaginatedResult<Client[]>> {
    // Support calling getAllClients(paginationOptions) with a single argument
    if (
      !paginationOptions &&
      filters &&
      ("page" in filters ||
        "limit" in filters ||
        "sortBy" in filters ||
        "sortOrder" in filters)
    ) {
      paginationOptions = filters as IPaginationOptions;
      filters = {};
    }

    const { page, limit, skip, sortBy, sortOrder } =
      paginationHelper.calculatePagination(paginationOptions, {
        sortBy: "createdAt",
        sortOrder: "desc",
      });

    const { searchTerm, ...filterData } = filters || {};
    const andConditions: Prisma.ClientWhereInput[] = [];

    // Search across searchable fields
    if (searchTerm) {
      andConditions.push({
        OR: clientSearchableFields.map((field) => ({
          [field]: {
            contains: searchTerm,
            mode: "insensitive",
          },
        })),
      });
    }

    // Specific field filters
    if (Object.keys(filterData).length > 0) {
      andConditions.push({
        AND: Object.entries(filterData).map(([field, value]) => ({
          [field]: {
            contains: String(value),
            mode: "insensitive",
          },
        })),
      });
    }

    // An MIO operator sees only clients assigned to their own name.
    if (!scope.unrestricted) {
      andConditions.push(ownerWhere(scope, "assignedMio") as Prisma.ClientWhereInput);
    }

    const whereConditions: Prisma.ClientWhereInput =
      andConditions.length > 0 ? { AND: andConditions } : {};

    const allowedSortFields = [
      "createdAt",
      "updatedAt",
      "pharmacyName",
      "clientCode",
      "territory",
      "creditLimitBDT",
      "outstandingBalanceBDT",
      "status",
    ];
    const safeSortBy = allowedSortFields.includes(sortBy)
      ? sortBy
      : "createdAt";

    const findArgs: Prisma.ClientFindManyArgs = {
      where: whereConditions,
      orderBy: { [safeSortBy]: sortOrder },
    };

    if (limit > 0) {
      findArgs.skip = skip;
      findArgs.take = limit;
    }

    const [clients, total] = await Promise.all([
      prisma.client.findMany(findArgs),
      prisma.client.count({ where: whereConditions }),
    ]);

    const meta = paginationHelper.createPaginationMeta(total, { page, limit });

    return {
      meta,
      data: clients,
    };
  },

  /**
   * Minimal client picker payload. Excludes credit limits, outstanding
   * balances, licences and proprietor details; the MIO scope still applies.
   */
  /** Small aggregate for the KPI cards; avoids downloading every client row. */
  async getClientStats(scope: DataScope = UNRESTRICTED_SCOPE) {
    const owner = ownerWhere(scope, "assignedMio") as Prisma.ClientWhereInput;
    const [total, sums, activeHealthyCount] = await Promise.all([
      prisma.client.count({ where: owner }),
      prisma.client.aggregate({
        where: owner,
        _sum: { creditLimitBDT: true, outstandingBalanceBDT: true },
      }),
      prisma.client.count({
        where: { AND: [owner, { status: "Active / Healthy" }] },
      }),
    ]);
    const totalCreditPool = Number(sums._sum.creditLimitBDT) || 0;
    const totalOutstanding = Number(sums._sum.outstandingBalanceBDT) || 0;
    return {
      total,
      totalCreditPool,
      totalOutstanding,
      activeHealthyCount,
      healthyPercent: total > 0 ? Math.round((activeHealthyCount / total) * 100) : 100,
    };
  },

  async getClientOptions(
    filters: { search?: string; searchTerm?: string; limit?: string } = {},
    scope: DataScope = UNRESTRICTED_SCOPE
  ) {
    const search = (filters.search || filters.searchTerm || "").trim();
    const conditions: any[] = [ownerWhere(scope, "assignedMio")];
    if (search) {
      conditions.push({
        OR: [
          { pharmacyName: { contains: search, mode: "insensitive" } },
          { phone: { contains: search, mode: "insensitive" } },
        ],
      });
    }

    const parsedLimit = Number(filters.limit);
    const take =
      Number.isFinite(parsedLimit) && parsedLimit > 0
        ? Math.min(parsedLimit, 500)
        : 500;

    const rows = await prisma.client.findMany({
      where: { AND: conditions },
      select: {
        id: true,
        pharmacyName: true,
        phone: true,
        territory: true,
        assignedMio: true,
        status: true,
      },
      orderBy: { pharmacyName: "asc" },
      take,
    });

    return rows.map((row) => ({
      id: row.id,
      pharmacyName: row.pharmacyName,
      phone: row.phone ?? "",
      territory: row.territory ?? "",
      assignedMio: row.assignedMio ?? "",
      status: row.status,
    }));
  },

  async getClientById(id: string, scope: DataScope = UNRESTRICTED_SCOPE) {
    const client = await prisma.client.findUnique({ where: { id } });
    if (!client) {
      throw new AppError(`Client with ID '${id}' not found`, 404);
    }
    assertOwnsRow(scope, client.assignedMio, "Client");
    return client;
  },

  async createClient(data: {
    clientCode?: string;
    pharmacyName: string;
    proprietor?: string;
    phone: string;
    drugLicenseNo?: string;
    tradeLicenseNo?: string;
    address?: string;
    territoryId?: string | null;
    territory?: string;
    assignedMio?: string;
    creditLimitBDT?: number;
    outstandingBalanceBDT?: number;
    creditTermDays?: number;
    status?: string;
    lastBilledDate?: string;
  }, scope: DataScope = UNRESTRICTED_SCOPE) {
    if (!data.pharmacyName?.trim()) {
      throw new AppError("Pharmacy name is required", 400);
    }
    if (!data.phone?.trim()) {
      throw new AppError("Phone number is required", 400);
    }

    let code = data.clientCode?.trim() || generateClientCode();
    // Verify clientCode uniqueness, generate new if collision
    const existingCode = await prisma.client.findUnique({ where: { clientCode: code } });
    if (existingCode) {
      if (data.clientCode) {
        throw new AppError(`Client code '${data.clientCode}' is already registered`, 400);
      }
      code = generateClientCode();
    }

    const assignment = await resolveTerritoryAssignment(data, { required: true });
    const newClient = await prisma.client.create({
      data: {
        clientCode: code,
        pharmacyName: data.pharmacyName.trim(),
        proprietor: data.proprietor?.trim() || "N/A",
        phone: data.phone.trim(),
        drugLicenseNo: data.drugLicenseNo?.trim() || "N/A",
        tradeLicenseNo: data.tradeLicenseNo?.trim() || "N/A",
        address: data.address?.trim() || "N/A",
        ...assignment,
        assignedMio: scope.unrestricted
          ? (data.assignedMio?.trim() || "Unassigned")
          : (scope.mioName as string),
        creditLimitBDT:
          data.creditLimitBDT !== undefined && data.creditLimitBDT !== null
            ? Number(data.creditLimitBDT)
            : 0,
        outstandingBalanceBDT: Number(data.outstandingBalanceBDT) || 0,
        creditTermDays: Number(data.creditTermDays ?? 30),
        status: data.status || "Active / Healthy",
        lastBilledDate: formatDate(data.lastBilledDate),
      },
    });

    await auditLogService.recordAuditEvent({
      module: "Sales & Deliveries",
      actionType: "Pharmacy Client Registered",
      severity: "Routine",
      entityTarget: `${newClient.pharmacyName} (${newClient.clientCode})`,
      entityType: "Client",
      entityId: newClient.id,
      changeSummary: `Registered pharmacy client '${newClient.pharmacyName}' with code ${newClient.clientCode} in ${newClient.territory} assigned to ${newClient.assignedMio}. Credit limit: ৳${newClient.creditLimitBDT}.`,
      newPayload: newClient,
      reasonForChange: "Pharmacy outlet onboarding and credit line provisioning.",
    });

    return newClient;
  },

  async updateClient(
    id: string,
    data: {
      clientCode?: string;
      pharmacyName?: string;
      proprietor?: string;
      phone?: string;
      drugLicenseNo?: string;
      tradeLicenseNo?: string;
      address?: string;
      territoryId?: string | null;
      territory?: string;
      assignedMio?: string;
      creditLimitBDT?: number;
      outstandingBalanceBDT?: number;
      creditTermDays?: number;
      status?: string;
      lastBilledDate?: string;
    },
    scope: DataScope = UNRESTRICTED_SCOPE
  ) {
    const existing = await this.getClientById(id, scope);

    if (data.clientCode) {
      const existingCode = await prisma.client.findUnique({
        where: { clientCode: data.clientCode },
      });
      if (existingCode && existingCode.id !== id) {
        throw new AppError(`Client code '${data.clientCode}' is already taken`, 400);
      }
    }

    const updateData: Record<string, any> = {};
    if (data.clientCode !== undefined) updateData.clientCode = data.clientCode.trim();
    if (data.pharmacyName !== undefined) updateData.pharmacyName = data.pharmacyName.trim();
    if (data.proprietor !== undefined) updateData.proprietor = data.proprietor.trim();
    if (data.phone !== undefined) updateData.phone = data.phone.trim();
    if (data.drugLicenseNo !== undefined) updateData.drugLicenseNo = data.drugLicenseNo.trim();
    if (data.tradeLicenseNo !== undefined) updateData.tradeLicenseNo = data.tradeLicenseNo.trim();
    if (data.address !== undefined) updateData.address = data.address.trim();
    if (hasTerritoryAssignment(data)) Object.assign(updateData, await resolveTerritoryAssignment(data, { required: true, currentId: existing.territoryId }));
    if (scope.unrestricted) {
      if (data.assignedMio !== undefined) updateData.assignedMio = data.assignedMio.trim();
    } else {
      updateData.assignedMio = scope.mioName as string;
    }
    if (data.creditLimitBDT !== undefined) updateData.creditLimitBDT = Number(data.creditLimitBDT);
    if (data.outstandingBalanceBDT !== undefined) updateData.outstandingBalanceBDT = Number(data.outstandingBalanceBDT);
    if (data.creditTermDays !== undefined) updateData.creditTermDays = Number(data.creditTermDays);
    if (data.status !== undefined) updateData.status = data.status;
    if (data.lastBilledDate !== undefined) updateData.lastBilledDate = formatDate(data.lastBilledDate);

    const updated = await prisma.client.update({
      where: { id },
      data: updateData,
    });

    await auditLogService.recordAuditEvent({
      module: "Sales & Deliveries",
      actionType: "Pharmacy Client Updated",
      severity: "Routine",
      entityTarget: `${updated.pharmacyName} (${updated.clientCode})`,
      entityType: "Client",
      entityId: updated.id,
      changeSummary: `Pharmacy client profile for '${updated.pharmacyName}' updated. Status: ${updated.status}, Credit: ৳${updated.creditLimitBDT}.`,
      priorPayload: existing,
      newPayload: updated,
      reasonForChange: "Client account details revision.",
    });

    return updated;
  },

  async deleteClient(id: string, scope: DataScope = UNRESTRICTED_SCOPE) {
    const existing = await this.getClientById(id, scope);
    const deleted = await prisma.client.delete({ where: { id } });

    await auditLogService.recordAuditEvent({
      module: "Sales & Deliveries",
      actionType: "Pharmacy Client Deleted",
      severity: "Critical",
      entityTarget: `${existing.pharmacyName} (${existing.clientCode})`,
      entityType: "Client",
      entityId: existing.id,
      changeSummary: `Pharmacy client account '${existing.pharmacyName}' (${existing.clientCode}) deleted from database.`,
      priorPayload: existing,
      reasonForChange: "Pharmacy client registry purge.",
    });

    return deleted;
  },

  async bulkImportClients(data: {
    clients: Array<{
      clientCode?: string;
      pharmacyName: string;
      proprietor?: string;
      phone?: string;
      drugLicenseNo?: string;
      tradeLicenseNo?: string;
      address?: string;
      territoryId?: string | null;
      territory?: string;
      assignedMio?: string;
      creditLimitBDT?: number;
      outstandingBalanceBDT?: number;
      creditTermDays?: number;
      status?: string;
      lastBilledDate?: string;
    }>;
    updateExisting?: boolean;
  }, scope: DataScope = UNRESTRICTED_SCOPE) {
    if (!Array.isArray(data.clients) || data.clients.length === 0) {
      throw new AppError("No pharmacy clients provided for import", 400);
    }

    const assignments = await Promise.all(data.clients.map(item => resolveTerritoryAssignment(item, { required: true })));

    let createdCount = 0;
    let updatedCount = 0;
    let skippedCount = 0;
    const skippedCodes: string[] = [];
    const errors: string[] = [];

    for (const [index, item] of data.clients.entries()) {
      const pharmacyName = item.pharmacyName?.trim();
      if (!pharmacyName) {
        skippedCount++;
        errors.push(`Row missing required Pharmacy Name`);
        continue;
      }

      const phone = item.phone?.trim() || "+880 1700-000000";
      const proprietor = item.proprietor?.trim() || "N/A";
      const drugLicenseNo = item.drugLicenseNo?.trim() || "N/A";
      const tradeLicenseNo = item.tradeLicenseNo?.trim() || "N/A";
      const address = item.address?.trim() || "N/A";
      const assignment = assignments[index];
      const assignedMio = scope.unrestricted
        ? (item.assignedMio?.trim() || "Unassigned")
        : (scope.mioName as string);
      const creditLimitBDT =
        item.creditLimitBDT !== undefined && item.creditLimitBDT !== null
          ? Number(item.creditLimitBDT)
          : 0;
      const outstandingBalanceBDT = Number(item.outstandingBalanceBDT) || 0;
      const creditTermDays = Number(item.creditTermDays ?? 30);
      const status = item.status?.trim() || "Active / Healthy";
      const lastBilledDate = formatDate(item.lastBilledDate);

      // Check if existing client matches by drugLicenseNo, clientCode, or identical pharmacyName & phone
      let existing: Client | null = null;

      if (item.clientCode?.trim()) {
        existing = await prisma.client.findUnique({
          where: { clientCode: item.clientCode.trim() },
        });
      }

      if (!existing && drugLicenseNo !== "N/A" && drugLicenseNo.length > 2) {
        existing = await prisma.client.findFirst({
          where: { drugLicenseNo },
        });
      }

      if (!existing && pharmacyName && phone !== "+880 1700-000000") {
        existing = await prisma.client.findFirst({
          where: {
            pharmacyName: { equals: pharmacyName, mode: "insensitive" },
            phone: { equals: phone },
          },
        });
      }

      if (existing) {
        if (!ownsRow(scope, existing.assignedMio)) {
          skippedCount++;
          errors.push(
            `Row ${index + 1}: '${existing.pharmacyName}' is assigned to another MIO`
          );
          continue;
        }
        if (data.updateExisting) {
          await prisma.client.update({
            where: { id: existing.id },
            data: {
              pharmacyName,
              proprietor,
              phone,
              drugLicenseNo,
              tradeLicenseNo,
              address,
              ...assignment,
              assignedMio,
              creditLimitBDT,
              outstandingBalanceBDT,
              creditTermDays,
              status,
              lastBilledDate,
            },
          });
          updatedCount++;
        } else {
          skippedCount++;
          skippedCodes.push(existing.clientCode);
        }
      } else {
        let finalCode = item.clientCode?.trim() || generateClientCode();
        // Ensure generated code uniqueness
        const codeTaken = await prisma.client.findUnique({ where: { clientCode: finalCode } });
        if (codeTaken) {
          finalCode = generateClientCode();
        }

        await prisma.client.create({
          data: {
            clientCode: finalCode,
            pharmacyName,
            proprietor,
            phone,
            drugLicenseNo,
            tradeLicenseNo,
            address,
            ...assignment,
            assignedMio,
            creditLimitBDT,
            outstandingBalanceBDT,
            creditTermDays,
            status,
            lastBilledDate,
          },
        });
        createdCount++;
      }
    }

    await auditLogService.recordAuditEvent({
      module: "Sales & Deliveries",
      actionType: "Pharmacy Clients Bulk Imported",
      severity: "Routine",
      entityTarget: `Bulk Import (${data.clients.length} outlets)`,
      entityType: "ClientBatch",
      changeSummary: `Bulk import completed: ${createdCount} created, ${updatedCount} updated, ${skippedCount} skipped.`,
      newPayload: { totalProcessed: data.clients.length, createdCount, updatedCount, skippedCount },
      reasonForChange: "Bulk batch upload of pharmacy retail accounts.",
    });

    return {
      totalProcessed: data.clients.length,
      createdCount,
      updatedCount,
      skippedCount,
      skippedCodes,
      errors,
    };
  },
};
