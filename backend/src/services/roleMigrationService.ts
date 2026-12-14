/**
 * Super-admin role migration (`SUPERADMIN` -> `SUPER_ADMIN`).
 *
 * The merge is intentionally written as an idempotent, ordered sequence rather
 * than one multi-collection transaction, because MongoDB deployments may be
 * standalone (no transactions). Order matters: users move first, grants are
 * copied before the legacy rows are removed, and the legacy role is deleted
 * last. Re-running after a partial failure finishes the job without losing a
 * user or a permission.
 */
export interface RoleMigrationPrisma {
  systemRole: {
    findFirst: (args: any) => Promise<any>;
    update: (args: any) => Promise<any>;
    delete: (args: any) => Promise<any>;
  };
  systemUser: {
    updateMany: (args: any) => Promise<{ count: number }>;
    count: (args?: any) => Promise<number>;
  };
  rolePermission: {
    findMany: (args: any) => Promise<any[]>;
    create: (args: any) => Promise<any>;
    deleteMany: (args: any) => Promise<{ count: number }>;
  };
}

export interface RoleMergeReport {
  outcome: "renamed" | "merged" | "nothing-to-do";
  legacyId?: string;
  canonicalId?: string;
  usersMoved: number;
  permissionsCopied: number;
  permissionsRemoved: number;
  legacyDeleted: boolean;
}

export const mergeSuperAdminRoles = async (
  prisma: RoleMigrationPrisma
): Promise<RoleMergeReport> => {
  const legacy = await prisma.systemRole.findFirst({ where: { code: "SUPERADMIN" } });
  const canonical = await prisma.systemRole.findFirst({ where: { code: "SUPER_ADMIN" } });

  if (!legacy) {
    return {
      outcome: "nothing-to-do",
      canonicalId: canonical?.id,
      usersMoved: 0,
      permissionsCopied: 0,
      permissionsRemoved: 0,
      legacyDeleted: false,
    };
  }

  if (!canonical) {
    const renamed = await prisma.systemRole.update({
      where: { id: legacy.id },
      data: { code: "SUPER_ADMIN", isSystemDefault: true },
    });

    return {
      outcome: "renamed",
      legacyId: legacy.id,
      canonicalId: renamed?.id ?? legacy.id,
      usersMoved: 0,
      permissionsCopied: 0,
      permissionsRemoved: 0,
      legacyDeleted: false,
    };
  }

  // 1. Move every user off the legacy role first.
  const moved = await prisma.systemUser.updateMany({
    where: { roleId: legacy.id },
    data: { roleId: canonical.id },
  });

  // 2. Copy grants the canonical role does not have yet.
  const canonicalPermissions = await prisma.rolePermission.findMany({
    where: { roleId: canonical.id },
    select: { module: true },
  });
  const present = new Set(canonicalPermissions.map((row) => row.module));
  const legacyPermissions = await prisma.rolePermission.findMany({
    where: { roleId: legacy.id },
  });

  let permissionsCopied = 0;
  for (const permission of legacyPermissions) {
    if (present.has(permission.module)) continue;
    await prisma.rolePermission.create({
      data: {
        roleId: canonical.id,
        module: permission.module,
        category: permission.category,
        read: permission.read,
        create: permission.create,
        edit: permission.edit,
        delete: permission.delete,
        specialAction: permission.specialAction,
        specialGranted: permission.specialGranted,
        overviewGrants: permission.overviewGrants ?? undefined,
      },
    });
    permissionsCopied += 1;
  }

  // 3. Remove the legacy role only after users and grants are safe.
  const removed = await prisma.rolePermission.deleteMany({
    where: { roleId: legacy.id },
  });
  await prisma.systemRole.delete({ where: { id: legacy.id } });

  return {
    outcome: "merged",
    legacyId: legacy.id,
    canonicalId: canonical.id,
    usersMoved: moved.count,
    permissionsCopied,
    permissionsRemoved: removed.count,
    legacyDeleted: true,
  };
};
