/**
 * Grants the MIO security role the module access its screens require.
 *
 * Row-level ownership is enforced by the API (see dataScopeService); these
 * grants only open the pages and the create actions the field workflow needs.
 * Edit/delete remain whatever the administrator configured in RBAC. Super
 * administrators bypass module checks. Idempotent; run after an MIO role is
 * created or renamed:
 *
 *   npm run permissions:mio-scope
 */
const path = require("path");
require("dotenv").config({ path: path.join(__dirname, "..", ".env") });
const { PrismaClient } = require("@prisma/client");

const prisma = new PrismaClient();

const MODULES = [
  {
    module: "Doctors List",
    category: "Doctor Management",
    grant: { read: true },
  },
  {
    module: "Pharmacy Clients",
    category: "Sales & Deliveries",
    grant: { read: true, create: true },
  },
  {
    module: "Sales Orders",
    category: "Sales & Deliveries",
    grant: { read: true, create: true },
  },
  {
    module: "Target Vs Achievement",
    category: "Overview & Analytics",
    grant: { read: true },
  },
];

async function main() {
  const roles = await prisma.systemRole.findMany();
  const mioRoles = roles.filter((role) =>
    /MIO|MEDICAL INFORMATION/i.test(`${role.code} ${role.name}`)
  );

  if (mioRoles.length === 0) {
    console.log("No MIO system role found; nothing to grant.");
    return;
  }

  for (const role of mioRoles) {
    for (const entry of MODULES) {
      await prisma.rolePermission.upsert({
        where: { roleId_module: { roleId: role.id, module: entry.module } },
        update: { category: entry.category, ...entry.grant },
        create: {
          roleId: role.id,
          module: entry.module,
          category: entry.category,
          ...entry.grant,
        },
      });
    }
    console.log(
      `Granted MIO module access (Doctors List, Pharmacy Clients, Sales Orders, Target Vs Achievement) to ${role.code} (${role.name}).`
    );
  }
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
