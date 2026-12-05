/**
 * Grants the MIO security role the module permissions its screens require.
 *
 * Row-level ownership is enforced by the API (see dataScopeService); these
 * grants only open the pages and the create/edit actions. Super administrators
 * bypass module checks. Run after an MIO role is created or renamed:
 *
 *   npm run permissions:mio-scope
 */
const path = require("path");
require("dotenv").config({ path: path.join(__dirname, "..", ".env") });
const { PrismaClient } = require("@prisma/client");

const prisma = new PrismaClient();

const MODULES = [
  { module: "Doctors List", category: "Doctor Management" },
  { module: "Pharmacy Clients", category: "Sales & Deliveries" },
  { module: "Sales Orders", category: "Sales & Deliveries" },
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
        update: {
          category: entry.category,
          read: true,
          create: true,
          edit: true,
        },
        create: {
          roleId: role.id,
          module: entry.module,
          category: entry.category,
          read: true,
          create: true,
          edit: true,
        },
      });
    }
    console.log(
      `Granted read/create/edit for Doctors List, Pharmacy Clients, Sales Orders to ${role.code} (${role.name}).`
    );
  }
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
