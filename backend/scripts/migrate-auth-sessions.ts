/**
 * Auth migration CLI.
 *
 * This release (additive schema only):
 *   npm run auth:migrate                                   # dry-run: counts + plan, writes nothing
 *   npm run auth:migrate -- --rename-role                  # preview the rename/merge
 *   npm run auth:migrate -- --rename-role --apply          # normalize SUPERADMIN -> SUPER_ADMIN
 *
 * Later cleanup release (only after the new sessions are proven):
 *   npm run auth:migrate -- --cleanup-legacy-field         # preview the unset
 *   npm run auth:migrate -- --cleanup-legacy-field --apply # unset SystemUser.refreshTokenHash
 *
 * Against a production-like database every mode requires
 * --i-understand-production.
 */
import { PrismaClient } from "@prisma/client";
import { mergeSuperAdminRoles } from "../src/services/roleMigrationService";
import {
  assertMigrationAllowed,
  describeDatabase,
} from "../src/services/migrationGuard";

const args = new Set(process.argv.slice(2));
const apply = args.has("--apply");
const renameRole = args.has("--rename-role");
const cleanupField = args.has("--cleanup-legacy-field");
const iUnderstandProduction = args.has("--i-understand-production");

const fail = (message: string): never => {
  console.error(`✖ ${message}`);
  process.exit(1);
};

if (renameRole && cleanupField) {
  fail("Choose one action per run: --rename-role or --cleanup-legacy-field.");
}
if (apply && !renameRole && !cleanupField) {
  fail("--apply needs an explicit action: --rename-role or --cleanup-legacy-field.");
}

try {
  assertMigrationAllowed(process.env, { iUnderstandProduction });
} catch (error) {
  console.error(`✖ ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
}

const prisma = new PrismaClient();

const MODELS = [
  "systemUser",
  "systemRole",
  "rolePermission",
  "session",
  "staff",
  "client",
  "order",
  "inventoryBatch",
  "financialAccount",
  "deliveryCollection",
  "expenseVoucher",
  "salary",
  "auditLog",
] as const;

const collectionCounts = async (): Promise<Record<string, number>> => {
  const counts: Record<string, number> = {};
  for (const model of MODELS) {
    const delegate = (prisma as any)[model];
    counts[model] = delegate?.count ? await delegate.count() : 0;
  }
  return counts;
};

const printCounts = (label: string, counts: Record<string, number>) => {
  console.log(`\n${label}`);
  for (const [model, count] of Object.entries(counts)) {
    console.log(`  ${model.padEnd(20)} ${count}`);
  }
};

const previewRolePlan = async () => {
  const legacy = await prisma.systemRole.findFirst({ where: { code: "SUPERADMIN" } });
  const canonical = await prisma.systemRole.findFirst({ where: { code: "SUPER_ADMIN" } });

  if (!legacy) {
    console.log(`\nRole plan: nothing to do (${canonical ? "SUPER_ADMIN exists" : "no SUPER_ADMIN role"}).`);
    return;
  }

  const users = await prisma.systemUser.count({ where: { roleId: legacy.id } });
  const permissions = await prisma.rolePermission.count({ where: { roleId: legacy.id } });

  if (!canonical) {
    console.log(
      `\nRole plan: rename SUPERADMIN (${legacy.id}) to SUPER_ADMIN. ${users} user(s), ${permissions} permission row(s) stay attached.`
    );
    return;
  }

  const canonicalPermissions = await prisma.rolePermission.count({
    where: { roleId: canonical.id },
  });
  console.log(
    `\nRole plan: merge SUPERADMIN (${legacy.id}) into SUPER_ADMIN (${canonical.id}).` +
      `\n  move ${users} user(s), copy up to ${permissions} permission row(s) (canonical currently has ${canonicalPermissions}), then delete the legacy role.`
  );
};

const countLegacyField = async (): Promise<number> => {
  try {
    const result = (await prisma.$runCommandRaw({
      count: "SystemUser",
      query: { refreshTokenHash: { $exists: true } },
    })) as any;
    return Number(result?.n) || 0;
  } catch {
    // Fallback for a client generated before the field was restored.
    return (prisma.systemUser as any).count({
      where: { refreshTokenHash: { not: null } },
    });
  }
};

const run = async () => {
  console.log(`Auth migration on ${describeDatabase(process.env)} (${apply ? "APPLY" : "dry-run"}).`);
  printCounts("Before:", await collectionCounts());

  if (cleanupField) {
    const pending = await countLegacyField();
    console.log(
      `\nLegacy field plan: ${pending} SystemUser document(s) still carry refreshTokenHash.` +
        "\nThis is the later cleanup release; run it only after the new sessions are proven in production."
    );

    if (apply) {
      const result = await prisma.$runCommandRaw({
        update: "SystemUser",
        updates: [
          {
            q: { refreshTokenHash: { $exists: true } },
            u: { $unset: { refreshTokenHash: "" } },
            multi: true,
          },
        ],
      });
      console.log(`After: unset refreshTokenHash on ${(result as any)?.nModified ?? 0} document(s).`);
    }
  } else if (renameRole) {
    await previewRolePlan();

    if (apply) {
      const report = await mergeSuperAdminRoles(prisma as any);
      console.log(`\nRole migration result: ${JSON.stringify(report)}`);
    } else {
      console.log("\nDry-run only. Re-run with --apply to write.");
    }
  } else {
    await previewRolePlan();
    const pending = await countLegacyField();
    console.log(
      `\nNo action requested. This release: --rename-role --apply. Later release: --cleanup-legacy-field --apply.` +
        `\nLegacy refreshTokenHash present on ${pending} SystemUser document(s).`
    );
  }

  printCounts("After:", await collectionCounts());
};

run()
  .catch((error) => {
    console.error("Auth migration failed:", error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
