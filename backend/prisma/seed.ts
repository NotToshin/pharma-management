/// <reference types="node" />
import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";
import { ALL_SYSTEM_MODULES, overviewGrantMap, packOverviewGrants } from "../src/constants/moduleCatalog";
import { SUPER_ADMIN_ROLE_CODE } from "../src/constants/security";
import { assertSeedEnvironment } from "../src/services/seedGuard";

async function seed() {
  // Fail before the Prisma client exists: a bad environment performs zero writes.
  const seedPassword = assertSeedEnvironment(process.env);

  const prisma = new PrismaClient();

  try {
    console.log("🌱 Starting Database Seed for Superadmin Role & User...");

    // 1. Ensure the corporate Role exists in prisma.role for Super Administrator
    let corpSuperRole = await prisma.role.findFirst({
      where: { name: { equals: "Super Administrator", mode: "insensitive" } },
    });

    if (!corpSuperRole) {
      console.log("Creating corporate Role: Super Administrator...");
      corpSuperRole = await prisma.role.create({
        data: {
          name: "Super Administrator",
          permissions: ["ALL_ACCESS", "VIEW_DASHBOARD"],
        },
      });
      console.log(`✅ Corporate Role created with ID: ${corpSuperRole.id}`);
    }

    // 2. Find or create the initial canonical SUPER_ADMIN system role.
    let superadminRole = await prisma.systemRole.findFirst({
      where: { code: SUPER_ADMIN_ROLE_CODE },
    });

    // Migrate the legacy spelling exactly once.
    if (!superadminRole) {
      const legacy = await prisma.systemRole.findFirst({
        where: { code: "SUPERADMIN" },
      });
      if (legacy) {
        superadminRole = await prisma.systemRole.update({
          where: { id: legacy.id },
          data: { code: SUPER_ADMIN_ROLE_CODE, isSystemDefault: true },
        });
        console.log(`✅ Migrated legacy SUPERADMIN role to ${SUPER_ADMIN_ROLE_CODE}`);
      }
    }

    if (!superadminRole) {
      console.log(`Creating initial ${SUPER_ADMIN_ROLE_CODE} system role...`);
      superadminRole = await prisma.systemRole.create({
        data: {
          name: "Super Administrator",
          code: SUPER_ADMIN_ROLE_CODE,
          description: "Initial master operational role with unrestricted privileges across statutory audits, financial releases, and system settings.",
          isSystemDefault: true,
        },
      });
      console.log(`✅ ${SUPER_ADMIN_ROLE_CODE} system role created with ID: ${superadminRole.id}`);
    } else {
      console.log(`ℹ️ ${SUPER_ADMIN_ROLE_CODE} role already exists (id: ${superadminRole.id})`);
    }

    // 3. Grant full permissions for every catalogued module
    console.log("Syncing master permissions for all modules...");
    for (const mod of ALL_SYSTEM_MODULES) {
      const existingPerm = await prisma.rolePermission.findFirst({
        where: {
          roleId: superadminRole.id,
          module: mod.module,
        },
      });

      if (!existingPerm) {
        await prisma.rolePermission.create({
          data: {
            roleId: superadminRole.id,
            module: mod.module,
            category: mod.category,
            read: true,
            create: mod.actions.includes("create"),
            edit: mod.actions.includes("edit"),
            delete: mod.actions.includes("delete"),
            specialAction: packOverviewGrants(overviewGrantMap(mod, true)),
            specialGranted: Boolean(mod.specialAction),
          },
        });
      } else {
        await prisma.rolePermission.update({
          where: { id: existingPerm.id },
          data: {
            category: mod.category,
            read: true,
            create: mod.actions.includes("create"),
            edit: mod.actions.includes("edit"),
            delete: mod.actions.includes("delete"),
            specialAction: packOverviewGrants(overviewGrantMap(mod, true)),
            specialGranted: Boolean(mod.specialAction),
          },
        });
      }
    }

    // 4. Find or create the root SUPER_ADMIN user.
    const adminEmail = (process.env.SUPERADMIN_EMAIL || "superadmin@pharma.com").trim().toLowerCase();

    const existingUser = await prisma.systemUser.findUnique({
      where: { email: adminEmail },
    });

    if (!existingUser) {
      console.log(`Creating initial ${SUPER_ADMIN_ROLE_CODE} user (${adminEmail})...`);
      const salt = await bcrypt.genSalt(12);
      const passwordHash = await bcrypt.hash(seedPassword, salt);

      const territoryName = process.env.SUPERADMIN_TERRITORY?.trim() || "Head Office";
      const territory = await prisma.territory.findFirst({ where: { name: { equals: territoryName, mode: "insensitive" } } })
        ?? await prisma.territory.create({ data: { name: territoryName, status: "Active" } });
      const newUser = await prisma.systemUser.create({
        data: {
          name: "Super Administrator",
          email: adminEmail,
          passwordHash,
          roleId: superadminRole.id,
          territoryId: territory.id,
          territory: territory.name,
          status: "Active",
        },
      });
      console.log(`✅ ${SUPER_ADMIN_ROLE_CODE} user created successfully: ${newUser.email}`);
    } else {
      console.log(`ℹ️ ${SUPER_ADMIN_ROLE_CODE} user already exists: ${existingUser.email}`);
    }

    console.log("\n========================================================");
    console.log("🎉 Superadmin Seed Complete!");
    console.log(`   Email:    ${adminEmail}`);
    console.log("   Password: (from SUPERADMIN_PASSWORD; not printed)");
    console.log(`   Role:     ${superadminRole.code}`);
    console.log(`   Modules:  ${ALL_SYSTEM_MODULES.length} fully granted`);
    console.log("========================================================\n");
  } finally {
    await prisma.$disconnect();
  }
}

seed()
  .catch((err) => {
    console.error("❌ Seed failed with error:", err);
    process.exit(1);
  });
