#!/usr/bin/env node
/**
 * Duplicate receipt-number correction (dry-run by default).
 *
 *   node scripts/fix-duplicate-receipts.cjs                         # read-only preview
 *   node scripts/fix-duplicate-receipts.cjs --apply --i-understand-production
 *
 * Inventory finding: DeliveryCollection.receiptNo is derived from
 * Order.orderNumber (`AKP-INV-${orderNumber}`) and is intended to be one
 * permanent register row per sales order. The blocking duplicates are orphan
 * register rows whose order no longer exists. This script NEVER deletes a
 * financial row and never changes amounts/status. It renumbers only orphan
 * rows, preserving one receipt number for the live order, and records an audit
 * event for every renumbered row.
 */
const path = require("node:path");
require("dotenv").config({ path: path.join(__dirname, "..", ".env") });
const { PrismaClient } = require("@prisma/client");

const args = new Set(process.argv.slice(2));
const apply = args.has("--apply");
const iUnderstandProduction = args.has("--i-understand-production");
const allowedArgs = new Set(["--apply", "--i-understand-production"]);
for (const arg of args) if (!allowedArgs.has(arg)) fail(`Unknown argument: ${arg}`);

function fail(message) {
  console.error(`✖ ${message}`);
  process.exit(1);
}

function databaseName(url) {
  try {
    return decodeURIComponent(new URL(url).pathname.replace(/^\/+/, "")).split("?")[0];
  } catch {
    return "";
  }
}

const url = process.env.DATABASE_URL;
if (!url) fail("DATABASE_URL is not set in backend/.env");
const dbName = databaseName(url);
if (dbName !== "pharma_management") {
  fail(`Refusing: database is "${dbName || "(unknown)"}", expected exactly "pharma_management".`);
}
const guarded = dbName === "pharma_management";
if (apply && guarded && !iUnderstandProduction) {
  fail("Refusing to apply without --i-understand-production after backup and dry-run approval.");
}

const oid = (value) => (value && typeof value === "object" ? value.$oid : String(value));
const shortId = (value) => oid(value).slice(-6);
const legacyReceipt = (receiptNo, id) => `AKP-INV-LEGACY-${receiptNo.replace(/^AKP-INV-/, "")}-${shortId(id)}`;

async function main() {
  const prisma = new PrismaClient();
  try {
    const grouped = await prisma.$runCommandRaw({
      aggregate: "DeliveryCollection",
      pipeline: [
        { $group: { _id: "$receiptNo", count: { $sum: 1 } } },
        { $match: { count: { $gt: 1 } } },
        { $sort: { count: -1, _id: 1 } },
        { $limit: 200 },
      ],
      cursor: {},
    });
    const groups = grouped?.cursor?.firstBatch || [];
    if (groups.length === 0) {
      console.log("No duplicate DeliveryCollection.receiptNo values. Nothing to do.");
      return;
    }

    const plans = [];
    let ambiguous = false;
    for (const group of groups) {
      const receiptNo = String(group._id ?? "");
      const docResult = await prisma.$runCommandRaw({
        find: "DeliveryCollection",
        filter: { receiptNo },
        projection: {
          _id: 1, receiptNo: 1, orderId: 1, invoiceNo: 1, chemistName: 1, status: 1,
          totalInvoiceAmount: 1, amountCollected: 1, dueAmountRemaining: 1, createdAt: 1,
        },
      });
      const docs = docResult?.cursor?.firstBatch || [];
      const withOrder = [];
      for (const doc of docs) {
        const orderId = doc.orderId ? oid(doc.orderId) : null;
        let orderExists = false;
        if (orderId) {
          const orderResult = await prisma.$runCommandRaw({
            count: "Order",
            query: { _id: { $oid: orderId } },
          });
          orderExists = Number(orderResult?.n) > 0;
        }
        withOrder.push({ ...doc, orderIdText: orderId, orderExists });
      }
      const live = withOrder.filter((doc) => doc.orderExists);
      if (live.length !== 1) {
        ambiguous = true;
        console.log(`\nAMBIGUOUS ${receiptNo}: ${withOrder.length} rows, ${live.length} live-order rows. No automatic proposal.`);
      }
      const keeper = live[0] || null;
      const repeats = withOrder.filter((doc) => doc !== keeper);
      plans.push({
        receiptNo,
        keeper,
        repeats: repeats.map((doc) => ({
          ...doc,
          proposedReceiptNo: legacyReceipt(receiptNo, doc._id),
          financialEffect: "Identifier only; amount/status/order link unchanged",
        })),
        ambiguous: live.length !== 1,
      });
    }

    console.log(`Database: ${dbName} (${apply ? "APPLY" : "dry-run"})`);
    console.log(`Duplicate receipt values: ${groups.length}`);
    let renameCount = 0;
    for (const plan of plans) {
      console.log(`\n${plan.receiptNo}`);
      if (plan.keeper) {
        console.log(
          `  KEEP   ${oid(plan.keeper._id)} order=${plan.keeper.orderIdText} invoice=${plan.keeper.invoiceNo} status=${plan.keeper.status} amount=${plan.keeper.amountCollected} (live order exists)`
        );
      }
      for (const doc of plan.repeats) {
        console.log(
          `  RENAME ${oid(doc._id)} order=${doc.orderIdText} (order missing=${!doc.orderExists}) invoice=${doc.invoiceNo} chemist=${doc.chemistName} status=${doc.status} amount=${doc.amountCollected}`
        );
        console.log(`         -> ${doc.proposedReceiptNo} (${doc.financialEffect})`);
        console.log(
          `         audit: module=Sales & Deliveries action=Legacy Receipt Renumbered severity=Routine entity=DeliveryCollection:${oid(doc._id)}`
        );
        renameCount += 1;
      }
    }
    console.log(`\nProposed changes: ${renameCount} orphan row(s) renumbered, 0 rows deleted, 0 amounts/statuses changed.`);

    if (ambiguous) {
      fail(
        "At least one duplicate group does not have exactly one live-order row. Refusing to write; review that group manually."
      );
    }
    if (!apply) {
      console.log("Dry-run only. No writes performed. Re-run with --apply --i-understand-production after approval.");
      return;
    }

    // Apply only the exact previewed changes, using a compare-and-set on the
    // old receipt number. Abort before writing if any target is already taken.
    const targets = plans.flatMap((plan) => plan.repeats);
    for (const doc of targets) {
      const target = await prisma.$runCommandRaw({ count: "DeliveryCollection", query: { receiptNo: doc.proposedReceiptNo } });
      if (Number(target?.n) > 0) fail(`Target receipt already exists: ${doc.proposedReceiptNo}`);
    }

    const auditLogService = require("../dist/services/auditLogService").auditLogService;
    for (const doc of targets) {
      const result = await prisma.$runCommandRaw({
        update: "DeliveryCollection",
        updates: [
          {
            q: { _id: doc._id, receiptNo: doc.receiptNo },
            u: { $set: { receiptNo: doc.proposedReceiptNo } },
            multi: false,
          },
        ],
      });
      if (Number(result?.nModified) !== 1) fail(`Update did not match exactly once for ${oid(doc._id)}`);
      await auditLogService.recordAuditEvent({
        module: "Sales & Deliveries",
        actionType: "Legacy Receipt Renumbered",
        severity: "Routine",
        entityTarget: `DeliveryCollection ${doc.receiptNo} -> ${doc.proposedReceiptNo}`,
        entityType: "DeliveryCollection",
        entityId: oid(doc._id),
        changeSummary:
          `Renumbered orphan invoice-register row ${oid(doc._id)} from ${doc.receiptNo} to ${doc.proposedReceiptNo} ` +
          `because order ${doc.orderIdText} no longer exists. Amount/status unchanged (${doc.amountCollected}/${doc.status}).`,
        priorPayload: { receiptNo: doc.receiptNo, orderId: doc.orderIdText, status: doc.status, amountCollected: doc.amountCollected },
        newPayload: { receiptNo: doc.proposedReceiptNo },
        reasonForChange: "Resolve duplicate DeliveryCollection.receiptNo blocking the unique index; no financial row deleted.",
      });
    }
    const after = await prisma.$runCommandRaw({
      aggregate: "DeliveryCollection",
      pipeline: [
        { $group: { _id: "$receiptNo", count: { $sum: 1 } } },
        { $match: { count: { $gt: 1 } } },
        { $limit: 20 },
      ],
      cursor: {},
    });
    const remaining = after?.cursor?.firstBatch || [];
    console.log(`Applied ${targets.length} renumber(s). Remaining duplicate receipt values: ${remaining.length}`);
    if (remaining.length > 0) fail("Duplicates still remain; inspect before continuing.");
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error(`✖ ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});
