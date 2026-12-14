import { resolveTerritoryAssignment, hasTerritoryAssignment } from "./territoryAssignment";
import { Prisma, StaffStatus } from "@prisma/client";
import prisma from "../utils/prisma";
import { AppError } from "../errors";
import { attachOperatorAvatars } from "../utils/avatarResolver";
import { auditLogService } from "./auditLogService";
import { employeeIdSchema } from "../validations/staffValidation";

const validateEmployeeId = (value: string): string => {
  const result = employeeIdSchema.safeParse(value);
  if (!result.success) throw new AppError(result.error.issues[0].message, 400);
  return result.data;
};

const isDuplicateEmployeeId = (error: unknown) =>
  error instanceof Prisma.PrismaClientKnownRequestError &&
  error.code === "P2002" && String(error.meta?.target).includes("empId");

const mapStatusToDb = (status?: string): StaffStatus => {
  if (!status) return StaffStatus.ACTIVE;
  const inputStatus = status.toLowerCase();
  if (inputStatus === "probationary" || inputStatus === "probation") return StaffStatus.PROBATION;
  if (inputStatus === "on leave" || inputStatus === "on_leave") return StaffStatus.ON_LEAVE;
  if (inputStatus === "suspended") return StaffStatus.SUSPENDED;
  return StaffStatus.ACTIVE;
};

const getOrCreateRole = async (name: string) => {
  let role = await prisma.role.findFirst({ where: { name } });
  if (!role) {
    role = await prisma.role.create({
      data: { name, permissions: ["VIEW_DASHBOARD"] },
    });
  }
  return role;
};

const generateNextEmpId = async (): Promise<string> => {
  const currentYear = new Date().getFullYear().toString();
  const prefix = `AKP-${currentYear}`;
  const legacyPrefix = currentYear.slice(-2);
  // Current IDs are AKP-YYYYNNN; earlier AKP-YYYY-NNN and legacy YYNNN IDs stay parsable.
  const idPattern = new RegExp(`^(?:${prefix}-?|${legacyPrefix})(\\d{3,})$`);

  const allStaff = await prisma.staff.findMany({
    select: { empId: true },
  });

  let maxSeq = 0n;

  for (const s of allStaff) {
    const match = s.empId?.match(idPattern);
    if (match) {
      const parsed = BigInt(match[1]);
      if (parsed > maxSeq) {
        maxSeq = parsed;
      }
    }
  }

  const nextSeq = maxSeq + 1n;
  const paddedSeq = nextSeq.toString().padStart(3, "0");
  return `${prefix}${paddedSeq}`;
};

interface StaffListQuery {
  search?: string;
  searchTerm?: string;
  department?: string;
  status?: string;
  role?: string;
  page?: string;
  limit?: string;
  sortBy?: string;
  sortOrder?: string;
}

const STAFF_SORT_FIELDS = [
  "createdAt",
  "fullName",
  "empId",
  "joiningDate",
  "department",
  "status",
] as const;

const resolveStaffStatusFilter = (value?: string): StaffStatus | undefined => {
  if (!value || value.trim().toLowerCase() === "all") return undefined;
  const v = value.trim().toUpperCase();
  const map: Record<string, StaffStatus> = {
    ACTIVE: StaffStatus.ACTIVE,
    INACTIVE: StaffStatus.INACTIVE,
    SUSPENDED: StaffStatus.SUSPENDED,
    TERMINATED: StaffStatus.TERMINATED,
    PROBATION: StaffStatus.PROBATION,
    PROBATIONARY: StaffStatus.PROBATION,
    "ON LEAVE": StaffStatus.ON_LEAVE,
    ON_LEAVE: StaffStatus.ON_LEAVE,
  };
  return map[v];
};

export const staffService = {
  async getNextEmployeeId() {
    return generateNextEmpId();
  },

  async getAdministratorSupervisors() {
    const administrators = await prisma.systemUser.findMany({
      where: {
        status: "Active",
        role: {
          is: {
            OR: [
              { name: { contains: "admin", mode: "insensitive" } },
              { code: { contains: "admin", mode: "insensitive" } },
            ],
          },
        },
      },
      select: {
        id: true,
        name: true,
        email: true,
        avatar: true,
        role: { select: { name: true, code: true } },
      },
      orderBy: { name: "asc" },
    });

    return administrators.map((user) => ({
      id: user.id,
      name: user.name,
      email: user.email,
      avatar: user.avatar ?? "",
      roleName: user.role?.name || "",
      roleCode: user.role?.code || "",
    }));
  },

  async getAllStaff(filters?: StaffListQuery) {
    const conditions: any[] = [];

    if (filters?.role) {
      const r = filters.role.trim().toLowerCase();
      if (r === "mio" || r.includes("medical information")) {
        conditions.push({
          OR: [
            { role: { is: { name: { contains: "MIO", mode: "insensitive" } } } },
            { role: { is: { name: { contains: "Medical Information", mode: "insensitive" } } } },
          ],
        });
      } else {
        conditions.push({
          role: {
            is: { name: { contains: filters.role, mode: "insensitive" } },
          },
        });
      }
    }

    if (filters?.department && filters.department.trim().toLowerCase() !== "all") {
      conditions.push({
        department: { equals: filters.department, mode: "insensitive" },
      });
    }

    const statusFilter = resolveStaffStatusFilter(filters?.status);
    if (statusFilter) {
      conditions.push({ status: statusFilter });
    }

    const searchValue = (filters?.search || filters?.searchTerm || "").trim();
    if (searchValue) {
      conditions.push({
        OR: [
          { fullName: { contains: searchValue, mode: "insensitive" } },
          { empId: { contains: searchValue, mode: "insensitive" } },
          { phone: { contains: searchValue, mode: "insensitive" } },
          { nidNumber: { contains: searchValue, mode: "insensitive" } },
          { role: { is: { name: { contains: searchValue, mode: "insensitive" } } } },
        ],
      });
    }

    const where: any = conditions.length > 0 ? { AND: conditions } : {};

    const rawLimit = filters?.limit;
    const hasLimit =
      rawLimit !== undefined &&
      rawLimit.trim() !== "" &&
      rawLimit.trim().toLowerCase() !== "all" &&
      rawLimit.trim() !== "-1";
    const page = Math.max(1, parseInt(filters?.page || "1", 10) || 1);
    const parsedLimit = hasLimit ? parseInt(rawLimit as string, 10) : NaN;
    const limit =
      isNaN(parsedLimit) || parsedLimit <= 0 ? 0 : Math.min(200, parsedLimit);
    const skip = limit > 0 ? (page - 1) * limit : 0;

    const sortBy = (STAFF_SORT_FIELDS as readonly string[]).includes(filters?.sortBy || "")
      ? (filters?.sortBy as string)
      : "createdAt";
    const sortOrder = filters?.sortOrder === "asc" ? "asc" : "desc";

    const [total, rows] = await Promise.all([
      prisma.staff.count({ where }),
      prisma.staff.findMany({
        where,
        include: {
          role: true,
        },
        orderBy: { [sortBy]: sortOrder },
        ...(limit > 0 ? { skip, take: limit } : {}),
      }),
    ]);

    return {
      rows: await attachOperatorAvatars(rows),
      meta: {
        total,
        page,
        limit: limit > 0 ? limit : total,
        totalPage: limit > 0 ? Math.ceil(total / limit) || 1 : 1,
      },
    };
  },

  /**
   * Minimal staff picker payload. No salary, NID, address, phone or other PII:
   * only the fields a dropdown shows. Full records stay behind the Staff
   * Directory permission.
   */
  async getStaffOptions(filters: { role?: string; search?: string; limit?: string } = {}) {
    const conditions: any[] = [];
    const roleFilter = (filters.role || "").trim();
    const normalizedRole = roleFilter.toLowerCase();

    if (roleFilter && normalizedRole !== "all") {
      if (normalizedRole === "mio" || normalizedRole.includes("medical information")) {
        conditions.push({
          OR: [
            { role: { is: { name: { contains: "MIO", mode: "insensitive" } } } },
            { role: { is: { name: { contains: "Medical Information", mode: "insensitive" } } } },
          ],
        });
      } else {
        conditions.push({
          role: { is: { name: { contains: roleFilter, mode: "insensitive" } } },
        });
      }
    }

    const search = (filters.search || "").trim();
    if (search) {
      conditions.push({
        OR: [
          { fullName: { contains: search, mode: "insensitive" } },
          { empId: { contains: search, mode: "insensitive" } },
          { role: { is: { name: { contains: search, mode: "insensitive" } } } },
        ],
      });
    }

    const parsedLimit = Number(filters.limit);
    const take =
      Number.isFinite(parsedLimit) && parsedLimit > 0
        ? Math.min(parsedLimit, 500)
        : 500;

    const rows = await prisma.staff.findMany({
      where: conditions.length > 0 ? { AND: conditions } : {},
      select: {
        id: true,
        empId: true,
        fullName: true,
        department: true,
        territory: true,
        avatar: true,
        role: { select: { name: true } },
      },
      orderBy: { fullName: "asc" },
      take,
    });

    return rows.map((row) => ({
      id: row.id,
      empId: row.empId,
      fullName: row.fullName,
      department: row.department ?? "",
      territory: row.territory ?? "",
      avatar: row.avatar ?? "",
      roleName: row.role?.name ?? "",
    }));
  },

  /**
   * KPI counters for the Staff Directory header. Uses the same active mapping
   * as the formatter (PROBATION/ON_LEAVE/SUSPENDED are not "Active") and avoids
   * sending the complete directory to the browser just for three numbers.
   */
  async getStaffStats() {
    const [total, activeCount] = await Promise.all([
      prisma.staff.count(),
      prisma.staff.count({
        where: { status: { notIn: ["PROBATION", "ON_LEAVE", "SUSPENDED"] } },
      }),
    ]);
    // The directory list deliberately omits salaries; the current formatter
    // falls back to 20,000 per row, so preserve that displayed liability.
    return { total, activeCount, payrollLiability: total * 20000 };
  },

  /**
   * Provisioning picker for the RBAC matrix. Includes the work email needed to
   * create a login, but never salary, NID, or other HR-sensitive fields.
   * Guarded by the RBAC read permission at the route layer.
   */
  async getStaffProvisioningOptions() {
    const rows = await prisma.staff.findMany({
      select: {
        id: true,
        empId: true,
        fullName: true,
        email: true,
        phone: true,
        department: true,
        territory: true,
        status: true,
        role: { select: { id: true, name: true } },
      },
      orderBy: { fullName: "asc" },
      take: 500,
    });

    return rows.map((row) => ({
      id: row.id,
      empId: row.empId,
      fullName: row.fullName,
      email: row.email ?? "",
      phone: row.phone ?? "",
      department: row.department ?? "",
      territory: row.territory ?? "",
      status: row.status,
      roleName: row.role?.name ?? "",
      role: row.role ? { id: row.role.id, name: row.role.name } : null,
    }));
  },

  async createStaff(data: {
    empId?: string;
    fullName: string;
    avatar?: string;
    phone: string;
    email?: string;
    nidNumber?: string;
    fathersName?: string;
    mothersName?: string;
    address?: string;
    department?: string;
    designation?: string;
    roleId?: string;
    roleName?: string;
    employmentStatus?: string;
    supervisor?: string;
    territoryId?: string | null;
    territory?: string;
    joiningDate?: string | Date;
    salary?: number;
    workSchedule?: string;
    emergencyName?: string;
    emergencyRelationship?: string;
    emergencyPhone?: string;
  }) {
    const customEmpId = data.empId === undefined ? undefined : validateEmployeeId(data.empId);
    let finalEmpId = customEmpId ?? await generateNextEmpId();
    if (customEmpId !== undefined) {
      const existing = await prisma.staff.findUnique({ where: { empId: finalEmpId } });
      if (existing) {
        throw new AppError("Employee ID is already in use. Please choose another ID.", 400);
      }
    }

    let targetRole = null;
    if (data.roleId && data.roleId.trim()) {
      targetRole = await prisma.role.findUnique({ where: { id: data.roleId.trim() } });
      if (!targetRole) {
        throw new AppError("Selected role not found", 400);
      }
    }
    if (!targetRole) {
      const nameToUse = data.roleName?.trim() || data.designation?.trim();
      if (!nameToUse) {
        throw new AppError("Please select a role", 400);
      }
      targetRole = await getOrCreateRole(nameToUse);
    }

    const numericSalary = Number(data.salary) || 20000;
    const dbStatus = mapStatusToDb(data.employmentStatus);

    const assignment = await resolveTerritoryAssignment(data);
    const createRecord = () => prisma.staff.create({
      data: {
        empId: finalEmpId,
        fullName: data.fullName,
        avatar: data.avatar || null,
        phone: data.phone,
        email: data.email || null,
        nidNumber: data.nidNumber || "N/A",
        fathersName: data.fathersName || "N/A",
        mothersName: data.mothersName || "N/A",
        address: data.address || "N/A",
        department: data.department || "General",
        supervisor: data.supervisor || "Toshin Bin Azad (Head of HR)",
        workSchedule: data.workSchedule ?? null,
        emergencyName: data.emergencyName ?? null,
        emergencyRelationship: data.emergencyRelationship ?? null,
        emergencyPhone: data.emergencyPhone ?? null,
        status: dbStatus,
        territory: assignment.territory || null,
        ...(assignment.territoryId ? { territoryRef: { connect: { id: assignment.territoryId } } } : {}),
        joiningDate: data.joiningDate ? new Date(data.joiningDate) : new Date(),
        role: { connect: { id: targetRole.id } },
        salaries: {
          create: {
            payPeriod: "September 2026",
            baseSalary: numericSalary,
            houseRent: numericSalary * 0.5,
            medicalAllowance: 3500,
            conveyanceTaDa: 15000,
            netPay: numericSalary,
            effectiveDate: new Date(),
          },
        },
      },
      include: {
        role: true,
      },
    });

    let newStaff: Awaited<ReturnType<typeof createRecord>> | undefined;
    for (let attempt = 0; attempt < 5; attempt++) {
      try {
        newStaff = await createRecord();
        break;
      } catch (error) {
        if (!isDuplicateEmployeeId(error)) throw error;
        if (customEmpId !== undefined) {
          throw new AppError("Employee ID is already in use. Please choose another ID.", 400);
        }
        // The preview does not reserve a number; concurrent onboarding may use it.
        finalEmpId = await generateNextEmpId();
      }
    }
    if (!newStaff) throw new AppError("Could not allocate an employee ID. Please try again.", 409);

    await auditLogService.recordAuditEvent({
      module: "Workforce & HR",
      actionType: "Staff Member Onboarded",
      severity: "Routine",
      entityTarget: `${newStaff.fullName} (${newStaff.empId})`,
      entityType: "Staff",
      entityId: newStaff.id,
      changeSummary: `Onboarded personnel '${newStaff.fullName}' (ID: ${newStaff.empId}) into ${newStaff.department} department (${newStaff.territory}).`,
      newPayload: newStaff,
      reasonForChange: "Workforce personnel onboarding and compensation allocation.",
    });

    return (await attachOperatorAvatars([newStaff]))[0];
  },

  async updateStaff(id: string, data: {
    empId?: string;
    fullName?: string;
    avatar?: string;
    phone?: string;
    email?: string;
    nidNumber?: string;
    fathersName?: string;
    mothersName?: string;
    address?: string;
    department?: string;
    designation?: string;
    roleId?: string;
    roleName?: string;
    employmentStatus?: string;
    supervisor?: string;
    status?: string;
    territoryId?: string | null;
    territory?: string;
    joiningDate?: string | Date;
    workSchedule?: string;
    emergencyName?: string;
    emergencyRelationship?: string;
    emergencyPhone?: string;
  }) {
    const existing = await prisma.staff.findUnique({ where: { id } });
    if (!existing) {
      throw new AppError("Staff member not found", 404);
    }

    const empId = data.empId === undefined ? undefined : validateEmployeeId(data.empId);
    if (empId !== undefined && empId !== existing.empId) {
      const duplicate = await prisma.staff.findUnique({ where: { empId } });
      if (duplicate) throw new AppError("Employee ID is already in use. Please choose another ID.", 400);
    }

    const resolvedStatus = data.status || data.employmentStatus
      ? mapStatusToDb(data.status || data.employmentStatus)
      : undefined;

    let roleConnect = undefined;
    if (data.roleId && data.roleId.trim()) {
      roleConnect = { connect: { id: data.roleId.trim() } };
    } else if (data.roleName || data.designation) {
      const foundRole = await getOrCreateRole(data.roleName || data.designation!);
      roleConnect = { connect: { id: foundRole.id } };
    }

    const assignment = hasTerritoryAssignment(data)
      ? await resolveTerritoryAssignment(data, { currentId: existing.territoryId }) : undefined;
    const updated = await prisma.$transaction(async (tx) => {
      const saved = await tx.staff.update({
        where: { id },
        data: {
          empId,
          fullName: data.fullName,
          avatar: data.avatar === undefined ? undefined : data.avatar || null,
          phone: data.phone,
          email: data.email === undefined ? undefined : data.email || null,
          nidNumber: data.nidNumber,
          fathersName: data.fathersName,
          mothersName: data.mothersName,
          address: data.address,
          department: data.department,
          ...(assignment ? { territory: assignment.territory || null, territoryRef: assignment.territoryId ? { connect: { id: assignment.territoryId } } : { disconnect: true } } : {}),
          supervisor: data.supervisor === undefined ? undefined : data.supervisor || null,
          workSchedule: data.workSchedule,
          emergencyName: data.emergencyName,
          emergencyRelationship: data.emergencyRelationship,
          emergencyPhone: data.emergencyPhone,
          status: resolvedStatus,
          ...(data.joiningDate ? { joiningDate: new Date(data.joiningDate) } : {}),
          ...(roleConnect ? { role: roleConnect } : {}),
        },
        include: {
          role: true,
        },
      });
      if (empId !== undefined && empId !== existing.empId) {
        await tx.mioZoneAllocation.updateMany({
          where: {
            OR: [
              { staffId: id },
              { employeeId: existing.empId, OR: [{ staffId: null }, { staffId: { isSet: false } }] },
            ],
          },
          data: { employeeId: empId, staffId: id },
        });
      }
      return saved;
    });

    await auditLogService.recordAuditEvent({
      module: "Workforce & HR",
      actionType: "Staff Profile Updated",
      severity: "Routine",
      entityTarget: `${updated.fullName} (${updated.empId})`,
      entityType: "Staff",
      entityId: updated.id,
      changeSummary: `Updated profile details for '${updated.fullName}' (ID: ${updated.empId}). Status: ${updated.status}.`,
      priorPayload: existing,
      newPayload: updated,
      reasonForChange: "Workforce administrative record update.",
    });

    return (await attachOperatorAvatars([updated]))[0];
  },

  async deleteStaff(id: string) {
    const existing = await prisma.staff.findUnique({ where: { id } });
    if (!existing) {
      throw new AppError("Staff member not found", 404);
    }
    await prisma.salary.deleteMany({ where: { staffId: id } });
    const deleted = await prisma.staff.delete({ where: { id } });

    await auditLogService.recordAuditEvent({
      module: "Workforce & HR",
      actionType: "Staff Member Offboarded",
      severity: "Critical",
      entityTarget: `${existing.fullName} (${existing.empId})`,
      entityType: "Staff",
      entityId: existing.id,
      changeSummary: `Offboarded and purged personnel '${existing.fullName}' (ID: ${existing.empId}) and associated salary records.`,
      priorPayload: existing,
      reasonForChange: "Personnel separation and HR archive purge.",
    });

    return deleted;
  },
};
