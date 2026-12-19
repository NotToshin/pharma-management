#!/usr/bin/env node
/**
 * Fills legacy ExpenseVoucher.preparedBy values that were written as generic
 * placeholders ("Finance Officer", "Finance Controller", "Accounts Officer")
 * with the real creator from the "Expense Voucher Created" audit event.
 *
 *   npm run expenses:backfill-creators            # dry run (default)
 *   npm run expenses:backfill-creators -- --apply # write
 *
 * Only placeholder/blank owners are scanned. Real names are never overwritten.
 */
const path = require("node:path");
require("dotenv").config({ path: path.join(__dirname, "..", ".env") });
const { PrismaClient } = require("@prisma/client");

const prisma = new PrismaClient();
const apply = process.argv.includes("--apply");
const placeholderNames = new Set([
  "",
  "finance officer",
  "finance controller",
  "accounts officer",
]);

const cleanName = (value) => (value || "").trim().replace(/\s+/g, " ");
const normalize = (value) => cleanName(value).toLowerCase();

async function main() {
  const vouchers = await prisma.expenseVoucher.findMany({
    select: { id: true, voucherNo: true, preparedBy: true },
  });
  const legacy = vouchers.filter((voucher) =>
    placeholderNames.has(normalize(voucher.preparedBy))
  );

  if (legacy.length === 0) {
    console.log(
      `Expense creator backfill: ${vouchers.length} voucher(s) scanned, 0 legacy placeholder owners.`
    );
    return;
  }

  const ids = legacy.map((voucher) => voucher.id);
  const [logs, users] = await Promise.all([
    prisma.auditLog.findMany({
      where: {
        entityType: "ExpenseVoucher",
        actionType: "Expense Voucher Created",
        entityId: { in: ids },
      },
      orderBy: { timestamp: "asc" },
      select: { entityId: true, actorName: true, actorEmail: true },
    }),
    prisma.systemUser.findMany({ select: { email: true, name: true } }),
  ]);

  const userNameByEmail = new Map(
    users
      .filter((user) => user.email)
      .map((user) => [user.email.trim().toLowerCase(), cleanName(user.name)])
  );
  const creatorByVoucher = new Map();
  for (const log of logs) {
    if (!log.entityId || creatorByVoucher.has(log.entityId)) continue;
    const actorName =
      userNameByEmail.get((log.actorEmail || "").trim().toLowerCase()) ||
      cleanName(log.actorName) ||
      "";
    if (actorName) creatorByVoucher.set(log.entityId, actorName);
  }

  let updated = 0;
  let unresolved = 0;
  for (const voucher of legacy) {
    const creator = creatorByVoucher.get(voucher.id);
    if (!creator) {
      unresolved += 1;
      continue;
    }
    if (normalize(voucher.preparedBy) === normalize(creator)) continue;

    updated += 1;
    console.log(
      `${apply ? "Updating" : "Would update"} ${voucher.voucherNo}: ` +
        `"${voucher.preparedBy || "(blank)"}" -> "${creator}"`
    );
    if (!apply) continue;

    const ownerWhere = voucher.preparedBy
      ? { preparedBy: voucher.preparedBy }
      : {
          OR: [
            { preparedBy: null },
            { preparedBy: "" },
            { preparedBy: { isSet: false } },
          ],
        };
    await prisma.expenseVoucher.updateMany({
      where: { id: voucher.id, ...ownerWhere },
      data: { preparedBy: creator },
    });
  }

  console.log(
    `Expense creator backfill (${apply ? "apply" : "dry-run"}): ` +
      `${updated} ${apply ? "updated" : "to update"}, ${unresolved} unresolved, ` +
      `${legacy.length} legacy placeholder owner(s) scanned.`
  );
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
