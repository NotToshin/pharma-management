import prisma from "../utils/prisma";
import { AppError } from "../errors";
import { overviewGrantMap, packOverviewGrants } from "../constants/moduleCatalog";
import { ALL_SYSTEM_MODULES, generateCode } from "./rbacService";
import { auditLogService } from "./auditLogService";
import { RESERVED_ROLE_CODES, SUPER_ADMIN_ROLE_CODE } from "../constants/security";

/**
 * HR job titles (`Role`) never grant login privileges by themselves. Since the
 * RBAC screens mirror a corporate role into a `SystemRole`, the HR path must
 * refuse reserved codes: a job title called "Super Administrator" must not be
 * able to mint a privileged security role.
 */
const assertNotReserved = (code: string, name: string) => {
  if (RESERVED_ROLE_CODES.includes(code)) {
    throw new AppError(
      `"${name}" maps to the reserved security role code ${SUPER_ADMIN_ROLE_CODE}. Super Administrator accounts are managed only in Role Permissions (RBAC).`,
      400
    );
  }
};

export const roleService = {
  async getAllRoles() {
    return prisma.role.findMany({
      include: {
        _count: { select: { staff: true } },
      },
      orderBy: { createdAt: "asc" },
    });
  },

  async createRole(data: { name: string; permissions?: string[] }) {
    if (!data.name || !data.name.trim()) {
      throw new AppError("Role name is required", 400);
    }

    const trimmedName = data.name.trim();
    const code = generateCode(trimmedName);
    assertNotReserved(code, trimmedName);

    let existing = await prisma.role.findFirst({
      where: {
        name: { equals: trimmedName, mode: "insensitive" },
      },
    });

    if (!existing) {
      existing = await prisma.role.create({
        data: {
          name: trimmedName,
          permissions: data.permissions || ["VIEW_DASHBOARD"],
        },
      });
    }

    // Mirror the job title into a non-privileged SystemRole so the RBAC matrix
    // can describe it. Dashboard-only visibility; no module access is implied.
    let sysRole = await prisma.systemRole.findFirst({
      where: { code },
    });

    if (!sysRole) {
      sysRole = await prisma.systemRole.create({
        data: {
          name: trimmedName,
          code,
          description: `Corporate operational role for ${trimmedName}`,
          isSystemDefault: false,
        },
      });

      for (const mod of ALL_SYSTEM_MODULES) {
        await prisma.rolePermission.create({
          data: {
            roleId: sysRole.id,
            module: mod.module,
            category: mod.category,
            read: mod.module === "Dashboard",
            create: false,
            edit: false,
            delete: false,
            specialAction: packOverviewGrants(
              overviewGrantMap(mod, mod.module === "Dashboard")
            ),
            specialGranted: false,
          },
        });
      }
    }

    await auditLogService.recordAuditEvent({
      module: "RBAC Security",
      actionType: "Corporate Role Created",
      severity: "Routine",
      entityTarget: existing.name,
      entityType: "Role",
      entityId: existing.id,
      changeSummary: `Created corporate role '${existing.name}' with initial permissions.`,
      newPayload: existing,
      reasonForChange: "Corporate role structure definition and permission provisioning.",
    });

    return existing;
  },

  async deleteRole(id: string) {
    const existing = await prisma.role.findUnique({ where: { id } });
    if (!existing) {
      throw new AppError("Role not found", 404);
    }

    assertNotReserved(generateCode(existing.name), existing.name);

    // Delete associated SystemRole permissions and SystemRole if exists and not default
    const sysRole = await prisma.systemRole.findFirst({
      where: {
        OR: [
          { name: { equals: existing.name, mode: "insensitive" } },
          { code: generateCode(existing.name) },
        ],
      },
    });

    if (sysRole && !sysRole.isSystemDefault) {
      await prisma.rolePermission.deleteMany({ where: { roleId: sysRole.id } });
      await prisma.systemRole.delete({ where: { id: sysRole.id } }).catch(() => null);
    }

    const deleted = await prisma.role.delete({ where: { id } });

    await auditLogService.recordAuditEvent({
      module: "RBAC Security",
      actionType: "Corporate Role Removed",
      severity: "Critical",
      entityTarget: existing.name,
      entityType: "Role",
      entityId: existing.id,
      changeSummary: `Corporate role '${existing.name}' revoked and purged from access matrix.`,
      priorPayload: existing,
      reasonForChange: "Administrative access governance revocation.",
    });

    return deleted;
  },
};
